'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { carouselStart, dollars, orderSummary, perkLine, type TierStatus } from '@/lib/tierMath';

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

/**
 * The desk's first request, started early.
 *
 * Opening the desk was a relay: the ticket card typed out, then the form
 * mounted and asked our server for a payment, and only once that came back
 * could Stripe build its fields. (Stripe's own script is not a leg of it:
 * @stripe/stripe-js starts downloading it as soon as this file is imported.)
 * The page calls this as the ticket card starts typing, so the request runs
 * while the guest reads, and the desk takes the answer when it mounts instead
 * of asking a second time.
 */
const early = new Map<string, ReturnType<typeof post>>();
const earlyKey = (path: string, code: string) => `${path}|${code}`;

export function warmTicketDesk(code: string, tiered: boolean): void {
  if (!code || !process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) return;
  const path = tiered ? '/api/ticket/tiers' : '/api/ticket/intent';
  const key = earlyKey(path, code);
  if (!early.has(key)) early.set(key, post(path, { code }));
}

/** The early answer to this request, used once; otherwise a fresh request. */
function firstAsk(path: string, code: string): ReturnType<typeof post> {
  const key = earlyKey(path, code);
  const pending = early.get(key);
  early.delete(key);
  return pending ?? post(path, { code });
}

/** The tier a paid ticket was bought at, for the confirmation. */
export type PaidTier = { name: string; price: number } | null;

/** What the guest came away with, for the confirmation card. */
export type Paid = {
  tier?: PaidTier;
  /** The disposable camera, in cents, when one was bought with the ticket. */
  camera?: number | null;
};

type Props = {
  code: string;
  /** Prefills Stripe's own address field, so nobody types it twice. */
  email?: string | null;
  /** A sliding scale is on sale: the guest picks a tier before the card
   *  form opens, and is charged that tier's price. */
  tiered?: boolean;
  onPaid: (paid?: Paid) => void;
  onMessage: (text: string) => void;
};

/**
 * The disposable camera, as the card form offers it: its price, whether the
 * charge includes it, and the way to change that. `toggle` asks the server to
 * change the intent's amount and resolves true once it has.
 */
type Addon = {
  price: number;
  on: boolean;
  toggle: (on: boolean) => Promise<boolean>;
};

/**
 * The add-on, above the card fields: one line to tick, its price, and what it
 * is. Unticked until the guest ticks it — a pre-ticked extra on a payment
 * screen reads as a trick, and this flow cannot afford to look like one.
 *
 * Decided before the card is typed, but it can be changed after: the amount
 * moves on the same intent and the form is told (fetchUpdates), so nothing
 * typed is lost.
 */
function CameraAddon({
  addon,
  working,
  disabled,
  onFlip,
}: {
  addon: Addon;
  working: boolean;
  disabled: boolean;
  onFlip: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={addon.on}
      aria-busy={working}
      disabled={disabled}
      className={'addon' + (addon.on ? ' on' : '') + (working ? ' working' : '')}
      onClick={(e) => {
        e.stopPropagation();
        onFlip();
      }}
    >
      <span className="addon-top">
        <span>
          <span className="addon-box" aria-hidden>
            {working ? '[·]' : addon.on ? '[■]' : '[ ]'}
          </span>
          {addon.on ? ' DISPOSABLE CAMERA ADDED' : ' ADD A DISPOSABLE CAMERA'}
        </span>
        <span className="addon-price">{`+${dollars(addon.price)}`}</span>
      </span>
      {/* House cameras go round for everyone, free. Said first, so nobody
          buys this thinking it is the only way to take a photo. */}
      <span className="addon-blurb">HOUSE CAMERAS ARE FREE ALL NIGHT.</span>
      <span className="addon-blurb">THIS ONE GOES HOME WITH YOU.</span>
    </button>
  );
}

/**
 * The order, between the card fields and PAY: each thing being bought, its
 * price, and the total the button will charge, the way a shop shows the
 * basket once more before "place order". Read-only — it is a receipt, not
 * another thing to tap — and dimmed while the camera is changing the total,
 * so nobody reads a figure that is about to move.
 *
 * Where the receipt goes is said under it: the address is the one thing on
 * this screen still worth fixing a typo in, and this is the last free moment.
 */
function OrderSummary({
  order,
  email,
  working,
}: {
  order: ReturnType<typeof orderSummary>;
  email?: string | null;
  working: boolean;
}) {
  return (
    <div className={'order' + (working ? ' working' : '')} role="group" aria-label="Your order">
      <div className="order-head" aria-hidden>
        YOUR ORDER
      </div>
      {order.lines.map((l) => (
        <div key={l.label} className="order-row">
          <span className="order-label">
            {l.label}
            {l.note ? <span className="order-note">{l.note}</span> : null}
          </span>
          <span className={'order-amount' + (l.amount === 0 ? ' included' : '')}>
            {l.amount === 0 ? 'INCLUDED' : dollars(l.amount)}
          </span>
        </div>
      ))}
      <div className={'order-row order-total' + (order.lines.length ? '' : ' alone')} aria-live="polite">
        <span className="order-label">TOTAL</span>
        <span className="order-amount">{dollars(order.total)}</span>
      </div>
      {email ? <div className="order-to">{`RECEIPT TO ${email.toUpperCase()}`}</div> : null}
    </div>
  );
}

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
  addon,
  order,
}: Omit<Props, 'onPaid' | 'tiered'> & {
  onPaid: () => void;
  payLabel?: string;
  addon?: Addon | null;
  /** What is being bought, for the summary above PAY. */
  order?: ReturnType<typeof orderSummary> | null;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  /** The amount is being changed: paying now could charge the old one. */
  const [working, setWorking] = useState(false);

  async function flip() {
    if (!addon || busy || working) return;
    setWorking(true);
    const ok = await addon.toggle(!addon.on);
    // The intent's amount has moved; the form asks Stripe for it, so Apple
    // Pay's sheet shows the new total and nothing typed is cleared.
    if (ok && elements) await elements.fetchUpdates().catch(() => null);
    setWorking(false);
  }

  async function pay() {
    if (!stripe || !elements || busy || working) return;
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
      {addon && addon.price > 0 ? (
        <CameraAddon addon={addon} working={working} disabled={busy} onFlip={flip} />
      ) : null}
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
      {order && order.total > 0 ? (
        <OrderSummary order={order} email={email} working={working} />
      ) : null}
      <button
        type="button"
        onClick={pay}
        disabled={busy || working || !stripe}
        style={{
          marginTop: 16,
          width: '100%',
          padding: '12px 0',
          background: 'transparent',
          color: busy || working ? 'var(--dim)' : 'var(--green)',
          border: '1px solid currentColor',
          font: 'inherit',
          letterSpacing: '0.08em',
          cursor: busy ? 'default' : 'pointer',
        }}
      >
        {busy ? 'WORKING ...' : working ? 'UPDATING THE TOTAL ...' : payLabel}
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
  /** The total on the intent, camera included, for the PAY button. */
  const [amount, setAmount] = useState(0);
  /** What the ticket itself costs, for the order summary. */
  const [ticketAmount, setTicketAmount] = useState(0);
  const [cameraPrice, setCameraPrice] = useState(0);
  const [camera, setCamera] = useState(false);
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
      const r = await firstAsk('/api/ticket/intent', code);
      if (r?.result === 'paid') return onPaid();
      if (r?.result === 'ok' && r.clientSecret) {
        setAmount(Number(r.amount ?? 0));
        setTicketAmount(Number(r.ticketAmount ?? 0));
        setCameraPrice(Number(r.cameraPrice ?? 0));
        setCamera(!!r.camera);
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

  /** Tick or untick the camera: the same intent, a new amount. */
  const toggle = useCallback(
    async (on: boolean) => {
      const r = await post('/api/ticket/intent', { code, camera: on });
      if (r?.result === 'paid') {
        onPaid();
        return false;
      }
      if (r?.result === 'ok' && r.clientSecret) {
        setAmount(Number(r.amount ?? 0));
        setTicketAmount(Number(r.ticketAmount ?? 0));
        setCamera(!!r.camera);
        setCameraPrice(Number(r.cameraPrice ?? 0));
        // Normally the same intent with a new amount. If Stripe would not
        // change it, the server opened a new one: the form is keyed on the
        // secret, so it rebuilds on that rather than paying a cancelled one.
        setClientSecret(String(r.clientSecret));
        return true;
      }
      onMessage(WHY[r?.result] ?? 'COULD NOT CHANGE THE TOTAL — TRY AGAIN');
      return false;
    },
    [code, onPaid, onMessage]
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
    <Elements key={clientSecret} stripe={getStripe()} options={options}>
      <Inner
        code={code}
        email={email}
        payLabel={amount > 0 ? `[ PAY ${dollars(amount)} ]` : undefined}
        addon={cameraPrice > 0 ? { price: cameraPrice, on: camera, toggle } : null}
        order={orderSummary({
          ticket: ticketAmount,
          camera: camera ? cameraPrice : 0,
          total: amount,
        })}
        onPaid={() => onPaid({ camera: camera ? cameraPrice : null })}
        onMessage={onMessage}
      />
    </Elements>
  );
}

/** A tier as /api/ticket/tiers returns it — a status, never a count. */
type Offer = {
  id: number;
  name: string;
  blurb: string;
  price: number;
  status: TierStatus;
  /** On a sponsoring tier: places it has opened so far, when above 0. */
  opened?: number;
  /** Extra invitations it comes with once paid, when above 0. */
  bonusInvites?: number;
  mine: boolean;
};

/** "+1 INVITE" for a tier that comes with one. */
const perk = (n?: number) => (n && n > 0 ? `+${n} INVITE${n === 1 ? '' : 'S'}` : null);

/** Cannot be taken right now: gone for good, or waiting on the next wave. */
const shut = (t: Offer) => t.status === 'soldout' || t.status === 'soon';

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What a screen reader hears after the name and price. */
const says = (t: { status: TierStatus; bonusInvites?: number }) =>
  (t.status === 'soldout' ? ', sold out' : t.status === 'soon' ? ', more soon' : t.status === 'limited' ? ', limited' : '') +
  (t.bonusInvites ? `, comes with ${t.bonusInvites === 1 ? 'one more invite' : `${t.bonusInvites} more invites`}` : '');

/**
 * The sliding scale as a character select: one tier at a time, big, with its
 * neighbours peeking in at the edges so it is plain there is more either
 * side. Swipe, the ‹ › arrows, the arrow keys or the price roster underneath
 * all browse; only SELECT (or tapping the tier in the middle) picks. Browsing
 * can never buy anything, which is what made the old card swipe a trap and
 * this one safe.
 *
 * The roster is the whole scale at a glance — every price, the sold-out ones
 * struck through — so the cheap tickets are never hidden behind swipes for
 * the people who need them.
 *
 * Picking holds a place in the tier (a limited tier cannot be sold twice) and
 * opens the card form for exactly that price; the guest can step back and pick
 * another until they pay. The price is never sent from here: the browser names
 * a tier, the server reads its price and charges that.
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
    /** The total on the intent, camera included. */
    amount: number;
    /** What the tier itself costs. */
    ticketAmount: number;
    cameraPrice: number;
    /** Extra invitations this ticket comes with, as the server promised. */
    bonusInvites: number;
  } | null>(null);
  /** The camera is ticked. Kept across a change of tier, so going back to
   *  pick a different ticket does not quietly drop it. */
  const [camera, setCamera] = useState(false);
  /** The tier centred in the carousel. */
  const [at, setAt] = useState(0);
  /** Gone once they have moved it — by then they know it moves. */
  const [browsed, setBrowsed] = useState(false);
  const asked = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  /** Where the carousel should land the next time it is on screen. */
  const landRef = useRef<number | null>(null);
  /** Where an arrow press is heading, so two quick presses go two tiers
   *  rather than both aiming at the tier still centred mid-glide. */
  const headingRef = useRef<number | null>(null);
  const rafRef = useRef(0);

  const fail = useCallback(
    (why: string) => {
      setFailed(why);
      onMessage(why);
    },
    [onMessage]
  );

  const load = useCallback(
    async (land: 'start' | 'stay', first = false) => {
      // Only the first load may use the early answer; a reload is for news.
      const r = await (first ? firstAsk('/api/ticket/tiers', code) : post('/api/ticket/tiers', { code }));
      if (r?.result === 'paid') return onPaid();
      if (r?.result === 'ok' && Array.isArray(r.tiers)) {
        const list = r.tiers as Offer[];
        if (land === 'start') landRef.current = carouselStart(list);
        setOffers(list);
        if (Number(r.holdMinutes)) setHoldMinutes(Number(r.holdMinutes));
        return;
      }
      fail(WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING');
    },
    [code, onPaid, fail]
  );

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
      fail('NO PUBLISHABLE KEY IN THIS BUILD — REDEPLOY');
      return;
    }
    void load('start', true);
  }, [load, fail]);

  const slides = () =>
    Array.from(trackRef.current?.querySelectorAll<HTMLElement>('.tsel-slide') ?? []);

  /** The slide nearest the middle of the track. */
  const centred = useCallback(() => {
    const el = trackRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const mid = r.left + r.width / 2;
    let best = 0;
    let gap = Infinity;
    slides().forEach((s, k) => {
      const b = s.getBoundingClientRect();
      const d = Math.abs(b.left + b.width / 2 - mid);
      if (d < gap) {
        gap = d;
        best = k;
      }
    });
    return best;
  }, []);

  function go(k: number, smooth = true) {
    // Mid lock-in the choice is made; nothing moves under it.
    if (holding !== null) return;
    const el = trackRef.current;
    const list = slides();
    if (!el || !list.length) return;
    const to = Math.max(0, Math.min(list.length - 1, k));
    const s = list[to];
    headingRef.current = to;
    el.scrollTo({
      left: s.offsetLeft - (el.clientWidth - s.offsetWidth) / 2,
      behavior: smooth && !reducedMotion() ? 'smooth' : 'auto',
    });
    // Already there: no scroll event will come to say so.
    if (centred() === to) {
      setAt(to);
      headingRef.current = null;
    }
  }

  const step = (d: number) => {
    setBrowsed(true);
    go((headingRef.current ?? at) + d);
  };

  function onScroll() {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      const k = centred();
      setAt(k);
      if (headingRef.current === k) headingRef.current = null;
    });
  }

  // Land where it should — the opening tier, or back on the one they had
  // picked — before the first paint, so it never visibly jumps there.
  useLayoutEffect(() => {
    if (chosen || landRef.current === null || !trackRef.current) return;
    const k = landRef.current;
    landRef.current = null;
    go(k, false);
    setAt(k);
    headingRef.current = null;
    // On a desk with a keyboard the arrow keys work straight away. Not on a
    // phone: focus there is only ever a hidden keyboard waiting to pop up.
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      trackRef.current.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offers, chosen]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  async function pick(t: Offer) {
    if (holding !== null || shut(t)) return;
    setHolding(t.id);
    setNote(null);
    // The lock-in gets its moment even on a fast connection: the flash is
    // the confirmation that this one, and not its neighbour, was taken.
    const [r] = await Promise.all([
      post('/api/ticket/intent', { code, tierId: t.id, camera }),
      reducedMotion() ? null : sleep(420),
    ]);
    setHolding(null);
    if (r?.result === 'paid') return onPaid();
    if (r?.result === 'ok' && r.clientSecret) {
      setCamera(!!r.camera);
      setChosen({
        tier: t,
        clientSecret: String(r.clientSecret),
        amount: Number(r.amount ?? t.price),
        ticketAmount: Number(r.ticketAmount ?? t.price),
        cameraPrice: Number(r.cameraPrice ?? 0),
        bonusInvites: Number(r.bonusInvites ?? 0),
      });
      return;
    }
    if (r?.result === 'soldout') {
      setNote(`${t.name} JUST RAN OUT — PICK ANOTHER`);
      await load('stay');
      return;
    }
    setNote(WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING');
  }

  // On the secret alone: the camera changes the amount on the same intent,
  // and rebuilding the options for that would rebuild the card form with it.
  const chosenSecret = chosen?.clientSecret ?? null;
  const options = useMemo(
    () => (chosenSecret ? { clientSecret: chosenSecret, appearance: APPEARANCE } : null),
    [chosenSecret]
  );

  /** Tick or untick the camera on the tier already chosen. */
  const toggleCamera = useCallback(
    async (on: boolean) => {
      if (!chosen) return false;
      const r = await post('/api/ticket/intent', { code, tierId: chosen.tier.id, camera: on });
      if (r?.result === 'paid') {
        onPaid();
        return false;
      }
      if (r?.result === 'ok' && r.clientSecret) {
        setCamera(!!r.camera);
        // A new secret (Stripe would not change the old intent) rebuilds the
        // form through its key; the same one leaves it as it is.
        setChosen({
          ...chosen,
          clientSecret: String(r.clientSecret),
          amount: Number(r.amount ?? chosen.amount),
          ticketAmount: Number(r.ticketAmount ?? chosen.ticketAmount),
          cameraPrice: Number(r.cameraPrice ?? 0),
          bonusInvites: Number(r.bonusInvites ?? chosen.bonusInvites),
        });
        return true;
      }
      if (r?.result === 'soldout') {
        onMessage(`${chosen.tier.name} JUST RAN OUT — PICK ANOTHER`);
        return false;
      }
      onMessage(WHY[r?.result] ?? 'COULD NOT CHANGE THE TOTAL — TRY AGAIN');
      return false;
    },
    [code, chosen, onPaid, onMessage]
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
            <span className="tier-price">{dollars(chosen.ticketAmount)}</span>
          </span>
          {t.status === 'limited' && (
            <span className="tier-foot">{`HELD FOR YOU FOR ${holdMinutes} MIN`}</span>
          )}
          {chosen.bonusInvites > 0 && (
            <span className="tier-foot tier-perk">{`${perk(chosen.bonusInvites)} ONCE PAID`}</span>
          )}
        </div>
        <button
          type="button"
          className="tier-change"
          onClick={(e) => {
            e.stopPropagation();
            // Straight back onto the tier they had, before the list reloads.
            const back = offers.findIndex((o) => o.id === t.id);
            if (back >= 0) landRef.current = back;
            setChosen(null);
            setNote(null);
            void load('start');
          }}
        >
          ‹ PICK A DIFFERENT TICKET
        </button>
        {/* Keyed on the tier too: changing tier changes the same intent's
            amount, and the form is built again for it. Not on the amount:
            ticking the camera changes it as well, and that must not clear a
            card the guest is halfway through typing — Inner tells the form
            about the new amount instead. */}
        <Elements key={`${chosen.clientSecret}:${t.id}`} stripe={getStripe()} options={options}>
          <Inner
            code={code}
            email={email}
            payLabel={`[ PAY ${dollars(chosen.amount)} ]`}
            addon={
              chosen.cameraPrice > 0
                ? { price: chosen.cameraPrice, on: camera, toggle: toggleCamera }
                : null
            }
            order={orderSummary({
              tier: t.name,
              ticket: chosen.ticketAmount,
              camera: camera ? chosen.cameraPrice : 0,
              invites: chosen.bonusInvites,
              total: chosen.amount,
            })}
            onPaid={() =>
              onPaid({
                tier: { name: t.name, price: chosen.ticketAmount },
                camera: camera ? chosen.cameraPrice : null,
              })
            }
            onMessage={onMessage}
          />
        </Elements>
      </div>
    );
  }

  const cur = offers[Math.min(at, offers.length - 1)];
  const curShut = shut(cur);
  const perks = perkLine(offers);
  const locking = holding !== null;
  const spots = (n: number) => `${n} SPOT${n === 1 ? '' : 'S'} OPENED SO FAR`;

  return (
    <div className="tsel">
      {note && <div className="tier-note">{`! ${note}`}</div>}
      <div className="tsel-head">
        <span>PICK YOUR TICKET</span>
        <span className="dim">{`${at + 1} / ${offers.length}`}</span>
      </div>

      <div className="tsel-stage">
        <div
          ref={trackRef}
          className="tsel-track"
          role="listbox"
          aria-label="Tickets"
          aria-activedescendant={`tsel-${cur.id}`}
          tabIndex={0}
          onScroll={onScroll}
          // A hand on the track takes over from any arrow glide in flight.
          onPointerDown={() => {
            headingRef.current = null;
            setBrowsed(true);
          }}
          onWheel={() => {
            headingRef.current = null;
            setBrowsed(true);
          }}
          // Every tap on the strip lands here. The tier in the middle is the
          // one on offer: tapping it takes it. A tap anywhere either side of
          // it — a peeking neighbour, or the arrow drawn over it — steps that
          // way, so nothing is ever bought from the edge.
          onClick={(e) => {
            e.stopPropagation();
            const hit = (e.target as HTMLElement).closest<HTMLElement>('.tsel-slide');
            const list = slides();
            const k = hit ? list.indexOf(hit) : -1;
            if (k === at) {
              void pick(offers[k]);
              return;
            }
            const mid = list[at]?.getBoundingClientRect();
            if (!mid) return;
            if (e.clientX < mid.left) step(-1);
            else if (e.clientX > mid.right) step(1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') step(1);
            else if (e.key === 'ArrowLeft') step(-1);
            else if (e.key === 'Home') step(-offers.length);
            else if (e.key === 'End') step(offers.length);
            else if (e.key === 'Enter' || e.key === ' ') void pick(cur);
            else return;
            e.preventDefault();
          }}
        >
          {offers.map((t, k) => {
            const gone = t.status === 'soldout';
            const soon = t.status === 'soon';
            const on = k === at;
            return (
              <div
                key={t.id}
                id={`tsel-${t.id}`}
                role="option"
                aria-selected={on}
                aria-disabled={gone || soon}
                className={
                  'tsel-slide' +
                  (on ? ' on' : '') +
                  (gone ? ' gone' : '') +
                  (soon ? ' soon' : '') +
                  (t.mine ? ' mine' : '') +
                  (holding === t.id ? ' locked' : '')
                }
              >
                {gone && <span className="tsel-stamp">SOLD OUT</span>}
                {soon && <span className="tsel-stamp soon">MORE SOON</span>}
                <span className="tsel-price">{dollars(t.price)}</span>
                <span className="tsel-name">{t.name}</span>
                {t.blurb && <span className="tsel-blurb">{t.blurb}</span>}
                {/* A word, never a number: see TierOffer in lib/tiers.ts. */}
                <span className="tsel-foot">
                  {holding === t.id ? (
                    <span className="tsel-locked">✓ SELECTED</span>
                  ) : (
                    <>
                      {perk(t.bonusInvites) ? <span className="tsel-perk">{perk(t.bonusInvites)}</span> : null}
                      {t.opened ? <span className="tsel-opened">{`<3 ${spots(t.opened)}`}</span> : null}
                      {t.status === 'limited' && <span className="dim">LIMITED</span>}
                      {soon && <span className="dim">MORE SOON</span>}
                      {gone && <span className="warn">SOLD OUT</span>}
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {/* Drawn over the peeks but see-through to touch (see .tsel-arrow):
            a tap falls to the strip, which steps, and a swipe that starts on
            an arrow still swipes. Keyboard users press them as buttons. */}
        <button
          type="button"
          className="tsel-arrow prev"
          aria-label="Previous ticket"
          disabled={at === 0}
          onClick={(e) => {
            e.stopPropagation();
            step(-1);
          }}
        >
          ‹
        </button>
        <button
          type="button"
          className="tsel-arrow next"
          aria-label="Next ticket"
          disabled={at === offers.length - 1}
          onClick={(e) => {
            e.stopPropagation();
            step(1);
          }}
        >
          ›
        </button>
      </div>

      <div className="tsel-roster" role="group" aria-label="All prices">
        {offers.map((t, k) => (
          <button
            key={t.id}
            type="button"
            className={
              'tsel-chip' +
              (k === at ? ' on' : '') +
              (t.status === 'soldout' ? ' gone' : '') +
              (t.status === 'soon' ? ' soon' : '')
            }
            aria-label={`${t.name}, ${dollars(t.price)}${says(t)}`}
            aria-pressed={k === at}
            onClick={(e) => {
              e.stopPropagation();
              setBrowsed(true);
              go(k);
            }}
          >
            {dollars(t.price)}
            {/* The perk, where a guest who never swipes still sees it. */}
            {t.bonusInvites ? (
              <span className="tsel-chip-perk" aria-hidden>{`+${t.bonusInvites}`}</span>
            ) : null}
          </button>
        ))}
      </div>
      {perks && <div className="tsel-perks">{perks}</div>}

      <button
        type="button"
        className="tsel-go"
        disabled={curShut || locking}
        onClick={(e) => {
          e.stopPropagation();
          void pick(cur);
        }}
      >
        {locking
          ? 'LOCKING IN ...'
          : cur.status === 'soldout'
            ? 'SOLD OUT — PICK ANOTHER'
            : cur.status === 'soon'
              ? 'MORE SOON'
              : cur.mine
              ? `CONTINUE WITH ${dollars(cur.price)} ›`
              : `SELECT ${dollars(cur.price)} ›`}
      </button>
      <div className={`tsel-hint${browsed ? ' seen' : ''}`} aria-hidden>
        ‹ SWIPE TO SEE EVERY TICKET ›
      </div>
      <span className="sr-only" aria-live="polite">
        {`${cur.name}, ${dollars(cur.price)}, ${at + 1} of ${offers.length}${says(cur)}`}
      </span>
    </div>
  );
}
