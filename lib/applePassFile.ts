import { doorUrl, type DoorGuest } from './door';
import { applePassImages, BRAND } from './passArt';
import { passAddressFor } from './passAddress';
import { passEvent } from './ticketRequest';
import { buildApplePass } from './wallet';

export { passAddressFor };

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

export const PKPASS_HEADERS = {
  'Content-Type': 'application/vnd.apple.pkpass',
  'Cache-Control': 'private, no-store',
} as const;
