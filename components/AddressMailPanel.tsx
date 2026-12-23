'use client';

import AdminSection from '@/components/AdminSection';
import React, { useCallback, useEffect, useState } from 'react';

// The kinds lib/manualMail.ts knows, as the pickers name them.
const KINDS = [
  ['acceptance', 'YOU ARE IN'],
  ['nudge', 'INVITE RUNNING OUT'],
  ['declined', 'INVITE DECLINED'],
  ['expired', 'INVITE UNOPENED'],
  ['reminder', 'UNPAID REMINDER'],
  ['address', 'THE ADDRESS'],
];

type Guest = { id: number; position: number | null; name: string; email: string };

type Summary = { configured: boolean; out: boolean; waiting: number };

/** The ADDRESS EMAIL block in /admin (lib/addressMail.ts). */
export default function AddressMailPanel() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/address-mail');
    const res = await r.json().catch(() => ({}));
    if (res.ok) setSummary(res.summary);
    const g = await (await fetch('/api/admin/send-mail')).json().catch(() => ({}));
    if (g.ok) setGuests(g.guests);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const [to, setTo] = useState('');
  const [testMsg, setTestMsg] = useState<{ text: string; bad: boolean } | null>(null);

  const [testKind, setTestKind] = useState('acceptance');
  const [kind, setKind] = useState('acceptance');
  const [guests, setGuests] = useState<Guest[]>([]);
  const [guest, setGuest] = useState('');
  const [oneMsg, setOneMsg] = useState<{ text: string; bad: boolean } | null>(null);

  async function sendOne() {
    const g = guests.find((x) => String(x.id) === guest);
    const label = KINDS.find(([k]) => k === kind)?.[1];
    if (!g || !window.confirm(`Send "${label}" to ${g.name} (${g.email})?`)) return;
    setBusy(true);
    setOneMsg(null);
    try {
      const r = await fetch('/api/admin/send-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id: g.id }),
      });
      const res = await r.json().catch(() => ({}));
      setOneMsg(
        res.ok
          ? { text: `SENT TO ${String(res.to).toUpperCase()}.`, bad: false }
          : { text: String(res.error ?? 'DID NOT GO. TRY AGAIN.').toUpperCase(), bad: true }
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setTestMsg(null);
    try {
      const r = await fetch('/api/admin/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: to, kind: testKind }),
      });
      const res = await r.json().catch(() => ({}));
      setTestMsg(
        res.ok
          ? { text: `SENT ${res.sent}. CHECK SPAM TOO.`, bad: false }
          : { text: String(res.error ?? 'DID NOT GO. TRY AGAIN.').toUpperCase(), bad: true }
      );
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!summary || !window.confirm(`Email the address to ${summary.waiting} guests?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch('/api/admin/address-mail', { method: 'POST' });
      const res = await r.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ text: String(res.error ?? 'DID NOT GO. TRY AGAIN.').toUpperCase(), bad: true });
      } else {
        setMsg({
          text:
            `SENT ${res.sent}.` +
            (res.failed ? ` ${res.failed} FAILED.` : '') +
            (res.waiting ? ` ${res.waiting} STILL WAITING: PRESS AGAIN. IF IT KEEPS FAILING, GMAIL'S DAILY LIMIT MAY BE REACHED.` : ''),
          bad: !!res.failed,
        });
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!summary) return null;
  return (
    <AdminSection title={'EMAILS'}>
      {!summary.configured ? (
        <div className="line dim">NOT SET UP. SEE RUNBOOK → EMAIL.</div>
      ) : (
        <>
          <div className="line">{`${summary.waiting} CONFIRMED GUEST${summary.waiting === 1 ? '' : 'S'} WITHOUT APPLE WALLET NOT EMAILED YET`}</div>
          <div className="line">
            <span className={`act${busy || !summary.out ? ' dim' : ''}`} onClick={() => !busy && summary.out && send()}>
              [SEND ADDRESS EMAILS]
            </span>
            <span className="dim">{summary.out ? '  one each. nobody gets it twice' : '  only once the address is out'}</span>
          </div>
          {busy && <div className="line dim">SENDING…</div>}
          {msg && <div className={`line ${msg.bad ? 'warn' : 'ok'}`}>{msg.text}</div>}
          <div className="line dim">── TEST (MADE-UP DETAILS, NO GUEST TOUCHED)</div>
          <div className="line field">
            <span className="field-label">EMAIL      </span>
            <select className="mail-box" value={testKind} onChange={(e) => setTestKind(e.target.value)}>
              {KINDS.map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
              <option value="all">ALL SIX</option>
            </select>
          </div>
          <div className="line field">
            <span className="field-label">TEST TO    </span>
            <input className="mail-box" type="email" value={to} placeholder="you@example.com" onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="line">
            <span className={`act${busy || !to.trim() ? ' dim' : ''}`} onClick={() => !busy && to.trim() && sendTest()}>
              [SEND TEST]
            </span>
          </div>
          {testMsg && <div className={`line ${testMsg.bad ? 'warn' : 'ok'}`}>{testMsg.text}</div>}
          <div className="line dim">── SEND TO ONE LIVE GUEST</div>
          <div className="line field">
            <span className="field-label">EMAIL      </span>
            <select className="mail-box" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>
          <div className="line field">
            <span className="field-label">GUEST      </span>
            <select className="mail-box" value={guest} onChange={(e) => setGuest(e.target.value)}>
              <option value="">{guests.length ? 'PICK ONE' : 'NO GUEST HAS AN EMAIL YET'}</option>
              {guests.map((g) => (
                <option key={g.id} value={g.id}>{`#${g.position ?? '-'} ${g.name} · ${g.email}`}</option>
              ))}
            </select>
          </div>
          <div className="line">
            <span className={`act${busy || !guest ? ' dim' : ''}`} onClick={() => !busy && guest && sendOne()}>
              [SEND TO GUEST]
            </span>
          </div>
          {oneMsg && <div className={`line ${oneMsg.bad ? 'warn' : 'ok'}`}>{oneMsg.text}</div>}
        </>
      )}
    </AdminSection>
  );
}
