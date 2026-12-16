'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { dollars } from '@/lib/tierMath';

/**
 * The card form, mounted inside the terminal.
 *
 * Stripe will not let its hosted page be framed, so an embedded sale means
 * Stripe's own form drawn here with our colours — not our form posting
 * somewhere. That is also why the keys matter: this can only ever charge the
 * account whose secret key the server holds.
 *
 * The appearance is the terminal's variables rather than Stripe's defaults.
 * A guest who has spent two minutes in a monospace green CRT and then meets a
 * rounded blue web form reads the jump as having left the site, which is the
 * exact doubt a payment step cannot afford.
 */

let stripePromise: Promise<Stripe | null> | null = null;
function getStripe(): Promise<Stripe | null> {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key) return Promise.resolve(null);
  if (!stripePromise) stripePromise = loadStripe(key);
  return stripePromise;
}

/** The tier a paid ticket was bought at, for the confirmation. */
export type PaidTier = { name: string; price: number } | null;

type Props = {
  code: string;
  /** Prefills Stripe's own address field, so nobody types it twice. */
  email?: string | null;
  /** A sliding scale is on sale: the guest picks a tier before the card
   *  form opens, and is charged that tier's price. */
  tiered?: boolean;
  onPaid: (tier?: PaidTier) => void;
  onMessage: (text: string) => void;
};

const APPEARANCE = {
  theme: 'night' as const,
  variables: {
    colorPrimary: '#3ee63e',
    colorBackground: '#08090b',
    colorText: '#e6e6e3',
    colorTextSecondary: '#82827e',
    colorDanger: '#ffb340',
    fontFamily:
      "ui-monospace, 'SF Mono', Menlo, Monaco, 'Cascadia Mono', monospace",
    fontSizeBase: '15px',
    borderRadius: '0px',
    spacingUnit: '4px',
  },
  rules: {
    '.Input': {
      border: '1px solid #3a3a38',
      boxShadow: 'none',
    },
    '.Input:focus': {
      border: '1px solid #3ee63e',
      boxShadow: 'none',
    },
    '.Label': {
      textTransform: 'uppercase',
      letterSpacing: '0.08em',
      color: '#82827e',
    },
    '.Tab': { border: '1px solid #3a3a38', boxShadow: 'none' },
    '.Tab--selected': { border: '1px solid #3ee63e', boxShadow: 'none' },
  },
};

function Inner({
  code,
  email,
  onPaid,
  onMessage,
  payLabel = '[ PAY ]',
}: Omit<Props, 'onPaid' | 'tiered'> & { onPaid: () => void; payLabel?: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);

  async function pay() {
    if (!stripe || !elements || busy) return;
    setBusy(true);
    // No redirect: the terminal is the confirmation screen, and sending a
    // guest to a Stripe return URL would drop them out of the flow at the one
    // moment they have just committed money to staying in it.
    const { error } = await stripe.confirmPayment({
      elements,
      redirect: 'if_required',
    });
    if (error) {
      onMessage((error.message ?? 'THE CARD WAS REFUSED').toUpperCase());
      setBusy(false);
      return;
    }
    // Stripe says it went through; the server asks Stripe directly before it
    // writes anything down.
    const r = await fetch('/api/ticket/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
      .then((res) => res.json())
      .catch(() => null);
    if (r?.result === 'paid') {
      onPaid();
      return;
    }
    // Paid as far as Stripe is concerned but not yet settled here. The webhook
    // will land; say so rather than implying the money went nowhere.
    onMessage('PAYMENT TAKEN — CONFIRMING. ONE MOMENT.');
    setBusy(false);
  }

  return (
    <div>
      <PaymentElement
        options={{
          layout: 'tabs',
          // No Link sign-up: its optional email and phone fields opened
          // under the card form, and on a phone the keyboard hid them. The
          // guest is buying one ticket, not an account.
          wallets: { link: 'never' },
          // Belongs here, not on the Elements provider — that takes
          // clientSecret, appearance, fonts and locale, and silently ignores
          // anything else, which is why the address the guest typed two steps
          // ago was not coming through.
          ...(email ? { defaultValues: { billingDetails: { email } } } : {}),
        }}
      />
      <button
        type="button"
        onClick={pay}
        disabled={busy || !stripe}
        style={{
          marginTop: 16,
          width: '100%',
          padding: '12px 0',
          background: 'transparent',
          color: busy ? 'var(--dim)' : 'var(--green)',
          border: '1px solid currentColor',
          font: 'inherit',
          letterSpacing: '0.08em',
          cursor: busy ? 'default' : 'pointer',
        }}
      >
        {busy ? 'WORKING ...' : payLabel}
      </button>
    </div>
  );
}

/**
 * Why the desk could not open, in words that name the thing to go and fix.
 *
 * The first version of this printed one message for every failure and
 * rendered nothing, so a misconfiguration looked identical to a blank screen —
 * which is exactly what it looked like in testing. Each of these is a
 * different switch in a different place.
 */
const WHY: Record<string, string> = {
  free: 'NO TICKET PRICE SET — /ADMIN, TICKET $',
  notembedded: 'TICKETS ARE NOT IN EMBEDDED MODE',
  invalid: 'THIS SEAT IS NOT OPEN FOR A TICKET',
  ratelimited: 'TOO MANY ATTEMPTS — COOL DOWN',
  notier: 'THE PRICES CHANGED — RELOAD THIS PAGE',
};

async function post(path: string, body: unknown) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
    .then((res) => res.json())
    .catch(() => null);
}

export default function TicketForm(props: Props) {
  return props.tiered ? <TieredDesk {...props} /> : <SingleDesk {...props} />;
}

/** One price for everyone: the form opens straight away. */
function SingleDesk({ code, email, onPaid, onMessage }: Props) {
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;

    // Checked before the round trip. This value is inlined at build time, so
    // a key added to the project after a deployment was built is simply absent
    // from that bundle — a state worth naming, because nothing about it is
    // visible in the dashboard, where the variable looks perfectly present.
    if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
      const why = 'NO PUBLISHABLE KEY IN THIS BUILD — REDEPLOY';
      setFailed(why);
      onMessage(why);
      return;
    }

    (async () => {
      const r = await post('/api/ticket/intent', { code });
      if (r?.result === 'paid') return onPaid();
      if (r?.result === 'ok' && r.clientSecret) {
        setClientSecret(String(r.clientSecret));
        return;
      }
      const why = WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING';
      setFailed(why);
      onMessage(why);
    })();
  }, [code, onPaid, onMessage]);

  const options = useMemo(
    () => (clientSecret ? { clientSecret, appearance: APPEARANCE } : null),
    [clientSecret]
  );

  // Never nothing. A blank space under "CARD DETAILS BELOW" is the one state
  // this component must not have — a guest cannot tell it from a broken page,
  // and neither could we.
  if (failed) {
    return (
      <div style={{ color: 'var(--amber)', padding: '8px 0' }}>{`! ${failed}`}</div>
    );
  }
  if (!options) {
    return (
      <div style={{ color: 'var(--dim)', padding: '8px 0' }}>
        OPENING THE TICKET DESK ...
      </div>
    );
  }

  return (
    <Elements stripe={getStripe()} options={options}>
      <Inner code={code} email={email} onPaid={() => onPaid()} onMessage={onMessage} />
    </Elements>
  );
}

/** A tier as /api/ticket/tiers returns it. */
type Offer = {
  id: number;
  name: string;
  blurb: string;
  price: number;
  cap: number | null;
  /** Null when the tier has no limit. */
  left: number | null;
  mine: boolean;
};

/**
 * The sliding scale: every tier as a button, the limited ones with what is
 * left, the gone ones shut. Picking one holds a place in it (a limited tier
 * cannot be sold twice) and opens the card form for exactly that price; the
 * guest can step back and pick another until they pay.
 *
 * The price is never sent from here. The browser names a tier; the server
 * reads its price and charges that.
 */
function TieredDesk({ code, email, onPaid, onMessage }: Props) {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [holdMinutes, setHoldMinutes] = useState(20);
  const [failed, setFailed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [holding, setHolding] = useState<number | null>(null);
  const [chosen, setChosen] = useState<{
    tier: Offer;
    clientSecret: string;
    amount: number;
  } | null>(null);
  const asked = useRef(false);

  const fail = useCallback(
    (why: string) => {
      setFailed(why);
      onMessage(why);
    },
    [onMessage]
  );

  const load = useCallback(async () => {
    const r = await post('/api/ticket/tiers', { code });
    if (r?.result === 'paid') return onPaid();
    if (r?.result === 'ok' && Array.isArray(r.tiers)) {
      setOffers(r.tiers as Offer[]);
      if (Number(r.holdMinutes)) setHoldMinutes(Number(r.holdMinutes));
      return;
    }
    fail(WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING');
  }, [code, onPaid, fail]);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
      fail('NO PUBLISHABLE KEY IN THIS BUILD — REDEPLOY');
      return;
    }
    void load();
  }, [load, fail]);

  async function pick(t: Offer) {
    if (holding !== null || t.left === 0) return;
    setHolding(t.id);
    setNote(null);
    const r = await post('/api/ticket/intent', { code, tierId: t.id });
    setHolding(null);
    if (r?.result === 'paid') return onPaid();
    if (r?.result === 'ok' && r.clientSecret) {
      setChosen({ tier: t, clientSecret: String(r.clientSecret), amount: Number(r.amount ?? t.price) });
      return;
    }
    if (r?.result === 'soldout') {
      setNote(`${t.name} JUST SOLD OUT — PICK ANOTHER`);
      await load();
      return;
    }
    setNote(WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING');
  }

  const options = useMemo(
    () => (chosen ? { clientSecret: chosen.clientSecret, appearance: APPEARANCE } : null),
    [chosen]
  );

  if (failed) {
    return <div style={{ color: 'var(--amber)', padding: '8px 0' }}>{`! ${failed}`}</div>;
  }
  if (!offers) {
    return <div style={{ color: 'var(--dim)', padding: '8px 0' }}>OPENING THE TICKET DESK ...</div>;
  }
  if (offers.length === 0) {
    return <div style={{ color: 'var(--amber)', padding: '8px 0' }}>! NO TICKETS ON SALE</div>;
  }

  if (chosen && options) {
    const t = chosen.tier;
    return (
      <div className="tier-pay">
        <div className="tier picked" aria-live="polite">
          <span className="tier-top">
            <span className="tier-name">{t.name}</span>
            <span className="tier-price">{dollars(chosen.amount)}</span>
          </span>
          {t.cap !== null && (
            <span className="tier-foot">{`HELD FOR YOU FOR ${holdMinutes} MIN`}</span>
          )}
        </div>
        <button
          type="button"
          className="tier-change"
          onClick={(e) => {
            e.stopPropagation();
            setChosen(null);
            setNote(null);
            void load();
          }}
        >
          ‹ PICK A DIFFERENT TICKET
        </button>
        {/* Keyed on the amount too: changing tier changes the same intent's
            amount, and the form has to be built again to show it. */}
        <Elements key={`${chosen.clientSecret}:${chosen.amount}`} stripe={getStripe()} options={options}>
          <Inner
            code={code}
            email={email}
            payLabel={`[ PAY ${dollars(chosen.amount)} ]`}
            onPaid={() => onPaid({ name: t.name, price: chosen.amount })}
            onMessage={onMessage}
          />
        </Elements>
      </div>
    );
  }

  return (
    <div className="tiers" role="list">
      {note && <div className="tier-note">{`! ${note}`}</div>}
      {offers.map((t) => {
        const gone = t.left === 0;
        const busy = holding === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="listitem"
            className={`tier${gone ? ' gone' : ''}${t.mine ? ' mine' : ''}${busy ? ' busy' : ''}`}
            disabled={gone || holding !== null}
            onClick={(e) => {
              e.stopPropagation();
              void pick(t);
            }}
          >
            <span className="tier-top">
              <span className="tier-name">{t.name}</span>
              <span className="tier-price">{dollars(t.price)}</span>
            </span>
            {t.blurb && <span className="tier-blurb">{t.blurb}</span>}
            <span className="tier-foot">
              <span className={gone ? 'warn' : 'dim'}>
                {gone ? 'SOLD OUT' : t.left !== null ? `${t.left} LEFT` : ''}
              </span>
              {!gone && (
                <span className="tier-go">{busy ? 'HOLDING ...' : t.mine ? 'YOURS — CONTINUE ›' : 'CHOOSE ›'}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
