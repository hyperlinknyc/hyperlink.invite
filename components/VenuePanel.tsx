'use client';

import AdminSection from '@/components/AdminSection';
import React, { useCallback, useEffect, useState } from 'react';
import { dollars } from '@/lib/tierMath';

/** The venue's account as /api/admin/connect reports it (lib/connect.ts). */
type VenueStatus = {
  mode: 'test' | 'live';
  account: string;
  name: string;
  ready: boolean;
  cardPayments: string | null;
  payouts: string | null;
  due: string[];
};

/** What SETTLE VENUE would hand back (lib/settle.ts). */
type Settle = {
  tickets: number;
  net: number;
  ticketFees: number;
  target: number;
  owed: number;
  settled: number;
  due: number;
  account: string;
};

const field: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  borderBottom: '1px solid var(--faint)',
  outline: 'none',
  color: 'var(--text)',
  font: 'inherit',
  textShadow: 'inherit',
  minWidth: 0,
  padding: '1px 2px',
};

/**
 * The venue's Stripe account: connect it, send it onboarding, see whether
 * Stripe has cleared it for card payments, register the Apple Pay domain on
 * it, and settle the venue's first cut after the night.
 *
 * Asks Stripe only when opened and when a button is pressed — never on the
 * admin page's 15-second refresh.
 */
export default function VenuePanel({
  post,
  say,
  refresh,
}: {
  post: (path: string, body: unknown) => Promise<Record<string, unknown> | null>;
  say: (text: string) => void;
  refresh: () => Promise<void> | void;
}) {
  const [venue, setVenue] = useState<VenueStatus | null>(null);
  const [keys, setKeys] = useState(true);
  const [error, setError] = useState('');
  const [settle, setSettle] = useState<Settle | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [domain, setDomain] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [c, s] = await Promise.all([
      fetch('/api/admin/connect').then((r) => r.json()).catch(() => null),
      fetch('/api/admin/settle').then((r) => r.json()).catch(() => null),
    ]);
    if (c?.ok) {
      setVenue(c.venue);
      setKeys(!!c.keys);
      setError(c.error ?? '');
    } else {
      setError('COULD NOT REACH /api/admin/connect');
    }
    if (s?.ok) setSettle(s.settle);
  }, []);

  useEffect(() => {
    void load();
    if (typeof window !== 'undefined') setDomain(window.location.hostname);
  }, [load]);

  async function run(what: string, body: Record<string, unknown>, path = '/api/admin/connect') {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await post(path, body);
      if (!r?.ok) {
        say(`${what} FAILED: ${String(r?.error ?? 'no answer').toUpperCase()}`);
        return null;
      }
      return r;
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    setLink(url);
    try {
      await navigator.clipboard.writeText(url);
      say('ONBOARDING LINK COPIED. SEND IT TO THE VENUE.');
    } catch {
      say('ONBOARDING LINK BELOW. COPY IT BY HAND.');
    }
  }

  async function connect() {
    const r = await run('CONNECT VENUE', { action: 'create', name, email });
    if (!r) return;
    setName('');
    setEmail('');
    await copy(String(r.link));
    await load();
    await refresh();
  }

  async function newLink() {
    const r = await run('ONBOARDING LINK', { action: 'link' });
    if (r) await copy(String(r.link));
  }

  async function register() {
    const r = await run('REGISTER DOMAIN', { action: 'domain', domain });
    if (r) say(`${String(r.domain).toUpperCase()} REGISTERED. APPLE PAY: ${String(r.applePay ?? 'pending').toUpperCase()}.`);
  }

  async function doSettle() {
    if (!settle || settle.due <= 0) return;
    if (
      !window.confirm(
        `HAND ${dollars(settle.due)} BACK TO THE VENUE? THIS REFUNDS YOUR APPLICATION FEES AND CANNOT BE UNDONE.`
      )
    )
      return;
    const r = await run('SETTLE VENUE', {}, '/api/admin/settle');
    if (r) {
      const s = r.settle as Settle & { refunded: number; short: number };
      say(
        s.short > 0
          ? `HANDED BACK ${dollars(s.refunded)}. ${dollars(s.short)} SHORT — NOT ENOUGH FEES LEFT TO REFUND.`
          : `HANDED BACK ${dollars(s.refunded)} TO THE VENUE.`
      );
    }
    await load();
  }

  async function disconnect() {
    if (
      !window.confirm(
        'DISCONNECT THE VENUE? TICKETS GO BACK TO CHARGING YOUR OWN ACCOUNT. THEIR STRIPE ACCOUNT IS NOT DELETED.'
      )
    )
      return;
    const r = await run('DISCONNECT', { action: 'disconnect' });
    if (!r) return;
    setLink('');
    say('VENUE DISCONNECTED.');
    await load();
    await refresh();
  }

  const act = (label: string, onClick: () => void, off = false) => (
    <span
      className="act"
      style={off || busy ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
      onClick={onClick}
    >
      {label}
    </span>
  );

  return (
    <AdminSection title={'VENUE (STRIPE CONNECT)'}>
      {!venue ? (
        <div className="line dim">  ASKING STRIPE ...</div>
      ) : (
        <>
          <div className="line">
            {'  '}MODE <span className={venue.mode === 'live' ? undefined : 'dim'}>{venue.mode.toUpperCase()}</span>
            <span className="dim">{venue.mode === 'test' ? ' // TEST KEY: SELLS THE DEMO WORLD ONLY' : ''}</span>
          </div>
          {!keys && <div className="line dim">  NO STRIPE KEYS SET. ADD STRIPE_SECRET_KEY FIRST.</div>}
          {error && <div className="line" style={{ color: 'var(--amber)' }}>{`  ! ${error.toUpperCase()}`}</div>}

          {!venue.account ? (
            <>
              <div className="line dim">  NO VENUE CONNECTED. TICKETS CHARGE YOUR OWN ACCOUNT.</div>
              <div className="line dim">  CONNECT ONE AND THE VENUE BECOMES THE SELLER: THE MONEY</div>
              <div className="line dim">  LANDS IN ITS STRIPE ACCOUNT, YOUR SPLIT COMES BACK AS A FEE.</div>
              <div className="line field">
                <span style={{ whiteSpace: 'pre' }}>{'  '}</span>
                <input
                  style={{ ...field, flex: '1 1 10em' }}
                  value={name}
                  placeholder="VENUE NAME"
                  aria-label="venue name"
                  onChange={(e) => setName(e.target.value)}
                />{' '}
                <input
                  style={{ ...field, flex: '1 1 12em' }}
                  value={email}
                  placeholder="VENUE EMAIL"
                  type="email"
                  aria-label="venue contact email"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="line">
                {'  '}
                {act('[+ CONNECT VENUE]', connect, !keys || !name.trim() || !email.trim())}
              </div>
            </>
          ) : (
            <>
              <div className="line">
                {'  '}
                {venue.name ? `${venue.name.toUpperCase()} // ` : ''}
                <span className="dim">{venue.account}</span>
              </div>
              <div className="line">
                {'  '}CARD PAYMENTS {String(venue.cardPayments ?? '—').toUpperCase()}
                <span className="dim">{' · '}PAYOUTS {String(venue.payouts ?? '—').toUpperCase()}</span>
              </div>
              <div className="line" style={venue.ready ? undefined : { color: 'var(--amber)' }}>
                {'  '}
                {venue.ready
                  ? 'READY: TICKETS CHARGE THE VENUE\u2019S ACCOUNT.'
                  : 'NOT READY: THE TICKET STEP FALLS BACK TO TICKET URL (OR OFF).'}
              </div>
              {venue.due.length > 0 && (
                <>
                  <div className="line dim">  STRIPE IS WAITING ON THE VENUE FOR:</div>
                  {venue.due.map((d) => (
                    <div className="line dim" key={d}>{`    - ${d.toUpperCase()}`}</div>
                  ))}
                </>
              )}
              <div className="line">
                {'  '}
                {act('[COPY ONBOARDING LINK]', newLink, !keys)} {act('[CHECK STATUS]', load)}
              </div>
              {link && (
                <div className="line dim" style={{ wordBreak: 'break-all' }}>
                  {'  '}
                  {link}
                </div>
              )}
              <div className="line field">
                <span style={{ whiteSpace: 'pre' }}>{'  APPLE PAY DOMAIN '}</span>
                <input
                  style={{ ...field, flex: '1 1 10em' }}
                  value={domain}
                  aria-label="domain to register for Apple Pay on the venue account"
                  onChange={(e) => setDomain(e.target.value)}
                />{' '}
                {act('[REGISTER]', register, !keys || !domain.trim())}
              </div>

              <div className="line">&nbsp;</div>
              <div className="line dim">  SETTLE VENUE // AFTER THE NIGHT</div>
              {settle && settle.tickets > 0 ? (
                <>
                  <div className="line dim">
                    {'  '}
                    {settle.tickets} TICKETS · NET {dollars(settle.net)} · YOUR FEES {dollars(settle.ticketFees)}
                  </div>
                  <div className="line dim">
                    {'  '}THE DEAL SAYS YOURS IS {dollars(settle.target)} · OWED BACK {dollars(settle.owed)}
                    {settle.settled > 0 ? ` · ALREADY SETTLED ${dollars(settle.settled)}` : ''}
                  </div>
                  <div className="line">
                    {'  '}
                    {settle.due > 0
                      ? act(`[SETTLE VENUE ${dollars(settle.due)}]`, doSettle, !keys)
                      : <span className="dim">NOTHING DUE.</span>}
                  </div>
                </>
              ) : (
                <div className="line dim">  NO TICKETS SOLD THROUGH THE VENUE YET.</div>
              )}

              <div className="line">&nbsp;</div>
              <div className="line">
                {'  '}
                {act('[DISCONNECT VENUE]', disconnect)}
              </div>
            </>
          )}
        </>
      )}
    </AdminSection>
  );
}
