'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useVisualViewportHeight } from '@/lib/useVisualViewport';
import TierEditor, { type TierSales } from '@/components/TierEditor';
import VenuePanel from '@/components/VenuePanel';
import AddressMailPanel from '@/components/AddressMailPanel';
import { dollars, shownPrice, type Tier } from '@/lib/tierMath';
import type { WalletSummary } from '@/lib/walletUpdates';
import {
  type ChainIndex,
  cameInOn,
  findInChain,
  indexChain,
  invitedTo,
  inviteLabel,
  inviteState,
  inviterOf,
  isFreeSlot,
  isPerson,
  normalizeQuery,
  personName,
  replacementOf,
  seatTag,
  shortTag,
  traceText,
} from '@/lib/chainView';

type ChainColor = { name: string; hex: string; glow: number };

type CodeRow = {
  id: number;
  code: string;
  status: 'unused' | 'accepted' | 'declined' | 'dead';
  issuer_id: number | null;
  guest_name: string | null;
  guest_phone: string | null;
  invited_name: string | null;
  depth: number;
  position: number | null;
  world: number;
  invitee_phone: string | null;
  passphrase: string | null;
  sms_status: string | null;
  chain_color: string | null;
  /** Which of its issuer's invitations this is (1..n). Null for a seed. */
  slot: number | null;
  /** Bare handle, no @, once they have given one. */
  instagram: string | null;
  /** 'expired' when nobody opened it in time; null for a real decline. */
  declined_reason: string | null;
  created_at: string;
  decided_at: string | null;
};

type Counts = {
  accepted: number;
  declined: number;
  pending: number;
  dead: number;
  capacity: number;
  remaining: number;
};

type Settings = {
  edition: string;
  eventDate: string;
  eventTime: string;
  hood: string;
  cover: string;
  bar: string;
  igHandle: string;
  igUrl: string;
  address: string;
  addressAt: string;
  ticketUrl: string;
  /** Dollars while it is in the form, cents everywhere else — see toForm. */
  ticketPrice: number | string;
  /** The disposable camera add-on. Dollars in the form, cents elsewhere. */
  cameraPrice: number | string;
  /** The sliding scale. Edited by TierEditor and saved on its own route. */
  tiers?: Tier[];
  startsAt: string;
  endsAt: string;
  capacity: number;
  demoCapacity: number;
  /** Guests see the spots-left count only at this many left or fewer. */
  spotsShownAt: number;
  /** The money arithmetic under the tiers. Saved by TierEditor. */
  splitPct?: number;
  venueFirst?: number;
  /** Guests pay the card fee on top. Saved on its own, the moment it flips. */
  passCardFee?: boolean;
};

type State = {
  counts: Counts;
  demoCounts: Counts;
  settings: Settings;
  codes: CodeRow[];
  demoCodes: CodeRow[];
  guests: {
    position: number | null;
    name: string;
    phone: string;
    code: string;
    invitedAs: string;
    chain: string;
    /** Bare handle, no @. Matched against follow requests. */
    instagram: string;
    /** Chose to go without Instagram: the address reaches them by link/email. */
    noInstagram: boolean;
    /** Their address, sent only for a guest with no Instagram. */
    email: string;
    ticket: string;
    tier: string;
    guestList?: boolean;
    /** Cents charged, once paid. */
    amount: number | null;
    /** Cents paid for a disposable camera; null for none. */
    camera: number | null;
    /** Cents the guest paid on top for card processing; null for none. */
    cardFee?: number | null;
    /** Paid through the venue's Stripe account, with a fee taken on it. */
    venueSale?: boolean;
    /** That fee has already been handed back to the venue. */
    feeReturned?: boolean;
    /** When the door scanner let them in; null until then. */
    checkedInAt: string | null;
  }[];
  sales?: TierSales;
  /** Where the door password comes from. Never the password itself. */
  door: { source: 'admin' | 'env' | 'none'; changedAt: string | null };
  /** Passes in Apple Wallet, and the address alert. */
  wallet?: WalletSummary;
  passes?: {
    pass: string;
    world: number;
    note: string;
    usedBy: string | null;
    usedName: string | null;
    claimed: boolean;
    removed: boolean;
  }[];
  palette: ChainColor[];
  /** Colours on a chain someone is still in, per world. */
  taken: { live: string[]; demo: string[] };
  /** Declined invitations nobody has refilled — guests owed a replacement. */
  freeSlots: {
    inviterCode: string;
    inviterName: string;
    chainColor: string | null;
    position: number | null;
    slot: number;
    declinedBy: string | null;
    declinedAt: string | null;
    /** Nobody said no: it ran out unopened. */
    expired?: boolean;
  }[];
};

/**
 * Per-seed tallies, keyed by the seed's id: accepted guests and codes still
 * open anywhere in its chain, the seed included. A chain with neither has
 * nobody left in it to hand a wristband to.
 */
function chainStats(codes: CodeRow[]) {
  const byId = new Map(codes.map((c) => [c.id, c]));
  const rootOf = (c: CodeRow) => {
    let n = c;
    while (n.issuer_id != null && byId.has(n.issuer_id)) n = byId.get(n.issuer_id)!;
    return n.id;
  };
  const stats = new Map<number, { accepted: number; open: number }>();
  for (const c of codes) {
    const r = rootOf(c);
    const s = stats.get(r) ?? { accepted: 0, open: 0 };
    if (c.status === 'accepted') s.accepted++;
    if (c.status === 'unused') s.open++;
    stats.set(r, s);
  }
  return stats;
}

/**
 * Seeds per colour, counting only chains someone is still in, with the guests
 * in and codes open across all of them. Several seeds in one colour are one
 * group: the same wristband at the door.
 */
function colorGroups(codes: CodeRow[]) {
  const chains = chainStats(codes);
  const out = new Map<string, { seeds: number; accepted: number; open: number }>();
  for (const c of codes) {
    if (c.issuer_id !== null || !c.chain_color) continue;
    const s = chains.get(c.id);
    if (!s || s.accepted + s.open === 0) continue;
    const g = out.get(c.chain_color) ?? { seeds: 0, accepted: 0, open: 0 };
    g.seeds++;
    g.accepted += s.accepted;
    g.open += s.open;
    out.set(c.chain_color, g);
  }
  return out;
}

/** Most seeds one press mints. The server clamps to the same number
 *  (MAX_SEEDS_PER_MINT in lib/invites.ts, which the browser cannot import). */
const MAX_BATCH = 20;

type WorldKey = 'live' | 'demo';

/** One world's seed minter. */
type Minter = {
  /** Colour for the next seeds. Null follows the next unused one. */
  pick: string | null;
  /** How many the next press mints, all in that one colour. */
  count: number;
  /** The seeds just minted, so their links can be copied in one go. */
  batch: { codes: string[]; color: string } | null;
  /** The last thing this minter has to say, shown beside it. */
  note: string;
};

const FRESH_MINTER: Minter = { pick: null, count: 1, batch: null, note: '' };

/** Colour as a CSS variable, so the press state of `.act` can still invert it. */
const chip = (hex?: string) =>
  (hex ? { '--chip': hex } : undefined) as React.CSSProperties | undefined;

const GLYPH: Record<CodeRow['status'], string> = {
  unused: '·',
  accepted: '■',
  declined: '✗',
  dead: '†',
};

/**
 * 'dead' covers three different events: a guest you removed, a code you
 * killed, and codes retired automatically when the room sealed. Only the
 * first has a name attached, so the tree can tell them apart and say which
 * one happened rather than showing "DEAD" next to a person's name.
 */
function statusLabel(c: CodeRow): string {
  if (c.status !== 'dead') return c.status.toUpperCase();
  return c.guest_name ? 'REMOVED' : 'KILLED';
}

function statusGlyph(c: CodeRow): string {
  if (c.status === 'dead' && c.guest_name) return '⊘';
  return GLYPH[c.status];
}

/**
 * sms_status in plain words. 'handoff' means the message is composed and
 * waiting on a phone to actually send it — the site never sends it for you.
 */
const SMS_LABEL: Record<string, string> = {
  handoff: 'READY TO SEND',
  sent: 'TEXTED',
  failed: 'SEND FAILED',
  pending: 'NOT SENT',
};

const FIELDS: { key: keyof Settings; label: string; hint?: string }[] = [
  { key: 'edition', label: 'EDITION   ', hint: 'e.g. EDITION 004' },
  { key: 'eventDate', label: 'DATE      ', hint: 'e.g. SAT 11.15' },
  { key: 'eventTime', label: 'TIME      ', hint: 'e.g. 22:00 — 04:00' },
  { key: 'hood', label: 'NEIGHBORHD', hint: 'shown instead of the address' },
  { key: 'cover', label: 'COVER     ', hint: 'e.g. NONE or $20 — "COVER: …"' },
  { key: 'bar', label: 'BAR       ', hint: 'e.g. BYOB or OPEN BAR — "BAR: …"' },
  { key: 'igHandle', label: 'IG HANDLE ', hint: 'e.g. @hyperlink_nyc' },
  { key: 'igUrl', label: 'IG URL    ', hint: 'https://instagram.com/...' },
  { key: 'address', label: 'ADDRESS   ', hint: 'the real one. never shown early' },
  { key: 'addressAt', label: 'ADDR DROP ', hint: '2026-08-22T18:00 — blank = sealed' },
  { key: 'ticketUrl', label: 'TICKET URL', hint: 'blank = no ticket step' },
  { key: 'ticketPrice', label: 'TICKET $  ', hint: 'dollars — 20 or 20.00. 0 = free. unused while tiers are on' },
  { key: 'cameraPrice', label: 'CAMERA $  ', hint: 'disposable camera add-on at checkout. 0 = off' },
  { key: 'startsAt', label: 'CAL START ', hint: '2026-08-22T21:00 (NY time)' },
  { key: 'endsAt', label: 'CAL END   ', hint: 'blank both = no calendar link' },
  { key: 'capacity', label: 'CAPACITY  ', hint: 'live party cap' },
  { key: 'spotsShownAt', label: 'SHOW LEFT ', hint: 'guests see spots left at this many or fewer' },
  { key: 'demoCapacity', label: 'DEMO CAP  ', hint: 'small = fills fast' },
];

/**
 * Dollars on screen, cents on the wire.
 *
 * Stripe charges in the smallest currency unit, so the database holds cents —
 * but a field labelled in cents invites a stray zero, and a stray zero here
 * charges a guest a hundred times the door price. The conversion lives at this
 * boundary and nowhere else: everything below the form stays in cents.
 */
/** "DEC 19, 9:12 PM", in the admin's own time zone. */
const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase();

function toForm(s: Settings): Settings {
  const shown = (v: number | string | undefined) => {
    const cents = Number(v ?? 0);
    return cents === 0 ? '0' : (cents / 100).toFixed(2);
  };
  return { ...s, ticketPrice: shown(s.ticketPrice), cameraPrice: shown(s.cameraPrice) };
}

/** Dollars back to cents. Returns null for anything that is not a number, so
 *  a typo is rejected rather than quietly saved as free. */
function centsFromForm(value: number | string): number | null {
  const text = String(value ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return Math.round(parseFloat(text) * 100);
}

const inputStyle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  borderBottom: '1px solid var(--faint)',
  outline: 'none',
  color: 'var(--text)',
  font: 'inherit',
  textShadow: 'inherit',
  minWidth: 0,
  flex: '1 1 12em',
  padding: '1px 2px',
};

/** "LABEL N · LABEL N", where a phone breaks between pairs, never inside one. */
function Pairs({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <>
      {items.map(([label, value], i) => (
        <React.Fragment key={label}>
          {i > 0 && ' · '}
          <span className="nw">
            {label} {value}
          </span>
        </React.Fragment>
      ))}
    </>
  );
}

/**
 * One level of the tree's left margin: a line carrying on down to a later
 * sibling (pipe), nothing (blank), or the branch into this row (tee, or elbow
 * for the last one).
 */
type GutterCell = 'pipe' | 'blank' | 'tee' | 'elbow';
type Gutter = GutterCell[];

/**
 * The tree's lines, drawn rather than typed. A typed │ is one line tall, so
 * a row that wrapped on a phone broke every line beside it; these run the
 * full height of the row, however many lines it wraps to.
 */
function TreeGutter({ cells }: { cells: Gutter }) {
  return (
    <span className="tree-gutter" aria-hidden>
      {cells.map((c, i) => (
        <span key={i} className={`tg tg-${c}`} />
      ))}
    </span>
  );
}

/**
 * Guest list codes (lib/guestPass.ts): one per free spot, used once. The guest
 * still needs their own invitation; they type the code at the ticket step.
 */
function GuestListPanel({
  passes,
  colors,
  post,
  say,
  refresh,
}: {
  passes: NonNullable<State['passes']>;
  colors: string[];
  post: (
    path: string,
    body: unknown
  ) => Promise<{ ok?: boolean; pass?: string; seed?: string; color?: string; passes?: string[] }>;
  say: (text: string) => void;
  refresh: () => void;
}) {
  const [note, setNote] = useState('');
  const used = passes.filter((p) => p.world === 1 && p.claimed).length;
  const live = passes.filter((p) => p.world === 1 && !p.removed).length;

  async function make(world: 'live' | 'demo') {
    const res = await post('/api/admin/guest-pass', { world, note });
    say(res.ok ? `GUEST LIST CODE ${res.pass} MADE.` : 'COULD NOT MAKE A CODE.');
    if (res.ok) setNote('');
    refresh();
  }

  const [dj, setDj] = useState('');
  const [djColor, setDjColor] = useState('');
  /** The kit just made, as the message to send the DJ. */
  const [kit, setKit] = useState('');

  async function makeKit(world: 'live' | 'demo') {
    if (!dj.trim()) return say('TYPE THE DJ’S NAME FIRST.');
    const res = await post('/api/admin/dj-kit', { name: dj, color: djColor, world });
    if (!res.ok) return say('NO KIT MADE. PICK A COLOR AND TRY AGAIN.');
    const [own, ...friends] = res.passes ?? [];
    setKit(
      [
        `Your invite: ${window.location.origin}/?c=${res.seed}`,
        `Your guest list code (free ticket): ${own}`,
        `Guest list codes for your two people: ${friends.join(', ')}`,
        'Send them their invites from your link, with one code each.',
      ].join('\n')
    );
    say(`${res.color} ${world === 'demo' ? 'TEST ' : ''}DJ KIT MADE FOR ${dj.trim().toUpperCase()}.`);
    setDj('');
    refresh();
  }

  async function removeUnused() {
    if (
      !window.confirm(
        'Delete every guest list code nobody has claimed a ticket with, test codes included? ' +
          'Codes you have already sent will stop working.'
      )
    )
      return;
    const r = await fetch('/api/admin/guest-pass', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unused: true }),
    }).then((x) => x.json());
    say(r.ok ? `${r.removed} UNUSED CODES DELETED.` : 'COULD NOT DELETE.');
    setKit('');
    refresh();
  }

  async function remove(pass: string) {
    if (!window.confirm(`Delete guest list code ${pass}? It will stop working.`)) return;
    const r = await fetch('/api/admin/guest-pass', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass }),
    }).then((x) => x.json());
    say(r.ok ? `${pass} DELETED.` : `${pass} IS IN USE. REMOVE THE GUEST FIRST.`);
    refresh();
  }

  return (
    <div className="admin-block">
      <div className="line dim">
        ── GUEST LIST ({live} CODES · {used} USED) ───────────
      </div>
      <div className="line dim">
        One code, one free ticket. The guest still needs an invite link and enters the code at the
        ticket step. A camera is still paid.
      </div>
      <div className="line field">
        <span className="field-label">FOR </span>
        <input
          type="text"
          value={note}
          maxLength={60}
          placeholder="name, optional"
          onChange={(e) => setNote(e.target.value)}
          style={{ background: 'transparent', color: 'inherit', border: '1px solid currentColor', font: 'inherit' }}
        />{' '}
        <span className="act" onClick={() => make('live')}>
          [MAKE CODE]
        </span>{' '}
        <span className="act dim" onClick={() => make('demo')}>
          [MAKE TEST CODE]
        </span>
      </div>
      <div className="line field">
        <span className="field-label">DJ </span>
        <input
          type="text"
          value={dj}
          maxLength={40}
          placeholder="DJ name"
          onChange={(e) => setDj(e.target.value)}
          style={{ background: 'transparent', color: 'inherit', border: '1px solid currentColor', font: 'inherit' }}
        />{' '}
        <select
          value={djColor}
          aria-label="DJ chain color"
          onChange={(e) => setDjColor(e.target.value)}
          style={{ background: '#08090b', color: 'inherit', border: '1px solid currentColor', font: 'inherit' }}
        >
          <option value="">NEXT FREE COLOR</option>
          {colors.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>{' '}
        <span className="act" onClick={() => makeKit('live')}>
          [MAKE DJ KIT]
        </span>{' '}
        <span className="act dim" onClick={() => makeKit('demo')}>
          [MAKE TEST DJ KIT]
        </span>
      </div>
      {kit ? (
        <div className="line">
          <div style={{ whiteSpace: 'pre-wrap' }}>{kit}</div>
          <span
            className="act"
            onClick={() => {
              navigator.clipboard?.writeText(kit);
              say('KIT COPIED.');
            }}
          >
            [COPY MESSAGE]
          </span>{' '}
          <span className="act" onClick={() => setKit('')}>
            [DISMISS]
          </span>
        </div>
      ) : null}
      {passes.some((p) => !p.claimed) ? (
        <div className="line">
          <span className="act" onClick={removeUnused}>
            [DELETE ALL UNUSED]
          </span>
        </div>
      ) : null}
      {passes.map((p) => (
        <div className="line" key={p.pass}>
          <span className="nw">{p.pass}</span>
          {p.world !== 1 ? <span className="dim">{'  TEST'}</span> : null}
          {p.note ? <span>{`  ${p.note}`}</span> : null}
          <span className={p.claimed ? 'ok' : 'dim'}>
            {p.removed
              ? '  GUEST REMOVED'
              : p.claimed
                ? `  USED BY ${p.usedName ?? p.usedBy}`
                : p.usedBy
                  ? `  ENTERED BY ${p.usedName ?? p.usedBy}`
                  : '  NOT USED'}
          </span>{' '}
          <span
            className="act"
            onClick={() => {
              navigator.clipboard?.writeText(p.pass);
              say(`${p.pass} COPIED.`);
            }}
          >
            [COPY]
          </span>{' '}
          {p.claimed ? null : (
            <span className="act" onClick={() => remove(p.pass)}>
              [DELETE]
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Admin() {
  // Before any early return: the login screen is a .crt too, and its one
  // input sits where the keyboard lands.
  useVisualViewportHeight();

  const [authed, setAuthed] = useState<boolean | null>(null);
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [state, setState] = useState<State | null>(null);
  const [msg, setMsg] = useState('');
  const [draft, setDraft] = useState<Settings | null>(null);
  const [showDemo, setShowDemo] = useState(false);
  // The seed minter, once per world: the live one up top, the demo one in
  // the demo section. Each keeps its own colour, count and last batch.
  const [minters, setMinters] = useState<Record<WorldKey, Minter>>({
    live: FRESH_MINTER,
    demo: FRESH_MINTER,
  });
  const setMinter = (w: WorldKey, patch: Partial<Minter>) =>
    setMinters((m) => ({ ...m, [w]: { ...m[w], ...patch } }));
  // Roots folded shut, by code. Chains get long once the party fills.
  const [folded, setFolded] = useState<Set<string>>(new Set());
  // Tree rows opened to show their trace, code and actions, by code id.
  const [openRows, setOpenRows] = useState<Set<number>>(new Set());
  // FIND in the live chain: a name, code, pasted link, handle or phone.
  const [find, setFind] = useState('');
  // A new door password being typed. Cleared once it is set.
  const [doorPw, setDoorPw] = useState('');
  // What became of the last set or clear, shown under the field itself: the
  // page's message line is up top, out of sight from the door list.
  const [doorMsg, setDoorMsg] = useState<{ text: string; bad: boolean } | null>(null);
  // What the last WALLET button did, shown under the buttons.
  const [walletMsg, setWalletMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const chainRef = useRef<HTMLDivElement>(null);
  const [handoff, setHandoff] = useState<{
    code: string;
    link: string;
    masked: string;
    message: string;
  } | null>(null);
  const handoffRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const dirtyRef = useRef(false);

  const refresh = useCallback(async () => {
    const r = await fetch('/api/admin/state');
    if (r.status === 401) {
      setAuthed(false);
      return;
    }
    const data: State = await r.json();
    setState(data);
    // Don't clobber half-typed settings on the 15s auto-refresh.
    if (!dirtyRef.current) setDraft(toForm(data.settings));
    setAuthed(true);
  }, []);

  useEffect(() => {
    refresh();
    timerRef.current = setInterval(refresh, 15000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [refresh]);

  /** Set the door password. Door phones on the old one are logged out. */
  async function saveDoorPw() {
    if (!doorPw.trim()) return;
    const r = await fetch('/api/admin/door-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: doorPw }),
    });
    const res = await r.json().catch(() => ({}));
    if (r.ok) {
      setDoorPw('');
      setDoorMsg({ text: 'SET. ANY DOOR PHONE ON THE OLD ONE IS LOGGED OUT.', bad: false });
      refresh();
    } else if (res.reason === 'admin') {
      setDoorMsg({ text: "THAT'S THE ADMIN PASSWORD. PICK ANOTHER: THE DOOR SHOULDN'T OPEN ADMIN.", bad: true });
    } else if (res.reason === 'short') {
      setDoorMsg({ text: 'AT LEAST 4 CHARACTERS.', bad: true });
    } else {
      setDoorMsg({ text: 'NOT SET. TRY AGAIN.', bad: true });
    }
  }

  /** The WALLET buttons: the address alert, a test on demo passes, or a refresh. */
  async function walletAction(action: 'address' | 'demo' | 'reset' | 'update') {
    const w = state?.wallet;
    if (!w) return;
    const ask =
      action === 'address'
        ? `Send the address alert to every pass in Wallet (${w.livePasses + w.demoPasses})? Phones that haven't had it get it on their lock screen.`
        : action === 'update'
          ? 'Send every pass its latest details? Only what changed shows on lock screens.'
          : null;
    if (ask && !window.confirm(ask)) return;
    setWalletBusy(true);
    setWalletMsg(null);
    try {
      const r = await fetch('/api/admin/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || !res.ok) {
        setWalletMsg({ text: String(res.error ?? 'DID NOT GO. TRY AGAIN.').toUpperCase(), bad: true });
      } else if (!res.passes) {
        setWalletMsg({
          text:
            action === 'demo' || action === 'reset'
              ? 'NO DEMO PASSES IN WALLET YET. ADD ONE FROM A DEMO INVITE LINK, THEN TRY AGAIN.'
              : 'NO PASSES IN WALLET YET.',
          bad: true,
        });
      } else {
        const n = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 'S'}`;
        setWalletMsg({
          text:
            (action === 'reset' ? `DEMO PASSES RESET ON ${n(res.sent, 'PHONE')}, QUIETLY. TEST AGAIN WHEN READY.` : `SENT TO ${n(res.sent, 'PHONE')}.`) +
            (res.failed ? ` ${n(res.failed, 'PHONE')} DIDN'T TAKE IT: THEY'LL CATCH UP WHEN WALLET NEXT REFRESHES.` : '') +
            (res.gone ? ` ${n(res.gone, 'PHONE')} NO LONGER HAVE THE PASS.` : ''),
          bad: !res.sent,
        });
      }
      refresh();
    } finally {
      setWalletBusy(false);
    }
  }

  async function clearDoorPw() {
    if (!window.confirm('Clear the door password set here? Door phones using it are logged out.')) return;
    const r = await fetch('/api/admin/door-password', { method: 'DELETE' });
    setDoorMsg(r.ok ? { text: 'CLEARED.', bad: false } : { text: 'COULD NOT CLEAR IT. TRY AGAIN.', bad: true });
    refresh();
  }

  async function login() {
    setErr('');
    const r = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw }),
    });
    if (r.ok) {
      setPw('');
      refresh();
    } else {
      setErr(r.status === 429 ? 'RATE LIMITED. WAIT.' : 'ACCESS DENIED.');
    }
  }

  async function post(path: string, body: unknown) {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.json();
  }

  const hexOf = (name: string | null) =>
    state?.palette.find((p) => p.name === name)?.hex;

  /**
   * Tell the admin something about one world's minter, where they are looking:
   * the live one shares the message line under it, the demo one sits far
   * down the page and keeps its own.
   */
  const say = (w: WorldKey, text: string) =>
    w === 'live' ? setMsg(text) : setMinter('demo', { note: text });

  /**
   * Seeds for one world: `count` of them, all in the colour picked, or all
   * in the next unused one. Picking a colour that already has seeds adds these
   * to its group — the pick is the decision, so nothing asks again. Once every
   * colour has a group, nothing is minted until one is picked.
   */
  async function generate(w: WorldKey) {
    const { pick, count } = minters[w];
    const color = pick ?? undefined;
    const res = await post('/api/admin/generate', {
      n: count,
      demo: w === 'demo',
      color,
      allowDuplicate: color != null,
    });
    if (res.ok) {
      say(w, '');
      setMinter(w, { batch: { codes: res.codes, color: res.color }, pick: null, count: 1 });
    } else if (res.error === 'exhausted') {
      say(
        w,
        `NOT MINTED: ALL ${state?.palette.length ?? ''} ${w === 'demo' ? 'DEMO ' : ''}` +
          'COLORS HAVE A GROUP. PICK ONE ABOVE TO ADD TO IT' +
          (w === 'demo' ? ', OR PURGE THE DEMO WORLD.' : '.')
      );
    } else {
      say(w, `MINT FAILED${res.error ? `: ${res.error}` : ''}`);
    }
    refresh();
  }

  /** Every code from one world's last batch, one per line, ready to paste. */
  async function copyBatch(w: WorldKey, asLinks: boolean) {
    const batch = minters[w].batch;
    if (!batch) return;
    const text = batch.codes
      .map((code) => (asLinks ? `${window.location.origin}/?c=${code}` : code))
      .join('\n');
    const what = `${batch.codes.length} ${asLinks ? 'LINK' : 'CODE'}${batch.codes.length === 1 ? '' : 'S'}`;
    try {
      await navigator.clipboard.writeText(text);
      say(w, `COPIED ${what}, ONE PER LINE.`);
    } catch {
      say(w, `CLIPBOARD REFUSED — ${text.replace(/\n/g, ' ')}`);
    }
  }

  /** Give a colour to a chain that has none (it predates chain colours). */
  async function setChainColor(code: string, demo: boolean) {
    if (!state) return;
    const taken = new Set(state.taken[demo ? 'demo' : 'live']);
    const free = state.palette.map((p) => p.name).filter((n) => !taken.has(n));
    const answer = window.prompt(
      `Color for the chain starting at ${code}?\n\n` +
        `Free: ${free.join(', ') || 'none'}\n` +
        `On live chains: ${[...taken].join(', ') || 'none'}`,
      free[0] ?? ''
    );
    if (!answer?.trim()) return;
    const color = answer.trim().toUpperCase();
    let res = await post('/api/admin/color', { code, color });
    if (!res.ok && res.error === 'taken') {
      if (
        !window.confirm(
          `${color} ALREADY HAS A GROUP.\n\n` +
            `This chain joins it: same ${color} wristband at the door. Go ahead?`
        )
      )
        return;
      res = await post('/api/admin/color', { code, color, allowDuplicate: true });
    }
    setMsg(
      res.ok
        ? `${code} CHAIN IS NOW ${res.color} (${res.updated} CODES).`
        : `NOT SET: ${res.error === 'badcolor' ? `${color} IS NOT IN THE PALETTE` : res.error}`
    );
    refresh();
  }

  async function kill(code: string) {
    if (!window.confirm(`KILL ${code}? THIS CANNOT BE UNDONE.`)) return;
    const res = await post('/api/admin/kill', { code });
    setMsg(res.killed ? `KILLED ${code}` : `${code} WAS NOT KILLABLE (not unused)`);
    refresh();
  }

  /**
   * The DM to send from the Instagram account when someone's invitation is
   * turned down.
   *
   * Written to be pasted as-is and to read like a person, not a system: the
   * guest never asked for a notification, and a message that sounds automated
   * from a private account reads as a hack. It names no codes — the guest
   * refills the slot on their own screen, which is the only place that can
   * mint the replacement.
   */
  function nudgeText(f: State['freeSlots'][number]): string {
    const first = f.inviterName.split(/\s+/)[0];
    const who = f.declinedBy ? f.declinedBy : 'someone you invited';
    const what = f.expired
      ? f.declinedBy
        ? `${who} never opened their invite in time`
        : `one of your invites went unopened`
      : `${who} passed on their invite`;
    return (
      `hey ${first} — ${what}, ` +
      `so you've got a spot free. open your invite link again and ` +
      `you can send it to someone else.`
    );
  }

  /** Copy the nudge for one free slot. */
  async function copyNudge(f: State['freeSlots'][number]) {
    const text = nudgeText(f);
    try {
      await navigator.clipboard.writeText(text);
      setMsg(`COPIED NUDGE FOR ${f.inviterName.toUpperCase()}`);
    } catch {
      setMsg(`CLIPBOARD REFUSED — ${text}`);
    }
  }

  /** Copy a code (or its link) straight from the tree. */
  async function copyCode(code: string, asLink: boolean) {
    const text = asLink ? `${window.location.origin}/?c=${code}` : code;
    try {
      await navigator.clipboard.writeText(text);
      setMsg(`COPIED: ${text}`);
    } catch {
      setMsg(`CLIPBOARD REFUSED — ${text}`);
    }
  }

  /**
   * Aim an unused code at a phone number. Reuses the same endpoint guests
   * use, so a seed code gets the same last-4 binding an invitee's code has —
   * a screenshotted seed can no longer be redeemed by whoever sees it.
   */
  async function aim(code: string) {
    const phone = window.prompt(
      `Bind ${code} to a phone number?\n\n` +
        `They'll need its last 4 digits to open the invite, so a forwarded ` +
        `screenshot is useless. Leave blank to cancel.`
    );
    if (!phone?.trim()) return;
    const res = await post('/api/invite', { code, phone: phone.trim() });
    if (res.result === 'badphone') {
      setMsg(`REJECTED: ${res.error}`);
      return;
    }
    if (res.result === 'already') {
      setMsg(`${code} IS ALREADY AIMED AT ${res.masked}. UNBIND FIRST.`);
      return;
    }
    if (res.result !== 'handoff' && res.result !== 'sent') {
      setMsg(`FAILED: ${res.result}`);
      return;
    }
    setHandoff({
      code,
      link: res.handoffLink ?? '',
      masked: res.masked,
      message: res.message ?? '',
    });
    // The banner renders above the tree; without this it appears off-screen
    // and reads as nothing having happened.
    setTimeout(() => handoffRef.current?.scrollIntoView({ block: 'center' }), 50);
    setMsg(
      res.result === 'sent'
        ? `TEXTED ${res.masked}.`
        : `${code} BOUND TO ${res.masked}. TAP THE LINK BELOW TO SEND IT.`
    );
    refresh();
  }

  /**
   * Send an aimed code. Uses the OS share sheet first — the same path guests
   * use, and the one confirmed to open Messages and return to the page. The
   * sms: link stays as a fallback for browsers without navigator.share.
   */
  async function sendAimed() {
    if (!handoff) return;
    const nav = navigator as Navigator & {
      share?: (d: { text?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function' && handoff.message) {
      try {
        await nav.share({ text: handoff.message });
        setMsg(`SENT ${handoff.code}.`);
      } catch {
        setMsg('NOT SENT — SHEET DISMISSED. TAP AGAIN WHEN READY.');
      }
      return;
    }
    if (handoff.link) window.location.href = handoff.link;
  }

  async function unbind(code: string) {
    if (
      !window.confirm(
        `Clear the phone number from ${code}?\n\n` +
          `Use this if you typed the wrong number. Until you aim it at a new ` +
          `one, anybody holding the link can open it — the last-4 check is ` +
          `what normally keeps it to one person.`
      )
    )
      return;
    const res = await post('/api/admin/unbind', { code });
    setMsg(res.cleared ? `${code} UNBOUND — can be re-aimed.` : `${code} NOT UNBINDABLE`);
    refresh();
  }

  /** Remove an accepted guest; their seat returns to the pool. */
  async function revoke(code: string, name: string) {
    if (
      !window.confirm(
        `Remove ${name} from the party?\n\n` +
          `Their seat goes back in the pool and their unused invitation dies. ` +
          `Anyone they already brought in stays. This cannot be undone.`
      )
    )
      return;
    const res = await post('/api/admin/revoke', { code });
    if (!res.ok) {
      setMsg(`COULD NOT REMOVE: ${res.reason}`);
      return;
    }
    setMsg(
      `REMOVED ${res.name}. ${res.remaining} SEATS OPEN.` +
        (res.freedChildren?.length
          ? ` THEIR ${res.freedChildren.length > 1 ? 'INVITES' : 'INVITE'} ` +
            `${res.freedChildren.join(', ')} ` +
            `${res.freedChildren.length > 1 ? 'WERE' : 'WAS'} KILLED.`
          : '')
    );
    refresh();
  }

  /**
   * Refund a guest's ticket in full; on a ticket sold through the venue, hand
   * the fee back to the venue too. On a ticket the venue already refunded in
   * its own dashboard, only the fee moves (RETURN FEE).
   */
  async function refundGuest(g: {
    code: string;
    name: string;
    amount: number | null;
    camera: number | null;
    cardFee?: number | null;
    ticket: string;
    venueSale?: boolean;
  }) {
    const feeOnly = g.ticket === 'refunded';
    // The whole charge goes back: the camera with the ticket, and the card
    // fee the guest paid on top of them.
    const total = (g.amount ?? 0) + (g.camera ?? 0) + (g.cardFee ?? 0);
    const what = g.camera ? 'ticket and camera' : 'ticket';
    const ask = feeOnly
      ? `Hand your fee on ${g.name}'s ticket back to the venue?\n\n` +
        `The venue refunded this guest from its own dashboard, which left your ` +
        `fee with you. This moves it to the venue's Stripe balance.`
      : `Refund ${g.name}'s ${what}${total ? ` (${dollars(total)})` : ''} in full?\n\n` +
        (g.venueSale ? `Your fee on it goes back to the venue too. ` : '') +
        `They stay on the list (REMOVE them if they shouldn't come), but the ` +
        `ticket stops counting as paid. This cannot be undone.`;
    if (!window.confirm(ask)) return;
    const res = await post('/api/admin/refund', { code: g.code });
    if (!res.ok) {
      setMsg(`COULD NOT REFUND: ${res.message ?? res.reason ?? 'unknown error'}`);
      return;
    }
    const who = g.name.toUpperCase();
    const parts = [
      res.refunded ? `REFUNDED ${who} ${dollars(res.refunded)}` : `${who} WAS ALREADY REFUNDED`,
      res.feeReturned ? `${dollars(res.feeReturned)} OF YOUR FEE WENT BACK TO THE VENUE` : '',
    ].filter(Boolean);
    setMsg(parts.join(' · ') + '.');
    refresh();
  }

  async function purgeDemo() {
    if (!window.confirm('Wipe ALL demo codes and reset the demo counter?')) return;
    const res = await post('/api/admin/demo-purge', {});
    setMinters((m) => ({
      ...m,
      demo: { ...FRESH_MINTER, note: `DEMO WORLD PURGED — ${res.removed} CODES REMOVED.` },
    }));
    refresh();
  }

  /**
   * Erase the real party. The prompt says how many people that is and makes
   * the admin type the phrase, and the server checks the same phrase — this
   * is the one button on the page that cannot be undone and has no stand-in.
   */
  async function purgeLive() {
    const guests = state?.counts.accepted ?? 0;
    const codes = state?.codes.length ?? 0;
    const typed = window.prompt(
      `ERASE THE LIVE PARTY?\n\n` +
        `This permanently deletes ${guests} accepted guest${guests === 1 ? '' : 's'} ` +
        `and ${codes} code${codes === 1 ? '' : 's'}: the real guest list, every chain, ` +
        `and the seat count. Event settings and the demo world are kept. ` +
        `There is no undo.\n\n` +
        `Use [EXPORT CSV] first if you need the door list.\n\n` +
        `Type PURGE LIVE to continue.`
    );
    if (typed === null) return;
    if (typed.trim() !== 'PURGE LIVE') {
      setMsg('NOT PURGED: THAT WAS NOT "PURGE LIVE". NOTHING WAS DELETED.');
      return;
    }
    const res = await post('/api/admin/live-purge', { confirm: 'PURGE LIVE' });
    if (res.ok) {
      setMsg(
        `LIVE WORLD PURGED — ${res.removed} CODE${res.removed === 1 ? '' : 'S'} AND ` +
          `${res.guests} GUEST${res.guests === 1 ? '' : 'S'} REMOVED. ` +
          `THE ROOM IS EMPTY. MINT NEW SEEDS.`
      );
      setMinter('live', FRESH_MINTER);
      setFolded(new Set());
      setOpenRows(new Set());
      setFind('');
    } else {
      setMsg(`NOT PURGED${res.error ? `: ${res.error}` : ''}`);
    }
    refresh();
  }

  /**
   * Who pays Stripe's card fee. Saved the moment it flips, apart from the
   * form above, because it changes what every guest is charged and should
   * never ride along unnoticed with an edit to the date.
   */
  async function flipCardFee() {
    if (!state) return;
    const next = !state.settings.passCardFee;
    const ask = next
      ? `Have guests pay the card fee?\n\n` +
        `Each order gets a processing fee on top, just enough to cover Stripe's ` +
        `2.9% + 30¢ (a $20 ticket becomes ${dollars(shownPrice(2000, true))}). Every price ` +
        `guests see includes it. Neither you nor the venue pays Stripe anything.\n\n` +
        `Applies to checkouts from now on; tickets already paid stay as they were.`
      : `Stop charging guests the card fee?\n\n` +
        `Stripe's fee comes out of the ticket money again, from now on.`;
    if (!window.confirm(ask)) return;
    const res = await post('/api/admin/settings', { passCardFee: next });
    if (res.ok) {
      setMsg(next ? 'GUESTS NOW PAY THE CARD FEE.' : 'THE CARD FEE COMES OUT OF THE TAKINGS AGAIN.');
      refresh();
    } else {
      setMsg(`REJECTED: ${res.error ?? 'unknown error'}`);
    }
  }

  async function saveSettings() {
    if (!draft) return;
    const cents = centsFromForm(draft.ticketPrice);
    if (cents === null) {
      setMsg('REJECTED: TICKET $ must be a dollar amount, e.g. 20 or 20.00');
      return;
    }
    const cameraCents = centsFromForm(draft.cameraPrice);
    if (cameraCents === null) {
      setMsg('REJECTED: CAMERA $ must be a dollar amount, e.g. 15 — or 0 for off');
      return;
    }
    // Tiers and the money arithmetic save from TierEditor; leave them out of
    // this one, or a stale copy here would put back what was just changed.
    const { tiers: _tiers, splitPct: _split, venueFirst: _venue, passCardFee: _fee, ...fields } = draft;
    const res = await post('/api/admin/settings', {
      ...fields,
      ticketPrice: cents,
      cameraPrice: cameraCents,
    });
    if (res.ok) {
      dirtyRef.current = false;
      setMsg('SETTINGS SAVED. LIVE IMMEDIATELY — NO REDEPLOY NEEDED.');
      refresh();
    } else {
      setMsg(`REJECTED: ${res.error ?? 'unknown error'}`);
    }
  }

  async function copyEmails() {
    if (!state?.guests.length) return;
    const text = state.guests
      .map((g) =>
        [
          String(g.position).padStart(2, '0'),
          g.name,
          g.chain || 'NO COLOR',
          g.instagram ? `@${g.instagram}` : g.noInstagram ? 'NO IG (CHOSE)' : 'NO IG',
          g.ticket === 'paid' ? `PAID${g.tier ? ` ${g.tier}` : ''}` : g.ticket === 'refunded' ? 'REFUNDED' : 'UNPAID',
          g.camera && g.ticket === 'paid' ? '+CAMERA' : '',
          g.phone,
        ]
          .filter(Boolean)
          .join('  ')
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setMsg(`COPIED ${state.guests.length} GUESTS.`);
    } catch {
      setMsg('CLIPBOARD REFUSED — use EXPORT CSV.');
    }
  }

  /** One handle per line, to hold against the follow requests on the
   *  private account. Guests with no handle are listed after, so gaps show:
   *  first those who chose to go without (with the address to email them
   *  the street on the day), then those who were never asked or never
   *  answered. */
  async function copyHandles() {
    if (!state?.guests.length) return;
    const have = state.guests.filter((g) => g.instagram);
    const chose = state.guests.filter((g) => !g.instagram && g.noInstagram);
    const missing = state.guests.filter((g) => !g.instagram && !g.noInstagram);
    const text = [
      ...have.map((g) => `@${g.instagram}  ${g.name}`),
      ...(chose.length
        ? ['', `NO INSTAGRAM, BY CHOICE (${chose.length}) — EMAIL THEM THE ADDRESS:`, ...chose.map((g) => `${g.name}  ${g.email || 'NO EMAIL'}`)]
        : []),
      ...(missing.length ? ['', `NO HANDLE (${missing.length}):`, ...missing.map((g) => g.name)] : []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      const gaps = [
        chose.length ? `${chose.length} CHOSE NONE` : '',
        missing.length ? `${missing.length} HAVE NONE ON FILE` : '',
      ].filter(Boolean);
      setMsg(`COPIED ${have.length} HANDLES${gaps.length ? ` — ${gaps.join(', ')}` : ''}.`);
    } catch {
      setMsg('CLIPBOARD REFUSED — use EXPORT CSV.');
    }
  }

  /** Open a tree row to show its trace, code and actions, or close it. */
  const toggleRow = (id: number) =>
    setOpenRows((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Find one guest in the live chain and bring the chain into view. */
  function showInChain(code: string) {
    setFind(code);
    setTimeout(() => chainRef.current?.scrollIntoView({ block: 'start' }), 50);
  }

  /** FIND only searches once there is enough to go on. */
  const findResults = (idx: ChainIndex<CodeRow>) =>
    normalizeQuery(find).length >= 2 ? findInChain(idx, find) : null;

  /**
   * The invite chain, one seed at a time, as people and their invitations.
   *
   * Each code prints as one of two kinds of row, because a code is two
   * things. Accepted, it is a PERSON: `■ #02 RYAN PARK ← ALEX #01`, name
   * first, with the person whose invitation they came in on. Not accepted, it
   * is an INVITATION hanging under whoever holds it: `· INVITE 2 → JO · OPEN`,
   * which of their slots it is, who it was meant for, and where it stands.
   * Codes step back to the end of the row; they are how a link is matched,
   * not how anyone is recognised.
   *
   * Tapping a row opens its trace back to the seed, its code and its actions.
   * The rows stay one line each on a phone, which the buttons used to break.
   */
  function renderTree(codes: CodeRow[], demo = false) {
    const idx = indexChain(codes);
    const chains = chainStats(codes);
    const found = demo ? null : findResults(idx);
    const hit = new Set(found?.hits.map((h) => h.id));
    const kidsOf = (c: CodeRow) =>
      (idx.kids.get(c.id) ?? []).filter((k) => !found || found.shown.has(k.id));

    // Everything hanging off a root, so a folded chain can still report
    // how many people it brought in.
    const branchStats = (root: CodeRow) => {
      let total = 0;
      let accepted = 0;
      const stack = [...(idx.kids.get(root.id) ?? [])];
      while (stack.length) {
        const n = stack.pop()!;
        total++;
        if (n.status === 'accepted') accepted++;
        stack.push(...(idx.kids.get(n.id) ?? []));
      }
      return { total, accepted };
    };

    const out: React.ReactNode[] = [];
    const row = (key: string, gutter: Gutter, body: React.ReactNode, cls = '') =>
      out.push(
        <div className={`line tree-row${cls ? ` ${cls}` : ''}`} key={key}>
          <TreeGutter cells={gutter} />
          <span className="tree-body">{body}</span>
        </div>
      );

    const glyph = (n: CodeRow) => (
      <span className="chip" style={chip(hexOf(n.chain_color))}>
        {statusGlyph(n)}
      </span>
    );

    /** The one line a code gets: a person, or an invitation. */
    const summary = (n: CodeRow) => {
      if (isPerson(n)) {
        const by = inviterOf(idx, n);
        return (
          <>
            {glyph(n)}{' '}
            <span className={n.status === 'accepted' ? 'tree-main' : 'tree-main dim'}>
              {seatTag(n) && `${seatTag(n)} `}
              {personName(n)}
            </span>
            {n.status === 'dead' && <span className="dim"> · REMOVED</span>}
            <span className="dim nw">{by ? `  ← ${shortTag(by)}` : '  · SEED'}</span>
          </>
        );
      }
      const to = invitedTo(n);
      const free = isFreeSlot(idx, n);
      return (
        <>
          {glyph(n)}{' '}
          <span className={n.status === 'unused' ? 'tree-main' : 'tree-main dim'}>
            {inviteLabel(n)}
            {/* → ? : its holder has not said who it is for yet. */}
            {to ? ` → ${to}` : n.issuer_id != null ? ' → ?' : ''}
          </span>
          <span className={free ? 'warn' : 'dim'}>{` · ${inviteState(idx, n)}`}</span>
          {/* Off on a phone, where it pushed rows onto a second line: an
              open row shows it, and FIND takes one. */}
          <span className="dim nw tree-code">{`  ${n.code}`}</span>
        </>
      );
    };

    /** What opens under a tapped row: where it came from, then what to do. */
    const details = (n: CodeRow): React.ReactNode[] => {
      const lines: React.ReactNode[] = [<span className="dim">{traceText(idx, n)}</span>];
      if (isPerson(n)) {
        const asked = invitedTo(n);
        lines.push(
          <span className="dim">
            {`CAME IN ON ${cameInOn(idx, n)} · CODE ${n.code}`}
            {n.instagram ? ` · @${n.instagram}` : ''}
          </span>
        );
        if (asked && !personName(n).startsWith(asked)) {
          lines.push(<span className="warn">{`INVITED AS ${asked} — SOMEONE ELSE MAY HAVE USED IT`}</span>);
        }
        return lines;
      }
      if (n.status === 'declined') {
        const rep = replacementOf(idx, n);
        const by = inviterOf(idx, n);
        if (rep) {
          const to = invitedTo(rep);
          lines.push(<span className="dim">{`REPLACED BY ${rep.code}${to ? ` FOR ${to}` : ''}, JUST BELOW.`}</span>);
        } else if (isFreeSlot(idx, n) && by) {
          lines.push(
            <span className="warn">
              {`${personName(by)} CAN SEND A NEW ONE FROM THEIR OWN LINK — SEE FREE SLOTS.`}
            </span>
          );
        }
      }
      if (n.status !== 'unused') return lines;
      const holder = inviterOf(idx, n);
      if (holder && !invitedTo(n)) {
        lines.push(
          <span className="dim">{`NOT NAMED YET — ${personName(holder)} HASN'T SAID WHO IT'S FOR.`}</span>
        );
      }
      if (n.invitee_phone) {
        lines.push(
          <span className="dim">
            {`AIMED AT ${n.invitee_phone}`}
            {n.sms_status ? ` [${SMS_LABEL[n.sms_status] ?? n.sms_status.toUpperCase()}]` : ''}
            {n.passphrase ? ` "${n.passphrase}"` : ''}
          </span>
        );
      }
      lines.push(
        <>
          <span className="act" onClick={() => copyCode(n.code, true)}>
            [COPY LINK]
          </span>{' '}
          <span className="act" onClick={() => copyCode(n.code, false)}>
            [COPY CODE]
          </span>{' '}
          {n.invitee_phone ? (
            <span className="act" onClick={() => unbind(n.code)}>
              [CLEAR NUMBER]
            </span>
          ) : (
            <span className="act" onClick={() => aim(n.code)}>
              [AIM AT PHONE]
            </span>
          )}{' '}
          <span className="act" onClick={() => kill(n.code)}>
            [KILL]
          </span>
        </>
      );
      return lines;
    };

    /** The line above each seed: its colour, and who is still in it. */
    const header = (r: CodeRow) => {
      const s = chains.get(r.id) ?? { accepted: 0, open: 0 };
      const live = s.accepted + s.open > 0;
      const canFold = !found && (idx.kids.get(r.id)?.length ?? 0) > 0;
      out.push(
        <div className="line tree-head" key={`h${r.id}`}>
          {canFold ? (
            <span
              className="act"
              onClick={() => {
                const next = new Set(folded);
                if (next.has(r.code)) next.delete(r.code);
                else next.add(r.code);
                setFolded(next);
              }}
            >
              {folded.has(r.code) ? '[+]' : '[-]'}
            </span>
          ) : (
            <span className="dim">{'───'}</span>
          )}{' '}
          {r.chain_color ? (
            <>
              {/* Faded once nobody is left in it: the colour is free again. */}
              <span
                className="chip nw"
                style={{ ...chip(hexOf(r.chain_color)), opacity: live ? 1 : 0.45 }}
              >
                {`── ${r.chain_color}`}
              </span>
              <span className="dim">
                {' · '}
                <span className="nw">{`${s.accepted} IN`}</span>
                {' · '}
                <span className="nw">{`${s.open} OPEN`}</span>
              </span>
            </>
          ) : live ? (
            // Only chains that predate colours can get here.
            <>
              <span className="warn">── NO COLOR</span>{' '}
              <span className="act" onClick={() => setChainColor(r.code, demo)}>
                [SET COLOR]
              </span>
            </>
          ) : (
            <span className="dim">── NO COLOR</span>
          )}
        </div>
      );
    };

    const walk = (n: CodeRow, prefix: Gutter, isLast: boolean, isRoot: boolean) => {
      const kids = kidsOf(n);
      const shut = isRoot && !found && folded.has(n.code) && kids.length > 0;
      const branch: Gutter = isRoot ? [] : [...prefix, isLast ? 'elbow' : 'tee'];
      // What everything below this row is drawn after: its own invitations'
      // branches, and its details.
      const under: Gutter = isRoot ? [] : [...prefix, isLast ? 'blank' : 'pipe'];
      const open = openRows.has(n.id);
      row(
        String(n.id),
        branch,
        <>
          <span className="tree-tap" onClick={() => toggleRow(n.id)}>
            {summary(n)}
            {/* Non-breaking, so the marker never wraps onto a line alone. */}
            <span className="dim">{open ? '\u00a0▾' : '\u00a0▸'}</span>
          </span>
          {/* Handing out seeds is the host's job, so a seed's link stays
              one tap away without opening the row. */}
          {isRoot && n.status === 'unused' && (
            <>
              {' '}
              <span className="act" onClick={() => copyCode(n.code, true)}>
                [COPY LINK]
              </span>
            </>
          )}
        </>,
        hit.has(n.id) ? 'tree-hit' : ''
      );
      if (open) {
        const g: Gutter = [...under, kids.length && !shut ? 'pipe' : 'blank'];
        details(n).forEach((d, i) => row(`${n.id}-d${i}`, g, d, 'tree-detail'));
      }
      if (shut) {
        const { total, accepted } = branchStats(n);
        row(`${n.id}-folded`, ['elbow'], <span className="dim">{`${total} more in this chain · ${accepted} accepted`}</span>);
        return;
      }
      kids.forEach((k, i) => walk(k, under, i === kids.length - 1, false));
    };

    const roots = (idx.kids.get(null) ?? []).filter((r) => !found || found.shown.has(r.id));
    for (const r of roots) {
      header(r);
      walk(r, [], true, true);
    }
    return out;
  }

  /**
   * FIND, above the live tree: what matched, each as one line from the seed
   * down, so "who brought this person in" and "whose link is this" are
   * answered without reading the tree at all.
   */
  function renderFind(codes: CodeRow[]) {
    const idx = indexChain(codes);
    const found = findResults(idx);
    const SHOWN = 8;
    return (
      <>
        <div className="line field">
          <span className="field-label">FIND </span>
          <input
            style={inputStyle}
            value={find}
            placeholder="name, code, link or @handle"
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setFind('')}
          />
          {find ? (
            <span className="act" onClick={() => setFind('')}>
              [CLEAR]
            </span>
          ) : (
            <span className="dim field-hint">who invited them, or whose link it is</span>
          )}
        </div>
        {found &&
          (found.hits.length === 0 ? (
            <div className="line dim">{`NOTHING IN THE CHAIN MATCHES "${find.trim()}".`}</div>
          ) : (
            <>
              <div className="line dim">
                {`${found.hits.length} FOUND — EACH LINE RUNS FROM THE SEED DOWN; EACH NAME INVITED THE NEXT.`}
              </div>
              {found.hits.slice(0, SHOWN).map((h) => (
                <div className="line tree-row" key={`t${h.id}`}>
                  <TreeGutter cells={['blank']} />
                  <span className="tree-body">
                    <span className="chip" style={chip(hexOf(h.chain_color))}>
                      {statusGlyph(h)}
                    </span>{' '}
                    {traceText(idx, h)}
                  </span>
                </div>
              ))}
              {found.hits.length > SHOWN && (
                <div className="line dim">{`  … AND ${found.hits.length - SHOWN} MORE. TYPE MORE TO NARROW IT.`}</div>
              )}
            </>
          ))}
      </>
    );
  }

  /**
   * What the door needs: accepted guests per colour. Plus a warning for any
   * live chain left without a colour, which only a pre-colour seed can be.
   */
  function renderChainSummary(codes: CodeRow[]) {
    if (!state) return null;
    const perColor = new Map<string, number>();
    for (const c of codes) {
      if (c.status === 'accepted' && c.chain_color) {
        perColor.set(c.chain_color, (perColor.get(c.chain_color) ?? 0) + 1);
      }
    }
    const chains = chainStats(codes);
    const uncolored = codes.filter((c) => {
      const s = chains.get(c.id);
      return c.issuer_id === null && !c.chain_color && s && s.accepted + s.open > 0;
    }).length;
    const shown = [
      ...state.palette.map((p) => p.name),
      // A name no longer in the palette still has guests holding it.
      ...[...perColor.keys()].filter((n) => !hexOf(n)),
    ].filter((n) => perColor.has(n));
    return (
      <>
        <div className="line">
          <span className="dim">WRISTBANDS </span>
          {shown.length === 0 ? (
            <span className="dim">— NOBODY IN YET</span>
          ) : (
            shown.map((n, i) => (
              <React.Fragment key={n}>
                {i > 0 && <span className="dim"> · </span>}
                <span className="chip" style={chip(hexOf(n))}>
                  {n} {perColor.get(n)}
                </span>
              </React.Fragment>
            ))
          )}
        </div>
        {uncolored > 0 && (
          <div className="line warn">
            {uncolored} LIVE {uncolored === 1 ? 'CHAIN HAS' : 'CHAINS HAVE'} NO COLOR —
            THERE WERE MORE SEEDS THAN COLORS. [SET COLOR] ON THE SEED.
          </div>
        )}
      </>
    );
  }

  if (authed === null) {
    return (
      <div className="crt">
        <div className="log admin">
          <div className="line dim">CONNECTING ...</div>
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="crt">
        <div className="log admin">
          <div className="line">HYPERLINK CONTROL NODE</div>
          <div className="line dim">OPERATOR ACCESS ONLY.</div>
          <div className="line">&nbsp;</div>
          <div className="line">
            <span>PASSWORD &gt; </span>
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && login()}
              autoFocus
              style={{ ...inputStyle, borderBottom: 'none', width: '14em' }}
            />
          </div>
          {err && <div className="line warn">{err}</div>}
        </div>
      </div>
    );
  }

  const c = state?.counts;
  const d = state?.demoCounts;
  // The live chain, for the door list's "← who invited them".
  const guestIdx = state
    ? { idx: indexChain(state.codes), byCode: new Map(state.codes.map((x) => [x.code, x])) }
    : null;
  // Disposable cameras bought with tickets: the number to have at the door.
  // A refunded ticket's camera was refunded with it.
  const cameras = state?.guests.filter((g) => g.camera && g.ticket === 'paid').length ?? 0;
  // Through the door so far, from the scanner's check-ins.
  const arrived = state?.guests.filter((g) => g.checkedInAt).length ?? 0;

  /** Where one world's minter stands: the colour it will use and that colour's group. */
  const minterView = (w: WorldKey) => {
    const taken = new Set(state?.taken[w] ?? []);
    const nextFree = state?.palette.find((p) => !taken.has(p.name))?.name ?? null;
    const { pick, count } = minters[w];
    const chosen = pick ?? nextFree;
    const groups = colorGroups((w === 'demo' ? state?.demoCodes : state?.codes) ?? []);
    return { nextFree, chosen, groups, group: chosen ? groups.get(chosen) : undefined, count };
  };

  const mintLabel = (w: WorldKey) => {
    const { chosen, group, count } = minterView(w);
    const kind = w === 'demo' ? 'DEMO' : 'SEED';
    const what = `${kind} ${count === 1 ? 'CODE' : 'CODES'}`;
    if (!chosen) return `[+ MINT ${count === 1 ? '' : `${count} `}${what}]`;
    if (group) return `[+ ADD ${count} ${what} TO ${chosen}]`;
    return `[+ MINT ${count === 1 ? '' : `${count} `}${chosen} ${what}]`;
  };

  /** Colour chips, the chosen group, and how many: the lines above a mint button. */
  const seedPicker = (w: WorldKey) => {
    if (!state) return null;
    const { nextFree, chosen, groups, group, count } = minterView(w);
    return (
      <>
        <div className="line">
          <span className="dim">{w === 'demo' ? 'DEMO SEED COLOR ' : 'SEED COLOR '}</span>
          {state.palette.map((p) => {
            const seeds = groups.get(p.name)?.seeds ?? 0;
            const label = `${chosen === p.name ? '■ ' : ''}${p.name}${seeds ? ` ×${seeds}` : ''}`;
            return (
              <React.Fragment key={p.name}>
                <span
                  className="act chip"
                  style={{ ...chip(p.hex), opacity: chosen && chosen !== p.name ? 0.6 : 1 }}
                  onClick={() => setMinter(w, { pick: p.name === nextFree ? null : p.name })}
                >
                  [{label}]
                </span>{' '}
              </React.Fragment>
            );
          })}
        </div>
        {w === 'live' && (
          <div className="line dim">
            ×n = seeds already in that color. Pick one of those to add more seeds
            to its group: everyone they bring in wears the same wristband. Left
            alone, it takes the next unused color.
          </div>
        )}
        {group && chosen && (
          <div className="line">
            <span className="chip" style={chip(hexOf(chosen))}>
              {chosen}
            </span>{' '}
            <span className="dim">
              <span className="nw">
                {group.seeds} SEED{group.seeds === 1 ? '' : 'S'}
              </span>
              {' · '}
              <span className="nw">{group.accepted} IN</span>
              {' · '}
              <span className="nw">{group.open} OPEN</span>
              {' — '}
              NEW SEEDS JOIN THIS GROUP.
            </span>
          </div>
        )}
        {!chosen && (
          <div className="line warn">
            ALL {state.palette.length} {w === 'demo' ? 'DEMO ' : ''}COLORS HAVE A
            GROUP. PICK ONE ABOVE TO ADD THESE SEEDS TO IT, OR NOTHING IS MINTED.
          </div>
        )}
        <div className="line">
          <span className="dim">HOW MANY </span>
          <span className="nw">
            <span
              className={count > 1 ? 'act' : 'dim'}
              onClick={() => setMinter(w, { count: Math.max(1, count - 1) })}
            >
              [−]
            </span>{' '}
            <span>{String(count).padStart(2, ' ')}</span>{' '}
            <span
              className={count < MAX_BATCH ? 'act' : 'dim'}
              onClick={() => setMinter(w, { count: Math.min(MAX_BATCH, count + 1) })}
            >
              [+]
            </span>
          </span>
        </div>
      </>
    );
  };

  /** The seeds one world just minted, with copy-all. */
  const batchBlock = (w: WorldKey) => {
    const batch = minters[w].batch;
    if (!batch) return null;
    const n = batch.codes.length;
    return (
      <div className="admin-block">
        <div className="line">
          <span className="dim">JUST MINTED </span>
          <span className="chip nw" style={chip(hexOf(batch.color))}>
            {n} {batch.color} {w === 'demo' ? 'DEMO ' : ''}SEED{n === 1 ? '' : 'S'}
          </span>
        </div>
        <div className="line">
          {batch.codes.map((code, i) => (
            <React.Fragment key={code}>
              {i > 0 && ' '}
              <span className="nw">{code}</span>
            </React.Fragment>
          ))}
        </div>
        <div className="line">
          <span className="act" onClick={() => copyBatch(w, true)}>
            [COPY {n === 1 ? 'LINK' : `ALL ${n} LINKS`}]
          </span>{' '}
          <span className="act" onClick={() => copyBatch(w, false)}>
            [COPY {n === 1 ? 'CODE' : `ALL ${n} CODES`}]
          </span>{' '}
          <span className="act" onClick={() => setMinter(w, { batch: null })}>
            [DISMISS]
          </span>
        </div>
        <div className="line dim">
          {w === 'demo'
            ? 'One per line. Open one on the main site to run the flow as a guest.'
            : 'One per line, to paste into your notes. Each one is in the chain ' +
              'below too, with [COPY LINK] and [AIM AT PHONE]. One seed per person.'}
        </div>
      </div>
    );
  };

  return (
    <div className="crt">
      <div className="log admin">
        <div className="line">HYPERLINK CONTROL NODE // LIVE</div>
        {c && (
          <div className="admin-block">
            <div className="line">
              <Pairs
                items={[
                  ['ACCEPTED', `${c.accepted}/${c.capacity}`],
                  ['REMAINING', c.remaining],
                  ['PENDING', c.pending],
                  ['DECLINED', c.declined],
                  ['DEAD', c.dead],
                ]}
              />
            </div>
          </div>
        )}
        {state && <div className="admin-block">{seedPicker('live')}</div>}
        <div className="admin-block">
          <span className="act" onClick={() => generate('live')}>
            {mintLabel('live')}
          </span>{' '}
          <span className="act" onClick={copyEmails}>
            [COPY DOOR LIST]
          </span>{' '}
          <span className="act" onClick={copyHandles}>
            [COPY IG HANDLES]
          </span>{' '}
          <a className="act" href="/api/admin/export" style={{ textDecoration: 'none' }}>
            [EXPORT CSV]
          </a>{' '}
          <span className="act" onClick={refresh}>
            [REFRESH]
          </span>
        </div>
        {batchBlock('live')}
        {msg && <div className="line warn">{msg}</div>}
        {handoff?.link && (
          <div className="admin-block" ref={handoffRef}>
            <div className="line">
              <span className="act cta" onClick={sendAimed}>
                &gt;&gt; SEND {handoff.code} TO {handoff.masked} &lt;&lt;
              </span>{' '}
              <span className="act" onClick={() => setHandoff(null)}>
                [DISMISS]
              </span>
            </div>
            <div className="line dim">
              Tap that to pick them in Messages. Aiming only prepares the text —
              nothing is sent until you do. On a computer nothing will open;
              use [COPY LINK] instead.
            </div>
          </div>
        )}

        {/* ── EVENT SETTINGS ─────────────────────────────────────── */}
        <div className="admin-block">
          <div className="line dim">── EVENT SETTINGS ───────────────────</div>
          <div className="line dim">
            Edit and save. Takes effect immediately for everyone — no redeploy.
          </div>
          {draft &&
            FIELDS.map((f) => (
              <div className="line field" key={f.key}>
                <span className="field-label">{f.label} </span>
                <input
                  style={inputStyle}
                  value={String(draft[f.key] ?? '')}
                  inputMode={
                    f.key === 'capacity' || f.key === 'demoCapacity' || f.key === 'spotsShownAt'
                      ? 'numeric'
                      : 'text'
                  }
                  // The keyboard covers the bottom of a fixed-height screen,
                  // so bring the field being edited into the middle of what
                  // is left.
                  onFocus={(e) =>
                    e.currentTarget.scrollIntoView({ block: 'center' })
                  }
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setDraft({ ...draft, [f.key]: e.target.value });
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && saveSettings()}
                />
                {f.key === 'ticketPrice' && (state?.settings.tiers?.length ?? 0) > 0 ? (
                  // Said where the price is typed: with tiers saved this
                  // number is not what anyone pays.
                  <span className="warn field-hint">
                    ignored — {state!.settings.tiers!.length} ticket tiers are on sale
                  </span>
                ) : f.key === 'spotsShownAt' && state ? (
                  // What guests see right now, from the saved number: the
                  // count only appears once this few are left.
                  <span className="dim field-hint">
                    {state.counts.remaining <= state.settings.spotsShownAt
                      ? `showing now — ${state.counts.remaining} left`
                      : `hidden now — ${state.counts.remaining} left, shows at ${state.settings.spotsShownAt}`}
                  </span>
                ) : (
                  <span className="dim field-hint">{f.hint}</span>
                )}
              </div>
            ))}
          <div className="line">
            <span className="act" onClick={saveSettings}>
              [SAVE SETTINGS]
            </span>{' '}
            <span
              className="act"
              onClick={() => {
                dirtyRef.current = false;
                setDraft(state?.settings ? toForm(state.settings) : null);
                setMsg('REVERTED.');
              }}
            >
              [REVERT]
            </span>
          </div>
          {state && (
            <div className="line field">
              <span className="field-label">CARD FEE   </span>
              <span className="act" onClick={flipCardFee}>
                {state.settings.passCardFee ? '[GUESTS PAY IT]' : '[TAKINGS PAY IT]'}
              </span>
              <span className="dim field-hint">
                {state.settings.passCardFee
                  ? `added at checkout, in every price: $20 → ${dollars(shownPrice(2000, true))}. tap to stop`
                  : `stripe's 2.9% + 30¢ comes out of the ticket money. tap to pass it to guests`}
              </span>
            </div>
          )}
        </div>

        {/* Google passes update the same way (lib/googleLive.ts). */}
        {state?.wallet?.google.on && (
          <div className="admin-block">
            <div className="line dim">── GOOGLE WALLET ────────────────────</div>
            <div className="line">{`${state.wallet.google.passes} SAVE LINK${state.wallet.google.passes === 1 ? '' : 'S'} OPENED`}</div>
            <div className="line dim">
              THEY FOLLOW THE SETTINGS, AND GET THE ADDRESS ALERT WITH APPLE&apos;S. THE BUTTONS BELOW COVER BOTH.
            </div>
          </div>
        )}

        {/* ── APPLE WALLET ───────────────────────────────────────── */}
        {/* Passes follow the settings on their own: edit DATE, TIME or WHERE
            above, or colour a chain, and their phones update with an alert.
            The address alert goes out at ADDR DROP, from the first visit
            after it. These buttons are for testing, and for when that
            doesn't happen. */}
        {state?.wallet && (
          <div className="admin-block">
            <div className="line dim">── APPLE WALLET ─────────────────────</div>
            {!state.wallet.apple ? (
              <div className="line dim">NOT SET UP. SEE RUNBOOK → WALLET PASSES.</div>
            ) : (
              <>
                <div className="line">
                  {`${state.wallet.livePasses} PASS${state.wallet.livePasses === 1 ? '' : 'ES'} IN WALLET`}
                  <span className="dim">
                    {`  · ${state.wallet.demoPasses} DEMO · ON ${state.wallet.phones} PHONE${state.wallet.phones === 1 ? '' : 'S'}`}
                  </span>
                </div>
                <div className="line dim">
                  {state.wallet.pushedAt
                    ? `LAST UPDATE SENT ${fmtWhen(state.wallet.pushedAt)} TO ${state.wallet.pushedTo} PHONE${state.wallet.pushedTo === 1 ? '' : 'S'}. `
                    : 'NO UPDATES SENT YET. '}
                  DATE, TIME, WHERE AND CHAIN COLOURS UPDATE PASSES ON THEIR OWN, WITH AN ALERT.
                </div>
                <div className="line">
                  <span className="dim">ADDRESS ALERT  </span>
                  {state.wallet.address === 'sealed'
                    ? 'WAITING FOR ADDRESS AND ADDR DROP.'
                    : state.wallet.address === 'due'
                      ? `GOES OUT AT ${state.settings.addressAt.replace('T', ' ')} (NY), ON THE FIRST VISIT AFTER.`
                      : state.wallet.alertedForThisDrop && state.wallet.dropAlertedAt
                        ? `SENT ${fmtWhen(state.wallet.dropAlertedAt)}.`
                        : 'ADDRESS IS OUT, ALERT NOT SENT YET: IT GOES WITH THE NEXT VISIT, OR SEND IT NOW.'}
                </div>
                <div className="line">
                  <span className={`act${walletBusy ? ' dim' : ''}`} onClick={() => !walletBusy && walletAction('address')}>
                    [SEND ADDRESS ALERT]
                  </span>
                  <span className="dim">{'  every pass. only once the address is out'}</span>
                </div>
                {/* Wallet only alerts when the words change, so a second test
                    needs the demo passes put back to "not out yet" first. */}
                {state.wallet.demoAlertAt ? (
                  <div className="line">
                    <span className={`act${walletBusy ? ' dim' : ''}`} onClick={() => !walletBusy && walletAction('reset')}>
                      [RESET DEMO PASSES]
                    </span>
                    <span className="dim">{`  tested ${fmtWhen(state.wallet.demoAlertAt)}. puts them back to not out yet, quietly, to test again`}</span>
                  </div>
                ) : (
                  <div className="line">
                    <span className={`act${walletBusy ? ' dim' : ''}`} onClick={() => !walletBusy && walletAction('demo')}>
                      [TEST ON DEMO PASSES]
                    </span>
                    <span className="dim">{'  demo passes only, any time'}</span>
                  </div>
                )}
                <div className="line">
                  <span className={`act${walletBusy ? ' dim' : ''}`} onClick={() => !walletBusy && walletAction('update')}>
                    [SEND UPDATE NOW]
                  </span>
                  <span className="dim">{'  every pass refetches. only changes alert'}</span>
                </div>
                {walletBusy && <div className="line dim">SENDING…</div>}
                {walletMsg && <div className={`line ${walletMsg.bad ? 'warn' : 'ok'}`}>{walletMsg.text}</div>}
              </>
            )}
          </div>
        )}

        <AddressMailPanel />

        {/* ── TICKET TIERS ───────────────────────────────────────── */}
        {state && (
          <TierEditor
            tiers={state.settings.tiers ?? []}
            splitPct={state.settings.splitPct}
            venueFirst={state.settings.venueFirst}
            passCardFee={!!state.settings.passCardFee}
            sales={state.sales}
            capacity={state.counts.capacity}
            post={post}
            say={setMsg}
            refresh={refresh}
          />
        )}

        {/* ── GUEST LIST ─────────────────────────────────────────── */}
        {state && (
          <GuestListPanel
            passes={state.passes ?? []}
            colors={state.palette.map((p) => p.name)}
            post={post}
            say={setMsg}
            refresh={refresh}
          />
        )}

        {/* ── VENUE ──────────────────────────────────────────────── */}
        {/* The venue's own Stripe account (Connect): tickets are sold through
            it once Stripe has cleared it, and the venue's first cut is
            settled from here after the night. */}
        {state && <VenuePanel post={post} say={setMsg} refresh={refresh} />}

        {/* ── FREE SLOTS ─────────────────────────────────────────── */}
        {/* Declined invitations nobody has refilled. Each row is a guest who
            is owed a replacement and almost certainly does not know it — the
            site cannot reach them, so the nudge goes out by DM from the
            account they already had to follow. */}
        <div className="admin-block">
          <div className="line dim">
            ── FREE SLOTS ({state?.freeSlots?.length ?? 0}) ──────────────
          </div>
          {!state?.freeSlots?.length ? (
            <div className="line dim">  NOBODY IS WAITING ON A REPLACEMENT.</div>
          ) : (
            <>
              <div className="line dim">
                {'  '}DM EACH FROM {state.settings.igHandle}.
              </div>
              <div className="line dim">
                {'  '}THEY REFILL IT ON THEIR OWN SCREEN.
              </div>
              <div className="line">&nbsp;</div>
              {state.freeSlots.map((f) => {
                const hex =
                  state.palette.find((p) => p.name === f.chainColor)?.hex ??
                  undefined;
                return (
                  <React.Fragment key={`${f.inviterCode}-${f.slot}`}>
                    <div className="line">
                      {'  '}
                      <span style={hex ? { color: hex } : undefined}>
                        {f.chainColor ?? '—'}
                      </span>{' '}
                      {f.position != null
                        ? `#${String(f.position).padStart(2, '0')} `
                        : ''}
                      {f.inviterName.toUpperCase()}
                      {' // INVITE '}
                      {f.slot}
                    </div>
                    {/* Who passed, and the action, on their own line: a long
                        name beside a button wrapped into an unreadable mess
                        on a phone. */}
                    <div className="line">
                      {'    '}
                      <span className="dim">
                        {f.expired
                          ? f.declinedBy
                            ? `${f.declinedBy.toUpperCase()} NEVER OPENED IT  `
                            : 'EXPIRED  '
                          : f.declinedBy
                            ? `${f.declinedBy.toUpperCase()} PASSED  `
                            : 'DECLINED  '}
                      </span>
                      <span className="act" onClick={() => copyNudge(f)}>
                        [COPY DM]
                      </span>
                    </div>
                  </React.Fragment>
                );
              })}
            </>
          )}
        </div>

        {/* ── INVITE CHAIN ───────────────────────────────────────── */}
        <div className="admin-block" ref={chainRef}>
          <div className="line dim">
            ── INVITE CHAIN ─────────────────────{' '}
            <span
              className="act"
              onClick={() => {
                setFolded(
                  new Set(
                    (state?.codes ?? [])
                      .filter((c) => c.issuer_id === null)
                      .map((c) => c.code)
                  )
                );
                setOpenRows(new Set());
              }}
            >
              [COLLAPSE ALL]
            </span>{' '}
            <span className="act" onClick={() => setFolded(new Set())}>
              [EXPAND ALL]
            </span>
          </div>
          <div className="line dim">
            {[
              '■ guest',
              '· open invite',
              '✗ declined / expired',
              '⊘ removed by you',
              '† killed / retired when full',
            ].map((item, i) => (
              <React.Fragment key={item}>
                {i > 0 && '   '}
                <span className="nw">{item}</span>
              </React.Fragment>
            ))}
          </div>
          <div className="line dim">
            ← NAME invited them · → NAME is who an invite is for · tap a row
            for its chain, code and actions
          </div>
          {state && renderChainSummary(state.codes)}
          {state && state.codes.length > 0 && renderFind(state.codes)}
          {state && state.codes.length > 0 ? (
            renderTree(state.codes)
          ) : (
            <div className="line dim">NO CODES YET. MINT A SEED.</div>
          )}
        </div>

        {/* ── DEMO WORLD ─────────────────────────────────────────── */}
        <div className="admin-block">
          <div className="line dim">
            ── DEMO WORLD ───────────────────────{' '}
            <span className="act" onClick={() => setShowDemo(!showDemo)}>
              [{showDemo ? 'HIDE' : 'SHOW'}]
            </span>
          </div>
          {showDemo && (
            <>
              <div className="line dim">
                A full copy of the party mechanics with its own counter. Demo
                codes run the real flow but never touch the guest list, door list,
                or CSV export.
              </div>
              {d && (
                <div className="line">
                  <Pairs
                    items={[
                      ['DEMO ACCEPTED', `${d.accepted}/${d.capacity}`],
                      ['REMAINING', d.remaining],
                      ['PENDING', d.pending],
                      ['DECLINED', d.declined],
                      ['DEAD', d.dead],
                    ]}
                  />
                </div>
              )}
              {seedPicker('demo')}
              <div className="line">
                <span className="act" onClick={() => generate('demo')}>
                  {mintLabel('demo')}
                </span>{' '}
                <span className="act" onClick={purgeDemo}>
                  [PURGE DEMO WORLD]
                </span>
              </div>
              {batchBlock('demo')}
              {minters.demo.note && <div className="line warn">{minters.demo.note}</div>}
              {state && state.demoCodes.length > 0 ? (
                renderTree(state.demoCodes, true)
              ) : (
                <div className="line dim">
                  NO DEMO CODES. MINT ONE AND OPEN IT ON THE MAIN SITE.
                </div>
              )}
            </>
          )}
        </div>

        {/* ── DOOR LIST ──────────────────────────────────────────── */}
        <div className="admin-block">
          <div className="line dim">
            ── DOOR LIST ({state?.guests.length ?? 0})
            {arrived ? ` · ${arrived} IN` : ''}
            {cameras ? ` · ${cameras} CAMERA${cameras === 1 ? '' : 'S'} TO HAND OUT` : ''}{' '}
            ───────────
          </div>
          <div className="line">
            <a className="act" href="/door" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
              [OPEN DOOR SCANNER]
            </a>
            <span className="dim">{'  scan tickets at the door'}</span>
          </div>
          {/* The password to give the door. Opens /door only, never this page. */}
          <div className="line field">
            <span className="field-label">DOOR PASSWORD </span>
            <input
              style={inputStyle}
              type="text"
              value={doorPw}
              placeholder={state?.door.source === 'none' ? 'set one for door staff' : 'type a new one to change it'}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                setDoorPw(e.target.value);
                setDoorMsg(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && saveDoorPw()}
            />
            {doorPw.trim() && (
              <span className="act" onClick={saveDoorPw}>
                [SET]
              </span>
            )}
          </div>
          <div className="line dim">
            {state?.door.source === 'admin'
              ? `SET HERE${state.door.changedAt ? ` ${new Date(state.door.changedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}. CHANGING IT LOGS OUT EVERY DOOR PHONE. `
              : state?.door.source === 'env'
                ? 'FROM VERCEL (DOOR_PASSWORD). SETTING ONE HERE REPLACES IT. '
                : 'NONE SET: ONLY THE ADMIN PASSWORD OPENS THE DOOR. '}
            {state?.door.source === 'admin' && (
              <span className="act" onClick={clearDoorPw}>
                [CLEAR]
              </span>
            )}
          </div>
          {doorMsg && <div className={`line ${doorMsg.bad ? 'warn' : 'ok'}`}>{doorMsg.text}</div>}
          {state?.guests.length ? (
            state.guests.map((g, i) => (
              <div className="line" key={i}>
                <span className="dim">
                  {String(g.position ?? 0).padStart(2, '0')}{'  '}
                </span>
                {/* Tapping the name finds them in the chain, with the line
                    of people above them. */}
                <span className="tree-tap" onClick={() => showInChain(g.code)}>
                  <span className="tree-main">{g.name}</span>
                </span>
                {(() => {
                  const me = guestIdx?.byCode.get(g.code);
                  const by = me && guestIdx ? inviterOf(guestIdx.idx, me) : null;
                  return <span className="dim nw">{by ? `  ← ${shortTag(by)}` : me ? '  · SEED' : ''}</span>;
                })()}
                {g.chain ? (
                  <span className="chip" style={chip(hexOf(g.chain))}>{`  ${g.chain}`}</span>
                ) : (
                  <span className="warn">{'  NO COLOR'}</span>
                )}
                {g.instagram ? (
                  <a
                    className="dim"
                    href={`https://instagram.com/${g.instagram}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >{`  @${g.instagram}`}</a>
                ) : g.noInstagram ? (
                  // Chose to go without: not a gap. The address reaches them
                  // through their own link and this email.
                  <span className="dim">{`  NO IG (CHOSE)${g.email ? ` · ${g.email}` : ''}`}</span>
                ) : (
                  <span className="dim">{'  NO IG'}</span>
                )}
                {g.ticket === 'paid' ? (
                  <>
                    <span className="dim">{`  PAID${g.tier ? ` · ${g.tier}` : ''}${g.amount != null ? ` · $${(g.amount / 100).toFixed(g.amount % 100 ? 2 : 0)}` : ''}`}</span>{' '}
                    {g.guestList && !g.camera ? null : (
                      <span className="act" onClick={() => refundGuest(g)}>[REFUND]</span>
                    )}
                  </>
                ) : g.ticket === 'refunded' ? (
                  <>
                    <span className="warn">{'  REFUNDED'}</span>
                    {g.venueSale && !g.feeReturned ? (
                      <>
                        {' '}
                        <span className="act" onClick={() => refundGuest(g)}>[RETURN FEE]</span>
                      </>
                    ) : null}
                  </>
                ) : null}
                {g.camera && g.ticket === 'paid' ? <span>{'  + CAMERA'}</span> : null}
                {g.checkedInAt ? (
                  <span className="ok">{`  ✓ IN ${new Date(g.checkedInAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</span>
                ) : null}
                <span className="dim">{g.phone ? `  ${g.phone}` : ''}</span>
                {g.invitedAs &&
                  !g.name.toLowerCase().startsWith(g.invitedAs.toLowerCase()) && (
                    <span className="warn">{`  (invited as ${g.invitedAs})`}</span>
                  )}{' '}
                <span className="act" onClick={() => revoke(g.code, g.name)}>
                  [REMOVE]
                </span>
              </div>
            ))
          ) : (
            <div className="line dim">NOBODY HAS ACCEPTED YET.</div>
          )}
        </div>

        {/* ── DANGER ─────────────────────────────────────────────── */}
        <div className="admin-block">
          <div className="line warn">── DANGER ZONE ──────────────────────</div>
          <div className="line dim">
            Erases the live party: every code, guest and chain, and the seat count
            back to zero. Event settings and the demo world stay. This cannot be
            undone, so export the door list first.
          </div>
          <div className="line">
            <a className="act" href="/api/admin/export" style={{ textDecoration: 'none' }}>
              [EXPORT CSV FIRST]
            </a>{' '}
            <span className="act warn" onClick={purgeLive}>
              [PURGE LIVE WORLD]
            </span>
          </div>
        </div>

        <div className="line dim">AUTO-REFRESH 15S</div>
      </div>
    </div>
  );
}
