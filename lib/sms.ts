import { DEFAULTS } from './defaults';

// ── SMS delivery ─────────────────────────────────────────────────────
// Two modes, chosen by whether Twilio credentials are present:
//
//   handoff  (no credentials) — the site does NOT send anything. It builds
//            the message and hands it to the inviter's own phone via an
//            sms: link, so the text arrives from a number their friend
//            already knows. Works today, costs nothing, needs no carrier
//            registration, and no consent problem: a person is texting
//            their own contact.
//
//   server   (credentials set) — hyperlink.nyc sends the text itself via
//            Twilio. Requires a paid number and, for US recipients, A2P
//            10DLC brand + campaign registration, or carriers filter it.
//
// The rest of the app doesn't care which is active.

export type SmsMode = 'handoff' | 'server';

export function smsMode(): SmsMode {
  return process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM
    ? 'server'
    : 'handoff';
}

/**
 * The invitation text.
 *
 * Written in the SENDER's voice, not the brand's — in handoff mode this
 * arrives from the inviter's own number, so anything that sounds like a
 * broadcast reads as forged. It stays deliberately bare: no Instagram
 * handle, no date, no neighborhood. Those are revealed on the site after
 * the invitation is accepted, which is what makes the link worth opening.
 *
 * `passphrase` is optional and unused in handoff mode, where the sender's
 * own number is already the proof of authenticity. It exists for server-sent
 * mode, where a message from an unknown number does need a shared secret.
 */
export function buildInviteMessage(opts: {
  code: string;
  origin: string;
  passphrase?: string;
  /** True for a seed code you issue yourself, false for a guest's invite. */
  fromHost?: boolean;
  /** Live settings if you have them; falls back to the seed values. */
  hood?: string;
  /** Sent again after the "still unopened" mail (/n/<token>?nudge). */
  followUp?: boolean;
}): string {
  const link = `${opts.origin}/?c=${opts.code}`;
  const hood = (opts.hood ?? DEFAULTS.hood).toLowerCase();

  // Stands alone, as the first may never have arrived. Promises no seat: an
  // unopened invitation does not hold one. The link stays last (see below).
  if (opts.followUp) {
    return [
      `did you see my invite? it runs out soon.`,
      ``,
      `it's a party — one room in ${hood}. i'd like you there.`,
      ``,
      link,
    ].join('\n');
  }

  /*
   * The bareness here used to be the whole point — no date, no neighbourhood,
   * nothing but a link, so that opening it was the only way to find out. That
   * still holds for the DATE and the ADDRESS, which remain the payoff.
   *
   * What it cost was believability. A bare link plus an unexplained six-
   * character code plus "don't post it" is the exact shape of a phishing text,
   * and the terminal it opens on used to say UNAUTHORIZED ACCESS IS LOGGED.
   * Enough people read that as a scam and never tap. (It now opens by saying
   * it is a private invitation from someone who knows the guest, and the
   * trace/logging lines are gone.)
   *
   * The fix is not explanation. An earlier draft apologised for the site
   * being theatrical, which kills the mystique to buy safety it did not need.
   * What actually reads as a scam is GENERIC VOICE — a scam text sounds like
   * nobody. This arrives from the sender's own number, so the job is to sound
   * like them the whole way down: one voice, not a friend's line followed by a
   * press release followed by a disclaimer.
   *
   * So it names the category once ("a party"), names the neighbourhood, and
   * stops. The date and the address are still the payoff for opening it.
   *
   * No headcount. It used to say "200 people", but next to the seat number
   * the terminal shows them, it does the subtraction and an early room reads
   * as an empty one. The terminal gives the capacity only once few spots are
   * left, and a text sent early sits on a phone for days.
   */
  const lead = opts.passphrase
    ? [`"${opts.passphrase}"`, ``, `whoever that means to you put you on a list.`]
    : opts.fromHost
      ? [`i'm throwing a party. you're on the list.`]
      : // Two sentences, not one. The full stop is the effect: statement,
        // then the reveal. Running them together loses the beat.
        //
        // This line has to survive the recipient finding out there was a
        // second invitation — and they will, because the chain colours are
        // designed to make people compare notes at the door. "it's you"
        // was true when a guest had one invite and curdles now: the moment
        // they meet the other person, the warmest line in the flow becomes
        // a thing their friend said to two people.
        //
        // So the flattery moved off scarcity and onto choice. "spending" is
        // the word doing the work — it says the invitation cost something
        // and they were worth it, and it stays true whichever of the two
        // you are. Avoid anything ordinal ("the first person i thought
        // of"): only one recipient can hold that, and both will be in the
        // same room.
        [`i get two invites to this. i'm spending one on you.`];

  return [
    ...lead,
    ``,
    // Says "party" once, plainly — that is the whole anti-scam job. No
    // "invite-only": the mechanism already proves it, and claiming
    // exclusivity out loud reads try-hard. This line is the chain, which is
    // the actual allure, and it flatters obliquely rather than directly.
    // The host's lead already said "party" — naming it twice reads clumsy.
    // Only the guest and passphrase leads need the category stated.
    opts.fromHost
      ? `one room in ${hood}.`
      : `it's a party — one room in ${hood}.`,
    `everyone there was brought by someone.`,
    ``,
    `one code, one use. this one's yours.`,
    ``,
    /*
     * The link goes LAST, and nothing may ever follow it.
     *
     * iOS renders a rich link preview only when the message holds exactly one
     * URL and that URL is the first or the last thing in it — a single word
     * after it is enough to suppress the card. This line used to sit in the
     * middle, with "one code, one use" beneath it, so every guest-sent invite
     * arrived as a bare blue link: no mark, no "party", no neighbourhood. The
     * og:image exists precisely to stop a link-plus-code text reading as
     * phishing, and that placement was quietly throwing it away.
     *
     * Consequences if you edit this: keep it to one URL, keep it on the last
     * line, and add no sign-off, emoji or postscript beneath it. Messages
     * swallows the URL text itself and shows the card in its place, so the
     * line above has to carry the "this one's yours" beat.
     *
     * The code is NOT printed separately. "your code: XXXXXX" is the exact
     * format of a 2FA scam text; the link already carries it.
     */
    link,
  ].join('\n');
}

/** Deep link that opens the inviter's own SMS app, pre-addressed and pre-filled. */
export function smsHandoffLink(phoneE164: string, body: string): string {
  // iOS wants ?&body=, Android accepts ?body=. The ?& form works on both.
  return `sms:${phoneE164}?&body=${encodeURIComponent(body)}`;
}

export type SendResult =
  | { ok: true; providerId: string }
  | { ok: false; error: string };

/** Send via Twilio. Only called when smsMode() === 'server'. */
export async function sendSms(to: string, body: string): Promise<SendResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) return { ok: false, error: 'sms not configured' };

  const params = new URLSearchParams({ To: to, From: from, Body: body });
  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      }
    );
    const data = (await res.json()) as { sid?: string; message?: string };
    if (!res.ok) return { ok: false, error: data.message ?? `http ${res.status}` };
    return { ok: true, providerId: data.sid ?? '' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
