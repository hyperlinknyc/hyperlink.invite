'use client';

import { useState } from 'react';

/**
 * Door staff who open a ticket with the phone's own camera before logging in:
 * the door password here, then on to the door with this ticket up. A guest
 * looking at their own code sees only a field they have no use for. The same
 * form shows for any token, real or not, so it tells nobody which is which.
 */
export default function Unlock({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/door/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (r.ok) {
        // replace: Back from the door then skips this form.
        window.location.replace(`/door?t=${encodeURIComponent(token)}`);
        return;
      }
      setError(r.status === 429 ? 'TOO MANY TRIES. WAIT 10 MINUTES.' : 'WRONG PASSWORD.');
    } catch {
      setError('NO SIGNAL. TRY AGAIN.');
    }
    setBusy(false);
  }

  return (
    <form className="door-unlock" onSubmit={submit}>
      <div className="line dim">DOOR STAFF</div>
      <input
        className="door-input"
        type="password"
        name="password"
        autoComplete="current-password"
        placeholder="DOOR PASSWORD"
        aria-label="Door password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <button className="door-btn" type="submit" disabled={busy}>
        {busy ? 'OPENING …' : 'OPEN AT THE DOOR'}
      </button>
      {error && (
        <div className="line warn" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}
