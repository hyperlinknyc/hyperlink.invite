'use client';

import React, { useCallback, useEffect, useState } from 'react';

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
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const [to, setTo] = useState('');
  const [testMsg, setTestMsg] = useState<{ text: string; bad: boolean } | null>(null);

  async function sendTest() {
    setBusy(true);
    setTestMsg(null);
    try {
      const r = await fetch('/api/admin/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: to }),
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
    <div className="admin-block">
      <div className="line dim">── ADDRESS EMAIL ────────────────────</div>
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
          <div className="line field">
            <span className="field-label">TEST TO    </span>
            <input type="email" value={to} placeholder="you@example.com" onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="line">
            <span className={`act${busy || !to.trim() ? ' dim' : ''}`} onClick={() => !busy && to.trim() && sendTest()}>
              [SEND ME TEST EMAILS]
            </span>
            <span className="dim">{'  one of each, made-up details. no guest is touched'}</span>
          </div>
          {testMsg && <div className={`line ${testMsg.bad ? 'warn' : 'ok'}`}>{testMsg.text}</div>}
        </>
      )}
    </div>
  );
}
