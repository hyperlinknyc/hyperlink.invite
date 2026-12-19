import { doorUrl, type DoorGuest } from './door';
import { applePassImages, applePassStrip, BRAND } from './passArt';
import { passEvent } from './ticketRequest';
import { buildApplePass } from './wallet';

/**
 * Whether a pass gets the chain artwork behind the guest's name. Demo passes
 * first, so it can be seen in a real Wallet before any guest gets it; to give
 * it to everyone, return true.
 */
export const passHasStrip = (guest: DoorGuest) => guest.demo;

/**
 * A guest's signed .pkpass with today's event details: what the ADD TO APPLE
 * WALLET link downloads, and what Wallet fetches when it refreshes a pass.
 * Throws if the Apple credentials are missing or wrong.
 */
export async function applePassFor(guest: DoorGuest, origin: string): Promise<Buffer> {
  const color = guest.chain?.hex ?? BRAND;
  const [ev, images, strip] = await Promise.all([
    passEvent(),
    applePassImages(color),
    passHasStrip(guest) ? applePassStrip(color) : Promise.resolve({}),
  ]);
  return buildApplePass(guest, ev, doorUrl(origin, guest.token), { ...images, ...strip });
}

export const PKPASS_HEADERS = {
  'Content-Type': 'application/vnd.apple.pkpass',
  'Cache-Control': 'private, no-store',
} as const;
