import { normalizeCode, isPlausibleCode } from './codes';
import { clientIp, overLimit } from './rateLimit';
import { guestTicket, ticketByToken, tokenFromRef, type GuestTicket } from './door';
import { getSettings } from './settings';
import type { PassEvent } from './wallet';

/**
 * A guest's ticket, asked for with their own code. Counted against the
 * attempt limit like every other code lookup: a ticket names the guest and
 * carries the door token, so an unlimited lookup would be a way to walk the
 * code space for both.
 */
export async function ticketForRequest(
  req: Request,
  raw: unknown
): Promise<GuestTicket | { ok: false; reason: 'ratelimited' }> {
  const code = normalizeCode(String(raw ?? ''));
  if (!isPlausibleCode(code)) return { ok: false, reason: 'invalid' };
  if (await overLimit(clientIp(req))) return { ok: false, reason: 'ratelimited' };
  return guestTicket(code);
}

/** A ticket by the signed reference /api/pass handed out (see ticketRef). */
export async function ticketFromRef(ref: string | null): Promise<GuestTicket> {
  const token = tokenFromRef(ref ?? '');
  return token ? ticketByToken(token) : { ok: false, reason: 'invalid' };
}

export async function passEvent(): Promise<PassEvent> {
  const s = await getSettings();
  return {
    edition: s.edition,
    eventDate: s.eventDate,
    eventTime: s.eventTime,
    hood: s.hood,
    igHandle: s.igHandle,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
  };
}

/** What a GET for a pass says when there is none, in words a guest can act on. */
export function noTicket(reason: string): Response {
  const text =
    reason === 'unpaid'
      ? 'Your ticket is not paid yet. Pay on your invite link and come back.'
      : reason === 'ratelimited'
        ? 'Too many attempts. Wait ten minutes and try again.'
        : 'No ticket here. Open your invite link to get it again.';
  return new Response(text, {
    status: reason === 'ratelimited' ? 429 : 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });
}
