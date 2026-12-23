// The acceptance mail — YOU ARE IN, and the link that is the way back in —
// sent from wherever the guest's address first reaches us.
//
// On a night with no card form that is the contact card, straight after the
// name (app/api/email). Where the card form asks for the address (embedded
// sales), it arrives with the payment, so the mail goes once the ticket is
// marked paid: sent the moment the address was typed, it would have gone out
// seconds before the charge and told them their spot was not held.
import { after } from 'next/server';
import { getSettings } from './settings';
import { hasNoInstagram, ticketState, tokenForCode } from './invites';
import { ticketModeFor, ticketsOnFor } from './tickets';
import { sendAcceptance } from './guestmail';

/**
 * Run a mail after the response has gone, without holding the guest up on it.
 * after() keeps a serverless function alive until it is done, where a bare
 * un-awaited promise can be cut off once the answer is sent. Outside a
 * request (the tests call the routes directly) after() refuses, and the task
 * simply runs on its own.
 */
export function inBackground(task: () => Promise<unknown>): void {
  try {
    after(task);
  } catch {
    void task().catch(() => {});
  }
}

/** Never throws: a lost mail must not read to the guest as a lost seat. */
export async function sendWelcome(
  code: string,
  email: string,
  origin: string,
  o: { noInstagram?: boolean } = {}
): Promise<boolean> {
  try {
    const [settings, node, token] = await Promise.all([
      getSettings(),
      ticketState(code),
      tokenForCode(code),
    ]);
    if (!token) return false;
    return await sendAcceptance(email, {
      position: node?.position ?? null,
      nodeUrl: `${origin}/n/${token}`,
      eventDate: settings.eventDate,
      eventTime: settings.eventTime,
      hood: settings.hood,
      igHandle: settings.igHandle,
      igUrl: settings.igUrl,
      ticketUnpaid:
        !!node && ticketsOnFor(settings, node.world) && node.status !== 'paid',
      noInstagram: o.noInstagram,
    });
  } catch {
    return false;
  }
}

/**
 * The acceptance mail for a seat that has just been marked paid, where the
 * card form is what asked for the address. Call it only when this request is
 * the one that marked it paid (markTicketPaid returned true), so the browser's
 * confirmation and the webhook between them send it once. Nothing is sent in
 * the other modes: there the contact card already did.
 */
export async function welcomeOnPaid(code: string, origin: string): Promise<boolean> {
  try {
    const [settings, node] = await Promise.all([getSettings(), ticketState(code)]);
    if (!node?.email) return false;
    if (ticketModeFor(settings, node.world) !== 'embedded') return false;
    const noInstagram = await hasNoInstagram(code);
    return await sendWelcome(code, node.email, origin, { noInstagram });
  } catch {
    return false;
  }
}
