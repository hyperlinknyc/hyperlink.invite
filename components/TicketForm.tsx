'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { dollars, orderSummary, shownPrice, startTier, type TierStatus } from '@/lib/tierMath';
import { isEmailAddress, normalizeEmail } from '@/lib/email';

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
 *
 * The guest's email is asked for here too, as the form's first field: the
 * receipt goes to it, and it is how they get back in, so it is asked where a
 * shop asks for it — at checkout — instead of on a card of its own earlier
 * in the flow. It is drawn to match Stripe's fields beside it (see EmailField).
 */

/**
 * Stripe.js, for the account the intent lives on. With a venue connected the
 * payment is the venue's (a direct charge), and Stripe.js has to be told so or
 * it looks for the intent on our account and finds nothing. The server says
 * which account with each intent; null is our own. One instance per account.
 */
const stripePromises = new Map<string, Promise<Stripe | null>>();
function getStripe(account: string | null = null): Promise<Stripe | null> {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key) return Promise.resolve(null);
  const id = account ?? '';
  let p = stripePromises.get(id);
  if (!p) {
    p = loadStripe(key, account ? { stripeAccount: account } : undefined);
    stripePromises.set(id, p);
  }
  return p;
}

/** The account an intent answer names, or null for the platform's own. */
const accountOf = (r: { account?: unknown } | null | undefined): string | null =>
  typeof r?.account === 'string' && r.account.startsWith('acct_') ? r.account : null;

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
  /** The card processing fee paid on top, in cents; null for none. */
  cardFee?: number | null;
  /** The address typed into the form, as saved: where the receipt went. */
  email?: string;
};

type Props = {
  code: string;
  /** Prefills the form's EMAIL field: one already on file (a returning
   *  guest), so nobody types it twice. */
  email?: string | null;
  /** Guest mail is configured, so the address is also their way back in —
   *  said under the field only when it is true. */
  mailBack?: boolean;
  /** A sliding scale is on sale: the guest picks a tier before the card
   *  form opens, and is charged that tier's price. */
  tiered?: boolean;
  onPaid: (paid?: Paid) => void;
  onMessage: (text: string) => void;
  /** A guest list code is on the seat: the card above should stop asking for
   *  money. */
  onGuestList?: () => void;
};

/**
 * The disposable camera, as the card form offers it: its price, whether the
 * charge includes it, and the way to change that. `toggle` asks the server to
 * change the intent's amount and resolves true once it has.
 */
type Addon = {
  price: number;
  /** What ticking it adds to the total, the card fee on it included when
   *  the guest pays that; the price itself otherwise. */
  shown?: number;
  on: boolean;
  toggle: (on: boolean) => Promise<boolean>;
};

/** What the camera adds to a ticket's total as the guest will pay it: with the
 *  card fee passed on, the camera plus the extra fee it brings. */
function addsUp(ticket: number, camera: number, passFee: boolean): number {
  return shownPrice(ticket + camera, passFee) - shownPrice(ticket, passFee);
}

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
        <span className="addon-price">{`+${dollars(addon.shown ?? addon.price)}`}</span>
      </span>
      {/* House cameras go round for everyone, free. Said first, so nobody
          buys this thinking it is the only way to take a photo. */}
      <span className="addon-blurb">HOUSE CAMERAS ARE FREE ALL NIGHT.</span>
      <span className="addon-blurb">THIS ONE IS YOUR SOUVENIR.</span>
      <span className="addon-blurb">TAKE IT HOME. DEVELOP IT YOURSELF.</span>
    </button>
  );
}

/**
 * The address, as the form's first field.
 *
 * Ours, not Stripe's: the Payment Element only asks for an email when a
 * payment method needs one (cards do not), and Stripe's own email element is
 * Link's sign-in, which this form keeps switched off. So it is a plain input
 * drawn with the same variables the Payment Element is given (APPEARANCE):
 * the same label, border, focus colour and spacing, so it reads as the top of
 * Stripe's form, not as something stuck above it. In the page, not a frame,
 * so the phone's own autofill offers the guest's address.
 */
function EmailField({
  value,
  note,
  hint,
  disabled,
  inputRef,
  onChange,
}: {
  value: string;
  note: string | null;
  hint: string;
  disabled: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onChange: (v: string) => void;
}) {
  return (
    <div className="pay-email" onClick={(e) => e.stopPropagation()}>
      <label htmlFor="pay-email" className="pay-email-label">
        Email
      </label>
      <input
        id="pay-email"
        ref={inputRef}
        className={'pay-email-input' + (note ? ' bad' : '')}
        type="email"
        name="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        placeholder="you@example.com"
        value={value}
        disabled={disabled}
        aria-invalid={note ? true : undefined}
        aria-describedby="pay-email-note"
        onChange={(e) => onChange(e.target.value)}
      />
      <div id="pay-email-note" className={note ? 'pay-email-note bad' : 'pay-email-note'} aria-live="polite">
        {note ?? hint}
      </div>
    </div>
  );
}

/**
 * The order, between the card fields and PAY: each thing being bought, its
 * price, and the total the button will charge, the way a shop shows the
 * basket once more before "place order". Read-only — it is a receipt, not
 * another thing to tap — and dimmed while the camera is changing the total,
 * so nobody reads a figure that is about to move.
 *
 * Where the receipt goes is said under it, from the EMAIL field at the top as
 * it is typed: the address is the one thing on this screen still worth fixing
 * a typo in, and this is the last free moment.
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

/* Stripe draws the form in its own frame, which can't see the page's
   colours, and the page's accent is the invite's moving colour by the time
   anyone pays. So the form's accent is the neutral off-white: never a
   stray brand green under a screen of some other colour. */
const APPEARANCE = {
  theme: 'night' as const,
  variables: {
    colorPrimary: '#e6e6e3',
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
      border: '1px solid #e6e6e3',
      boxShadow: 'none',
    },
    '.Label': {
      textTransform: 'uppercase',
      letterSpacing: '0.08em',
      color: '#82827e',
    },
    '.Tab': { border: '1px solid #3a3a38', boxShadow: 'none' },
    '.Tab--selected': { border: '1px solid #e6e6e3', boxShadow: 'none' },
  },
};

function Inner({
  code,
  email,
  mailBack,
  onPaid,
  onMessage,
  payLabel = '[ PAY ]',
  addon,
  order,
}: Omit<Props, 'onPaid' | 'tiered'> & {
  /** Paid, and the address the receipt went to. */
  onPaid: (email: string) => void;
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
  const [addr, setAddr] = useState(email ?? '');
  /** Why the address was refused, under the field; cleared as they type. */
  const [addrNote, setAddrNote] = useState<string | null>(null);
  const addrRef = useRef<HTMLInputElement>(null);
  const typedAddr = normalizeEmail(addr);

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
    // The address first, here and at once: nothing is charged without one.
    if (!isEmailAddress(typedAddr)) {
      setAddrNote(typedAddr ? 'THAT IS NOT AN ADDRESS I CAN REACH.' : 'YOUR EMAIL FIRST — THE RECEIPT GOES THERE.');
      addrRef.current?.focus();
      return;
    }
    setBusy(true);
    // Stripe checks the card fields (and opens Apple Pay's sheet) before any
    // request of ours: the sheet must open from the tap itself, and a fetch
    // in between would cost it that.
    const { error: invalid } = await elements.submit();
    if (invalid) {
      onMessage((invalid.message ?? 'CHECK THE CARD DETAILS').toUpperCase());
      setBusy(false);
      return;
    }
    // Saved before the charge, so a guest who pays and closes the tab is
    // still on file (see /api/ticket/email).
    const saved = await post('/api/ticket/email', { code, email: typedAddr });
    if (saved?.result !== 'ok') {
      setBusy(false);
      if (saved?.result === 'bademail') {
        setAddrNote('THAT IS NOT AN ADDRESS I CAN REACH.');
        addrRef.current?.focus();
        return;
      }
      onMessage(
        saved?.result === 'ratelimited'
          ? 'TOO MANY ATTEMPTS — COOL DOWN'
          : 'COULD NOT SAVE YOUR EMAIL — NOTHING WAS CHARGED. TRY AGAIN.'
      );
      return;
    }
    const to = String(saved.email ?? typedAddr);
    // No redirect: the terminal is the confirmation screen, and sending a
    // guest to a Stripe return URL would drop them out of the flow at the one
    // moment they have just committed money to staying in it. The receipt
    // goes to the address above, and the card carries it too.
    const { error } = await stripe.confirmPayment({
      elements,
      redirect: 'if_required',
      confirmParams: {
        receipt_email: to,
        payment_method_data: { billing_details: { email: to } },
      },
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
      onPaid(to);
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
      <EmailField
        value={addr}
        note={addrNote}
        hint={mailBack ? 'YOUR RECEIPT, AND YOUR WAY BACK IN.' : 'YOUR RECEIPT GOES HERE.'}
        disabled={busy}
        inputRef={addrRef}
        onChange={(v) => {
          setAddr(v);
          if (addrNote) setAddrNote(null);
        }}
      />
      <PaymentElement
        options={{
          layout: 'tabs',
          // No Link sign-up: its optional email and phone fields opened
          // under the card form, and on a phone the keyboard hid them. The
          // guest is buying one ticket, not an account.
          wallets: { link: 'never' },
          // No defaultValues: the address is the EMAIL field above, and it is
          // handed over at confirm (confirmParams), not as the guest types.
        }}
      />
      {order && order.total > 0 ? (
        <OrderSummary order={order} email={isEmailAddress(typedAddr) ? typedAddr : null} working={working} />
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

/** A seat holding a guest list code: what is left to pay for. */
type Listed = { cameraPrice: number; passFee: boolean };

const listedOf = (r: { cameraPrice?: unknown; passCardFee?: unknown }): Listed => ({
  cameraPrice: Number(r.cameraPrice ?? 0),
  passFee: r.passCardFee === true,
});

type DeskProps = Omit<Props, 'onGuestList'> & { onGuestList: (l: Listed) => void };

export default function TicketForm(props: Props) {
  const [listed, setListed] = useState<Listed | null>(null);
  // Told once, however the code arrived: typed now, or already on the seat.
  const told = useRef(false);
  const { onGuestList } = props;
  useEffect(() => {
    if (!listed || told.current) return;
    told.current = true;
    onGuestList?.();
  }, [listed, onGuestList]);
  if (listed) return <GuestDesk {...props} listed={listed} />;
  return (
    <>
      {props.tiered ? (
        <TieredDesk {...props} onGuestList={setListed} />
      ) : (
        <SingleDesk {...props} onGuestList={setListed} />
      )}
      <GuestCodeEntry code={props.code} onPaid={props.onPaid} onGuestList={setListed} />
    </>
  );
}

const linkStyle: React.CSSProperties = {
  background: 'transparent',
  border: 0,
  padding: '10px 0',
  color: 'var(--dim)',
  font: 'inherit',
  textDecoration: 'underline',
  cursor: 'pointer',
};

const boxButton: React.CSSProperties = {
  marginTop: 12,
  width: '100%',
  padding: '12px 0',
  background: 'transparent',
  color: 'var(--green)',
  border: '1px solid currentColor',
  font: 'inherit',
  letterSpacing: '0.08em',
  cursor: 'pointer',
};

/** "Have a guest list code?" under the desk: closed until asked for. */
function GuestCodeEntry({
  code,
  onPaid,
  onGuestList,
}: {
  code: string;
  onPaid: Props['onPaid'];
  onGuestList: (l: Listed) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function apply() {
    if (busy || !value.trim()) return;
    setBusy(true);
    setNote(null);
    const r = await post('/api/ticket/guestlist', { code, pass: value });
    setBusy(false);
    if (r?.result === 'guestlist') return onGuestList(listedOf(r));
    if (r?.result === 'paid') return onPaid({ tier: { name: 'GUEST LIST', price: 0 } });
    setNote(
      r?.result === 'badpass'
        ? 'THAT CODE IS NOT ON THE LIST, OR IT HAS BEEN USED.'
        : r?.result === 'ratelimited'
          ? 'TOO MANY ATTEMPTS — COOL DOWN'
          : 'COULD NOT CHECK THAT CODE — TRY AGAIN.'
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        style={linkStyle}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        HAVE A GUEST LIST CODE?
      </button>
    );
  }
  return (
    <div className="pay-email" onClick={(e) => e.stopPropagation()} style={{ marginTop: 12 }}>
      <label htmlFor="guest-code" className="pay-email-label">
        Guest list code
      </label>
      <input
        id="guest-code"
        className="pay-email-input"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') void apply();
        }}
      />
      {note ? <div className="pay-email-note bad">{note}</div> : null}
      <button type="button" style={boxButton} disabled={busy} onClick={apply}>
        {busy ? 'CHECKING ...' : 'APPLY'}
      </button>
    </div>
  );
}

/**
 * The desk for a guest list seat: the ticket is free. With a camera on sale
 * they choose whether to buy one; only then is there a card form.
 */
function GuestDesk({ code, email, mailBack, onPaid, onMessage, listed }: Props & { listed: Listed }) {
  const [addr, setAddr] = useState(email ?? '');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const addrRef = useRef<HTMLInputElement>(null);
  const [charge, setCharge] = useState<{
    clientSecret: string;
    account: string | null;
    amount: number;
    cardFee: number;
  } | null>(null);
  const free = { name: 'GUEST LIST', price: 0 };

  /** Free ticket, no camera: the address first, so they have a way back in. */
  async function claim() {
    if (busy) return;
    const typed = normalizeEmail(addr);
    if (!isEmailAddress(typed)) {
      setNote(typed ? 'THAT IS NOT AN ADDRESS I CAN REACH.' : 'YOUR EMAIL FIRST.');
      addrRef.current?.focus();
      return;
    }
    setBusy(true);
    const saved = await post('/api/ticket/email', { code, email: typed });
    if (saved?.result !== 'ok') {
      setBusy(false);
      setNote('COULD NOT SAVE YOUR EMAIL — TRY AGAIN.');
      return;
    }
    const to = String(saved.email ?? typed);
    const r = await post('/api/ticket/guestlist', { code, claim: true });
    if (r?.result === 'paid') return onPaid({ tier: free, email: to });
    setBusy(false);
    onMessage(
      r?.result === 'busy'
        ? 'A PAYMENT IS STILL PROCESSING — TRY AGAIN IN A MINUTE.'
        : 'THE TICKET DESK IS NOT ANSWERING'
    );
  }

  async function withCamera() {
    if (busy) return;
    setBusy(true);
    const r = await post('/api/ticket/intent', { code, camera: true });
    setBusy(false);
    if (r?.result === 'paid') return onPaid({ tier: free });
    if (r?.result === 'ok' && r.clientSecret) {
      setCharge({
        clientSecret: String(r.clientSecret),
        account: accountOf(r),
        amount: Number(r.amount ?? 0),
        cardFee: Number(r.cardFee ?? 0),
      });
      return;
    }
    onMessage(WHY[r?.result] ?? 'THE TICKET DESK IS NOT ANSWERING');
  }

  const options = useMemo(
    () => (charge ? { clientSecret: charge.clientSecret, appearance: APPEARANCE } : null),
    [charge]
  );

  if (charge && options) {
    return (
      <div>
        <button type="button" style={linkStyle} onClick={() => setCharge(null)}>
          ‹ WITHOUT THE CAMERA
        </button>
        <Elements key={charge.clientSecret} stripe={getStripe(charge.account)} options={options}>
          <Inner
            code={code}
            email={addr || email}
            mailBack={mailBack}
            payLabel={`[ PAY ${dollars(charge.amount)} ]`}
            order={orderSummary({
              ticket: 0,
              camera: listed.cameraPrice,
              fee: charge.cardFee,
              total: charge.amount,
            })}
            onPaid={(to) =>
              onPaid({ tier: free, camera: listed.cameraPrice, cardFee: charge.cardFee || null, email: to })
            }
            onMessage={onMessage}
          />
        </Elements>
      </div>
    );
  }

  return (
    <div>
      <div style={{ padding: '4px 0 12px' }}>GUEST LIST — YOUR TICKET IS FREE.</div>
      <EmailField
        value={addr}
        note={note}
        hint={mailBack ? 'YOUR CONFIRMATION, AND YOUR WAY BACK IN.' : 'YOUR CONFIRMATION GOES HERE.'}
        disabled={busy}
        inputRef={addrRef}
        onChange={(v) => {
          setAddr(v);
          if (note) setNote(null);
        }}
      />
      <button type="button" style={boxButton} disabled={busy} onClick={claim}>
        {busy ? 'WORKING ...' : '[ CLAIM YOUR TICKET ]'}
      </button>
      {listed.cameraPrice > 0 ? (
        <button type="button" style={linkStyle} disabled={busy} onClick={withCamera}>
          {`ADD A DISPOSABLE CAMERA · ${dollars(shownPrice(listed.cameraPrice, listed.passFee))}`}
        </button>
      ) : null}
    </div>
  );
}

/** One price for everyone: the form opens straight away. */
function SingleDesk({ code, email, mailBack, onPaid, onMessage, onGuestList }: DeskProps) {
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  /** The connected account the intent lives on; null: ours. */
  const [account, setAccount] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The total on the intent, camera included, for the PAY button. */
  const [amount, setAmount] = useState(0);
  /** What the ticket itself costs, for the order summary. */
  const [ticketAmount, setTicketAmount] = useState(0);
  const [cameraPrice, setCameraPrice] = useState(0);
  const [camera, setCamera] = useState(false);
  /** The card fee on the intent (0: none), and whether guests pay it at all. */
  const [cardFee, setCardFee] = useState(0);
  const [passFee, setPassFee] = useState(false);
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
      if (r?.result === 'guestlist') return onGuestList(listedOf(r));
      if (r?.result === 'ok' && r.clientSecret) {
        setAmount(Number(r.amount ?? 0));
        setTicketAmount(Number(r.ticketAmount ?? 0));
        setCameraPrice(Number(r.cameraPrice ?? 0));
        setCamera(!!r.camera);
        setCardFee(Number(r.cardFee ?? 0));
        setPassFee(r.passCardFee === true);
        setAccount(accountOf(r));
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
        setCardFee(Number(r.cardFee ?? 0));
        setPassFee(r.passCardFee === true);
        // Normally the same intent with a new amount. If Stripe would not
        // change it, the server opened a new one: the form is keyed on the
        // secret, so it rebuilds on that rather than paying a cancelled one.
        setAccount(accountOf(r));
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
    <Elements key={clientSecret} stripe={getStripe(account)} options={options}>
      <Inner
        code={code}
        email={email}
        mailBack={mailBack}
        payLabel={amount > 0 ? `[ PAY ${dollars(amount)} ]` : undefined}
        addon={
          cameraPrice > 0
            ? { price: cameraPrice, shown: addsUp(ticketAmount, cameraPrice, passFee), on: camera, toggle }
            : null
        }
        order={orderSummary({
          ticket: ticketAmount,
          camera: camera ? cameraPrice : 0,
          fee: cardFee,
          total: amount,
        })}
        onPaid={(to) => onPaid({ camera: camera ? cameraPrice : null, cardFee: cardFee || null, email: to })}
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
  /** The few words on its row. May be empty. */
  tagline?: string;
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

/** What "+1 INVITE" means, under the tier once it is picked. */
const perkMeans = (n: number) =>
  n === 1
    ? 'AN EXTRA INVITATION OF YOUR OWN TO SEND, ONCE PAID.'
    : `${n} EXTRA INVITATIONS OF YOUR OWN TO SEND, ONCE PAID.`;

/** Cannot be taken right now: gone for good, or waiting on the next wave. */
const shut = (t: Offer) => t.status === 'soldout' || t.status === 'soon';

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The sliding scale as one list: every tier at once, each on a row with its
 * price, its name and a few words on what it does, so the whole scale can be
 * compared without swiping or tapping anything. (It was a carousel, one big
 * tier at a time; most guests never swiped, so most never saw what the
 * pricier tiers were for.)
 *
 * One row is picked, and only that row opens its longer description, in
 * place of the few words. The list starts with the middle of the scale
 * picked (startTier): neither the top price, which reads as pushy, nor the
 * bottom. Picking a row buys nothing; CONTINUE does, so a stray tap on the
 * way down the list costs nobody anything.
 *
 * The rows are radio buttons underneath, so a keyboard or a screen reader
 * moves through them the way it moves through any choice of one; Enter on
 * a row is CONTINUE.
 *
 * CONTINUE holds a place in the tier (a limited tier cannot be sold twice)
 * and opens the card form for exactly that price; the guest can step back and
 * pick another until they pay. The price is never sent from here: the
 * browser names a tier, the server reads its price and charges that.
 */
function TieredDesk({ code, email, mailBack, onPaid, onMessage, onGuestList }: DeskProps) {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [holdMinutes, setHoldMinutes] = useState(20);
  const [failed, setFailed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [holding, setHolding] = useState<number | null>(null);
  const [chosen, setChosen] = useState<{
    tier: Offer;
    clientSecret: string;
    /** The connected account the intent lives on; null: ours. */
    account: string | null;
    /** The total on the intent, camera included. */
    amount: number;
    /** What the tier itself costs. */
    ticketAmount: number;
    cameraPrice: number;
    /** Extra invitations this ticket comes with, as the server promised. */
    bonusInvites: number;
    /** The card fee on the intent (0: none), and whether guests pay it. */
    cardFee: number;
    passFee: boolean;
  } | null>(null);
  /** Guests pay the card fee on top, so every price shown includes it. */
  const [passFee, setPassFee] = useState(false);
  /** The camera is ticked. Kept across a change of tier, so going back to
   *  pick a different ticket does not quietly drop it. */
  const [camera, setCamera] = useState(false);
  /** The tier picked on the list, by id: it stays picked across a reload of
   *  the list, even if it has just sold out (CONTINUE then says so). */
  const [picked, setPicked] = useState<number | null>(null);
  const asked = useRef(false);

  const fail = useCallback(
    (why: string) => {
      setFailed(why);
      onMessage(why);
    },
    [onMessage]
  );

  const load = useCallback(
    async (first = false) => {
      // Only the first load may use the early answer; a reload is for news.
      const r = await (first ? firstAsk('/api/ticket/tiers', code) : post('/api/ticket/tiers', { code }));
      if (r?.result === 'paid') return onPaid();
      if (r?.result === 'guestlist') return onGuestList(listedOf(r));
      if (r?.result === 'ok' && Array.isArray(r.tiers)) {
        const list = r.tiers as Offer[];
        setPicked((was) =>
          was !== null && list.some((o) => o.id === was) ? was : (list[startTier(list)]?.id ?? null)
        );
        setOffers(list);
        setPassFee(r.passCardFee === true);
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
    void load(true);
  }, [load, fail]);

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
    if (r?.result === 'guestlist') return onGuestList(listedOf(r));
    if (r?.result === 'ok' && r.clientSecret) {
      setCamera(!!r.camera);
      setChosen({
        tier: t,
        clientSecret: String(r.clientSecret),
        account: accountOf(r),
        amount: Number(r.amount ?? t.price),
        ticketAmount: Number(r.ticketAmount ?? t.price),
        cameraPrice: Number(r.cameraPrice ?? 0),
        bonusInvites: Number(r.bonusInvites ?? 0),
        cardFee: Number(r.cardFee ?? 0),
        passFee: r.passCardFee === true,
      });
      return;
    }
    if (r?.result === 'soldout') {
      setNote(`${t.name} JUST RAN OUT — PICK ANOTHER`);
      await load();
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
          account: accountOf(r),
          amount: Number(r.amount ?? chosen.amount),
          ticketAmount: Number(r.ticketAmount ?? chosen.ticketAmount),
          cameraPrice: Number(r.cameraPrice ?? 0),
          bonusInvites: Number(r.bonusInvites ?? chosen.bonusInvites),
          cardFee: Number(r.cardFee ?? 0),
          passFee: r.passCardFee === true,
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
            <span className="tier-price">{dollars(shownPrice(chosen.ticketAmount, chosen.passFee))}</span>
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
            // Back to the list with the tier they had still picked.
            setPicked(t.id);
            setChosen(null);
            setNote(null);
            void load();
          }}
        >
          ‹ PICK A DIFFERENT TICKET
        </button>
        {/* Keyed on the tier too: changing tier changes the same intent's
            amount, and the form is built again for it. Not on the amount:
            ticking the camera changes it as well, and that must not clear a
            card the guest is halfway through typing — Inner tells the form
            about the new amount instead. */}
        <Elements key={`${chosen.clientSecret}:${t.id}`} stripe={getStripe(chosen.account)} options={options}>
          <Inner
            code={code}
            email={email}
            mailBack={mailBack}
            payLabel={`[ PAY ${dollars(chosen.amount)} ]`}
            addon={
              chosen.cameraPrice > 0
                ? {
                    price: chosen.cameraPrice,
                    shown: addsUp(chosen.ticketAmount, chosen.cameraPrice, chosen.passFee),
                    on: camera,
                    toggle: toggleCamera,
                  }
                : null
            }
            order={orderSummary({
              tier: t.name,
              ticket: chosen.ticketAmount,
              camera: camera ? chosen.cameraPrice : 0,
              invites: chosen.bonusInvites,
              fee: chosen.cardFee,
              total: chosen.amount,
            })}
            onPaid={(to) =>
              onPaid({
                tier: { name: t.name, price: chosen.ticketAmount },
                camera: camera ? chosen.cameraPrice : null,
                cardFee: chosen.cardFee || null,
                email: to,
              })
            }
            onMessage={onMessage}
          />
        </Elements>
      </div>
    );
  }

  const cur = offers.find((o) => o.id === picked) ?? offers[startTier(offers)];
  const locking = holding !== null;
  const spots = (n: number) => `${n} SPOT${n === 1 ? '' : 'S'} OPENED SO FAR`;

  return (
    <div className="tsel">
      {note && <div className="tier-note">{`! ${note}`}</div>}
      <div className="tsel-head" id="tsel-head">
        PICK YOUR TICKET
      </div>
      {/* Said once, above the prices it is about: each is the whole price. */}
      {passFee && <div className="tsel-fees">PRICES INCLUDE THE CARD PROCESSING FEE</div>}

      <div className="tsel-list" role="radiogroup" aria-labelledby="tsel-head">
        {offers.map((t) => {
          const gone = t.status === 'soldout';
          const soon = t.status === 'soon';
          const on = t.id === cur.id;
          const p = perk(t.bonusInvites);
          return (
            <label
              key={t.id}
              className={
                'tsel-row' +
                (on ? ' on' : '') +
                (gone ? ' gone' : '') +
                (soon ? ' soon' : '') +
                (holding === t.id ? ' locked' : '')
              }
              onClick={(e) => e.stopPropagation()}
            >
              <input
                type="radio"
                name="ticket-tier"
                className="sr-only"
                checked={on}
                disabled={gone || soon || locking}
                onChange={() => {
                  setPicked(t.id);
                  setNote(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  void pick(t);
                }}
              />
              <span className="tsel-price">{dollars(shownPrice(t.price, passFee))}</span>
              <span className="tsel-body">
                <span className="tsel-top">
                  <span className="tsel-name">{t.name}</span>
                  {/* A word, never a number: see TierOffer in lib/tiers.ts. */}
                  <span className="tsel-flags">
                    {gone ? (
                      <span className="warn">SOLD OUT</span>
                    ) : soon ? (
                      <span>MORE SOON</span>
                    ) : p ? (
                      <span className="tsel-perk">{p}</span>
                    ) : null}
                  </span>
                </span>
                {on ? (
                  <span className="tsel-more">
                    {(t.blurb || t.tagline) && <span className="tsel-blurb">{t.blurb || t.tagline}</span>}
                    {t.bonusInvites ? <span className="tsel-means">{perkMeans(t.bonusInvites)}</span> : null}
                    {t.opened ? <span className="tsel-opened">{`<3 ${spots(t.opened)}`}</span> : null}
                    {/* Here and not beside the name, where a long name leaves
                        it a line of its own; the copy above the list already
                        says the cheaper tickets are limited. */}
                    {t.status === 'limited' && <span className="tsel-limited">LIMITED</span>}
                  </span>
                ) : t.tagline ? (
                  <span className="tsel-tag">{t.tagline}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>

      <button
        type="button"
        className="tsel-go"
        disabled={shut(cur) || locking}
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
              ? 'MORE SOON — PICK ANOTHER'
              : `CONTINUE WITH ${dollars(shownPrice(cur.price, passFee))} ›`}
      </button>
    </div>
  );
}
