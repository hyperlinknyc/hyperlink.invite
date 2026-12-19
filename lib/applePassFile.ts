import { doorUrl, type DoorGuest } from './door';
import { applePassImages, BRAND } from './passArt';
import { addressLink, ticketAddress } from './passAddress';
import { passEvent } from './ticketRequest';
import { buildApplePass, type PassAddress } from './wallet';

/**
 * A guest's signed .pkpass with today's event details: what the ADD TO APPLE
 * WALLET link downloads, and what Wallet fetches when it refreshes a pass.
 * Throws if the Apple credentials are missing or wrong.
 */
export async function applePassFor(guest: DoorGuest, origin: string): Promise<Buffer> {
  const [ev, images, addr] = await Promise.all([
    passEvent(),
    applePassImages(guest.chain?.hex ?? BRAND),
    passAddressFor(guest, origin),
  ]);
  return buildApplePass(guest, ev, doorUrl(origin, guest.token), images, addr);
}

/** What this guest's pass says about the address right now. */
export async function passAddressFor(guest: DoorGuest, origin: string): Promise<PassAddress> {
  const { state } = await ticketAddress(guest.token, guest.demo);
  switch (state.state) {
    case 'open':
      return { state: 'open', address: state.address, link: addressLink(origin, guest.token) };
    case 'early':
      return { state: 'early', at: state.at };
    case 'unpaid':
      return { state: 'unpaid' };
    default:
      return { state: 'sealed' };
  }
}

export const PKPASS_HEADERS = {
  'Content-Type': 'application/vnd.apple.pkpass',
  'Cache-Control': 'private, no-store',
} as const;
