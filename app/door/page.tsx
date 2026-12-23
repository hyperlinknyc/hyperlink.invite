'use client';

// ── The door ─────────────────────────────────────────────────────────
// A phone at the door scans a guest's ticket and the whole screen turns the
// colour of the wristband to hand over, with their name under it. Nobody
// reads down a list.
//
// It keeps the whole door list on the phone and answers each scan from that
// copy at once, then has the server confirm it (that is what catches the
// same ticket scanned on two phones). With no signal it carries on from the
// copy, keeps the scans, and sends them when the signal is back.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  doorCounts,
  guestListLabel,
  resolveLocal,
  searchGuests,
  tokenFromScan,
  type DoorGuest,
  type ScanResult,
} from '@/lib/doorToken';

const LIST_KEY = 'hl_door_list';
const QUEUE_KEY = 'hl_door_queue';
/** How often the copy of the list is refreshed, and queued scans sent. */
const SYNC_MS = 30_000;
/** A server slower than this is treated as no signal. */
const TIMEOUT_MS = 4_000;
/**
 * A ticket held in front of the camera is one scan however long it stays:
 * it is read again only once it has been out of view this long. Long enough
 * to ride out frames the camera cannot read (glare, a shaking hand), short
 * enough that a screenshot passed back to a friend is caught as ALREADY IN.
 */
const GONE_MS = 3_000;
/** How often a frame is read for a code. */
const SCAN_EVERY_MS = 160;
/** How long the check mark stays up after NEXT on a guest let in. */
const DONE_MS = 1_800;

type Shown = {
  result: ScanResult | 'undone';
  guest?: DoorGuest;
  /** Answered from the phone's copy, the server not reached. */
  offline: boolean;
  /** The phone's answer is up and the server's is on its way. */
  checking: boolean;
};

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

/** jsQR, or the browser's own detector where it has one (Android Chrome). */
async function makeReader(): Promise<(v: HTMLVideoElement, c: HTMLCanvasElement) => Promise<string | null>> {
  const BD = (window as unknown as {
    BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };
  }).BarcodeDetector;
  if (BD) {
    try {
      if ((await BD.getSupportedFormats()).includes('qr_code')) {
        const d = new BD({ formats: ['qr_code'] });
        return async (v) => (await d.detect(v))[0]?.rawValue ?? null;
      }
    } catch {}
  }
  // iPhones have no detector: jsQR reads a downscaled frame.
  const jsQR = (await import('jsqr')).default;
  return async (v, c) => {
    const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    if (!w || !h) return null;
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, w, h);
    return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };
}

async function post(path: string, body: unknown): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

const load = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toUpperCase();
const node = (p: number | null) => (p == null ? '' : `#${String(p).padStart(3, '0')}`);

export default function Door() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [list, setList] = useState<DoorGuest[]>([]);
  const listRef = useRef<DoorGuest[]>([]);
  const [queue, setQueue] = useState<string[]>([]);
  const queueRef = useRef<string[]>([]);
  const [online, setOnline] = useState(true);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  // The check mark after NEXT on a guest let in: their name, in their colour.
  const [done, setDone] = useState<{ id: number; guest: DoorGuest; offline: boolean } | null>(null);
  // The scan the door last tapped NEXT on. If the server's answer to it lands
  // after that and agrees with what was shown, it does not pop back up; if it
  // disagrees (another phone got there first), it does.
  const dismissedRef = useRef(0);
  const [camera, setCamera] = useState<'off' | 'starting' | 'on' | 'denied' | 'none'>('off');
  const [query, setQuery] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // The last code the camera acted on, and when it was last seen in view.
  const lastRef = useRef<{ token: string; seenAt: number }>({ token: '', seenAt: 0 });
  // A result is up: the camera keeps watching (so a ticket still held up
  // stays "seen") but acts on nothing until the door taps NEXT.
  const shownRef = useRef(false);
  useEffect(() => {
    shownRef.current = shown !== null;
  }, [shown]);
  const seqRef = useRef(0);

  const putList = useCallback((next: DoorGuest[]) => {
    listRef.current = next;
    setList(next);
    store(LIST_KEY, next);
  }, []);
  const putQueue = useCallback((next: string[]) => {
    queueRef.current = next;
    setQueue(next);
    store(QUEUE_KEY, next);
  }, []);
  /** Fold one guest, as the server now has them, into the phone's copy. */
  const putGuest = useCallback(
    (g: DoorGuest) => {
      const cur = listRef.current;
      putList(cur.some((x) => x.token === g.token) ? cur.map((x) => (x.token === g.token ? g : x)) : [...cur, g]);
    },
    [putList]
  );

  // ── keeping the copy fresh ─────────────────────────────────────
  const sync = useCallback(async () => {
    // Scans made with no signal go first, so the list read after has them.
    for (const token of [...queueRef.current]) {
      try {
        const r = await post('/api/door/checkin', { token });
        if (r.status === 401) return setAuthed(false);
        if (!r.ok) break;
        putQueue(queueRef.current.filter((t) => t !== token));
      } catch {
        setOnline(false);
        return;
      }
    }
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), TIMEOUT_MS * 2);
      const r = await fetch('/api/door/list', { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (r.status === 401) return setAuthed(false);
      const j = await r.json();
      if (!j.ok) return;
      // A scan still queued keeps its local stamp until the server has it.
      const queued = new Set(queueRef.current);
      const mine = new Map(listRef.current.map((g) => [g.token, g]));
      putList(
        (j.guests as DoorGuest[]).map((g) =>
          queued.has(g.token) && !g.checkedInAt ? { ...g, checkedInAt: mine.get(g.token)?.checkedInAt ?? null } : g
        )
      );
      setSyncedAt(j.at);
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, [putList, putQueue]);

  useEffect(() => {
    listRef.current = load<DoorGuest[]>(LIST_KEY, []);
    setList(listRef.current);
    queueRef.current = load<string[]>(QUEUE_KEY, []);
    setQueue(queueRef.current);
    fetch('/api/door/login')
      .then((r) => r.json())
      .then((j) => setAuthed(!!j.ok))
      // No signal and a list already on the phone: work from it.
      .catch(() => setAuthed(listRef.current.length > 0));
  }, []);

  useEffect(() => {
    if (!authed) return;
    void sync();
    const id = window.setInterval(() => void sync(), SYNC_MS);
    const back = () => void sync();
    window.addEventListener('online', back);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('online', back);
    };
  }, [authed, sync]);

  // ── a scan ─────────────────────────────────────────────────────
  const scan = useCallback(
    async (token: string) => {
      const me = ++seqRef.current;
      setDone(null); // a new guest: the last one's check mark has done its job
      // The phone's answer, at once.
      const local = resolveLocal(listRef.current, token);
      setShown({ result: local.result, guest: local.guest, offline: false, checking: true });
      try {
        const r = await post('/api/door/checkin', { token });
        if (r.status === 401) {
          setAuthed(false);
          return;
        }
        const j = await r.json();
        if (j.guest) putGuest(j.guest as DoorGuest);
        setOnline(true);
        if (me !== seqRef.current) return;
        if (dismissedRef.current === me && j.result === local.result) return; // already moved on, rightly
        setShown({ result: j.result, guest: j.guest, offline: false, checking: false });
        navigator.vibrate?.(j.result === 'in' ? 60 : [180, 90, 180]);
      } catch {
        // No signal. Stamp the copy and keep the scan for later.
        setOnline(false);
        if (local.result === 'in' && local.guest) {
          const stamped = { ...local.guest, checkedInAt: new Date().toISOString() };
          putGuest(stamped);
          if (!queueRef.current.includes(token)) putQueue([...queueRef.current, token]);
          local.guest = stamped;
        }
        if (me !== seqRef.current) return;
        if (dismissedRef.current === me) {
          // Moved on already: the check mark, if still up, says where it is kept.
          setDone((d) => (d && d.guest.token === token ? { ...d, offline: true } : d));
          return;
        }
        setShown({ result: local.result, guest: local.guest, offline: true, checking: false });
        navigator.vibrate?.(local.result === 'in' ? 60 : [180, 90, 180]);
      }
    },
    [putGuest, putQueue]
  );

  /** NEXT: close the result, and on a guest let in, put up the check mark. */
  const next = useCallback(() => {
    if (shown?.result === 'in' && shown.guest) {
      const id = Date.now();
      setDone({ id, guest: shown.guest, offline: shown.offline });
      window.setTimeout(() => setDone((d) => (d?.id === id ? null : d)), DONE_MS);
    }
    dismissedRef.current = seqRef.current;
    setShown(null);
  }, [shown]);

  const undo = useCallback(
    async (g: DoorGuest) => {
      try {
        const r = await post('/api/door/checkin', { token: g.token, undo: true });
        const j = await r.json();
        if (j.guest) putGuest(j.guest);
        setShown({ result: 'undone', guest: j.guest ?? g, offline: false, checking: false });
      } catch {
        putGuest({ ...g, checkedInAt: null });
        putQueue(queueRef.current.filter((t) => t !== g.token));
        setShown({ result: 'undone', guest: { ...g, checkedInAt: null }, offline: true, checking: false });
      }
    },
    [putGuest, putQueue]
  );

  // A ticket link opened with the phone's own camera lands here as ?t=.
  useEffect(() => {
    if (!authed) return;
    const t = tokenFromScan(new URLSearchParams(window.location.search).get('t') ?? '');
    if (!t) return;
    window.history.replaceState(null, '', '/door');
    lastRef.current = { token: t, seenAt: Date.now() };
    void scan(t);
  }, [authed, scan]);

  // ── the camera ─────────────────────────────────────────────────
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamera('off');
  }, []);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) return setCamera('none');
    setCamera('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      setCamera('on');
      // Keep the screen on while the door is working.
      (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock
        ?.request('screen')
        .catch(() => {});
    } catch (e) {
      setCamera((e as { name?: string })?.name === 'NotAllowedError' ? 'denied' : 'none');
    }
  }, []);

  useEffect(() => {
    if (camera !== 'on') return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    (async () => {
      const read = await makeReader();
      const tick = async () => {
        if (!live) return;
        const v = videoRef.current;
        const c = canvasRef.current;
        if (v && c && v.readyState >= 2) {
          try {
            const text = await read(v, c);
            if (text) {
              const token = tokenFromScan(text);
              const key = token ?? text;
              const now = Date.now();
              const last = lastRef.current;
              const same = key === last.token;
              // New: a different code, or this one back after leaving view.
              const fresh = !same || now - last.seenAt > GONE_MS;
              if (same) last.seenAt = now;
              if (fresh && !shownRef.current) {
                lastRef.current = { token: key, seenAt: now };
                if (token) void scan(token);
                else {
                  setShown({ result: 'unknown', offline: false, checking: false });
                  navigator.vibrate?.([180, 90, 180]);
                }
              }
            }
          } catch {}
        }
        timer = setTimeout(tick, SCAN_EVERY_MS);
      };
      void tick();
    })();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [camera, scan]);

  useEffect(() => stopCamera, [stopCamera]);

  // ── logging in ─────────────────────────────────────────────────
  async function login(e: React.FormEvent) {
    e.preventDefault();
    setLoginError('');
    try {
      const r = await post('/api/door/login', { password });
      if (r.ok) {
        setPassword('');
        setAuthed(true);
      } else setLoginError(r.status === 429 ? 'TOO MANY TRIES. WAIT 10 MINUTES.' : 'WRONG PASSWORD.');
    } catch {
      setLoginError('NO SIGNAL. TRY AGAIN.');
    }
  }

  if (authed === null) return <main className="door" />;
  if (!authed) {
    return (
      <main className="door door-login">
        <form onSubmit={login}>
          <div className="line">HYPERLINK · DOOR</div>
          <input
            className="door-input"
            type="password"
            autoComplete="current-password"
            placeholder="DOOR PASSWORD"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          <button className="door-btn" type="submit">
            LOG IN
          </button>
          {loginError && <div className="line warn">{loginError}</div>}
        </form>
      </main>
    );
  }

  const counts = doorCounts(list);
  const found = searchGuests(list, query);

  return (
    <main className="door">
      <header className="door-top">
        <span>HYPERLINK · DOOR</span>
        <span className="door-count">{`IN ${counts.in} / ${counts.total}`}</span>
      </header>
      <div className={`door-sync${online ? '' : ' off'}`}>
        {online
          ? `● LIVE${syncedAt ? ` · LIST ${clock(syncedAt)}` : ''}`
          : `○ NO SIGNAL · WORKING FROM THIS PHONE${queue.length ? ` · ${queue.length} TO SEND` : ''}`}
      </div>
      {counts.byColor.length > 0 && (
        <div className="door-bands">
          {counts.byColor.map((c) => (
            <span key={c.name} style={{ color: c.hex }}>{`${c.name} ${c.in}/${c.total}`}</span>
          ))}
          {counts.cameras.total > 0 && (
            <span>{`CAMERAS ${counts.cameras.given}/${counts.cameras.total}`}</span>
          )}
        </div>
      )}

      <div className="door-cam">
        <video ref={videoRef} playsInline muted className={camera === 'on' ? '' : 'hidden'} />
        <canvas ref={canvasRef} hidden />
        {camera === 'on' ? (
          <div className="door-reticle" aria-hidden="true" />
        ) : (
          <button className="door-btn big" onClick={startCamera} disabled={camera === 'starting'}>
            {camera === 'starting' ? 'STARTING CAMERA …' : 'START SCANNING'}
          </button>
        )}
        {camera === 'denied' && (
          <div className="line warn door-note">CAMERA BLOCKED. ALLOW IT IN SETTINGS, OR FIND BY NAME BELOW.</div>
        )}
        {camera === 'none' && <div className="line warn door-note">NO CAMERA HERE. FIND BY NAME BELOW.</div>}
      </div>
      {camera === 'on' && (
        <button className="door-link" onClick={stopCamera}>
          STOP CAMERA
        </button>
      )}

      <div className="door-find">
        <input
          className="door-input"
          placeholder="FIND BY NAME, @HANDLE OR GUEST LIST"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
        {found.map((g) => (
          <button
            key={g.token}
            className="door-row"
            onClick={() => {
              setQuery('');
              void scan(g.token);
            }}
          >
            <span className="dot" style={{ background: g.chain?.hex ?? '#82827e' }} />
            <span className="who">
              {g.name}
              {guestListLabel(g) && <span className="tag">{guestListLabel(g)}</span>}
            </span>
            <span className="dim">
              {g.removed ? 'REMOVED' : g.checkedInAt ? `IN ${clock(g.checkedInAt)}` : g.instagram ? `@${g.instagram}` : ''}
              {g.camera && !g.removed ? ' · +CAMERA' : ''}
              {g.demo ? ' · DEMO' : ''}
            </span>
          </button>
        ))}
        {query.trim().length >= 2 && found.length === 0 && <div className="line dim">NOBODY BY THAT NAME.</div>}
      </div>

      {shown ? <Result shown={shown} onNext={next} onUndo={undo} /> : done && <Done key={done.id} guest={done.guest} offline={done.offline} />}
    </main>
  );
}

/**
 * The check mark after NEXT on a guest let in: their name under a tick in
 * their wristband's colour, for a moment. It takes no taps and leaves the
 * camera working, so the next ticket can be held up straight away.
 */
function Done({ guest: g, offline }: { guest: DoorGuest; offline: boolean }) {
  const color = g.chain?.hex ?? '#3ee63e';
  return (
    <div className="door-done" role="status" aria-live="polite">
      <div className="door-done-tick" style={{ background: color }} aria-hidden="true">
        ✓
      </div>
      <div className="door-done-name">{g.name}</div>
      <div className="door-done-line" style={{ color }}>
        {`IS IN${g.chain ? ` · ${g.chain.name} WRISTBAND` : ''}`}
      </div>
      {offline && <div className="door-done-line dim">SAVED ON THIS PHONE · SENDS WHEN THERE IS SIGNAL</div>}
    </div>
  );
}

/**
 * The answer, over everything: the wristband's colour edge to edge for a
 * guest to let in, red for one to stop, amber for a second scan. The colour
 * is the instruction; the words say why.
 */
function Result({
  shown,
  onNext,
  onUndo,
}: {
  shown: Shown;
  onNext: () => void;
  onUndo: (g: DoorGuest) => void;
}) {
  const { result, guest: g, offline, checking } = shown;
  const stop = result === 'removed' || result === 'unpaid' || result === 'unknown';
  // Only a fresh admit wears the chain colour: an undone scan is grey, so it can't read as "let them in".
  const bg = stop
    ? '#ff4d4d'
    : result === 'already'
      ? '#ffb340'
      : result === 'undone'
        ? '#9a9a96'
        : (g?.chain?.hex ?? '#e6e6e3');
  const headline =
    result === 'in'
      ? g?.chain?.name ?? 'IN'
      : result === 'already'
        ? 'ALREADY IN'
        : result === 'removed'
          ? 'REMOVED'
          : result === 'unpaid'
            ? 'NOT PAID'
            : result === 'undone'
              ? 'UNDONE'
              : 'NOT A TICKET';
  const status =
    result === 'in'
      ? 'WRISTBAND · LET THEM IN'
      : result === 'already'
        ? `SCANNED IN ${g?.checkedInAt ? clock(g.checkedInAt) : 'BEFORE'} · ASK FOR ID`
        : result === 'removed'
          ? 'TAKEN OFF THE LIST · DO NOT ADMIT'
          : result === 'unpaid'
            ? 'TICKET NEVER PAID · DO NOT ADMIT ON THIS'
            : result === 'undone'
              ? 'NOT CHECKED IN · SCAN AGAIN TO ADMIT'
              : 'THIS CODE IS NOT A HYPERLINK TICKET';
  return (
    <div className="door-result" style={{ background: bg }} onClick={onNext} role="dialog" aria-live="assertive">
      {g?.demo && <div className="door-demo">DEMO TICKET · NOT VALID TONIGHT</div>}
      <div className="door-head">{headline}</div>
      {g && <div className="door-name">{g.name}</div>}
      <div className="door-status">{status}</div>
      {/* Bought with the ticket. Its own banner on an admit, where it is an
          instruction; on a second scan only a note, so nobody gets two. */}
      {g?.camera && result === 'in' && <div className="door-camera">+ HAND OVER A CAMERA</div>}
      {g && (
        <div className="door-extra">
          {result === 'already' && g.chain && <div>{`WRISTBAND · ${g.chain.name}`}</div>}
          {result === 'already' && g.camera && <div>CAMERA · GIVEN AT THEIR FIRST SCAN</div>}
          {g.ticket === 'paid' && <div>{guestListLabel(g) ?? `PAID${g.tier ? ` · ${g.tier}` : ''}`}</div>}
          {g.ticket === 'elsewhere' && <div>TICKET SOLD ELSEWHERE · CHECK THEIR RECEIPT</div>}
          <div>{[node(g.position) && `NODE ${node(g.position)}`, g.instagram && `@${g.instagram}`].filter(Boolean).join(' · ')}</div>
        </div>
      )}
      <div className="door-foot">
        {checking ? 'CHECKING …' : offline ? 'NO SIGNAL · SAVED ON THIS PHONE' : ''}
      </div>
      <div className="door-actions" onClick={(e) => e.stopPropagation()}>
        {result === 'in' && g && (
          <button className="door-btn outline" onClick={() => onUndo(g)}>
            UNDO
          </button>
        )}
        <button className="door-btn solid" onClick={onNext}>
          NEXT
        </button>
      </div>
    </div>
  );
}
