// ── Apple Wallet's web service ───────────────────────────────────────
// A pass that names a webServiceURL is reported to it by the phone: once when
// it is added to Wallet, once when it is deleted. That report is the only
// sign a web page ever gets that the pass really landed (Safari's add sheet
// closes without telling the page anything), so the ticket card waits for it
// to say "ADDED TO APPLE WALLET".
//
// Apple's protocol, under <webServiceURL>/v1/ (app/api/wallet/v1):
//   POST   devices/:device/registrations/:passType/:serial   added
//   DELETE devices/:device/registrations/:passType/:serial   deleted
//   GET    devices/:device/registrations/:passType           what changed
//   GET    passes/:passType/:serial                          the pass, fresh
//   POST   log                                               Wallet's errors
// Every request about a pass carries "Authorization: ApplePass <token>", the
// authenticationToken written into that pass. Here it is an HMAC of the
// serial, so nothing has to be stored to check it, and nobody without the
// pass can mark a ticket as added.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { q } from './db';
import { isDoorToken } from './doorToken';

/** One pass per ticket: the door token, "demo-" in front for the sandbox. */
export const passSerial = (token: string, demo: boolean) => `${demo ? 'demo-' : ''}${token}`;

/** The door token a pass serial is for, or null if it is not one of ours. */
export function tokenOfSerial(serial: string): string | null {
  const token = serial.replace(/^demo-/, '');
  return isDoorToken(token) ? token : null;
}

/** The pass's authenticationToken (Apple asks for 16 characters or more). */
export function walletAuthToken(serial: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  return createHmac('sha256', secret).update(`wallet.${serial}`).digest('hex').slice(0, 40);
}

/** Whether a request carries the token of the pass it names. */
export function passAuthorized(req: Request, serial: string): boolean {
  const m = /^ApplePass\s+(\S+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m) return false;
  const want = Buffer.from(walletAuthToken(serial));
  const got = Buffer.from(m[1]);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Wallet's device and push identifiers: hex in practice. Anything odd is refused. */
export const isDeviceId = (s: string) => /^[A-Za-z0-9._-]{1,128}$/.test(s);
const cleanPushToken = (s: unknown) => (typeof s === 'string' && /^[A-Za-z0-9._-]{1,256}$/.test(s) ? s : '');

/**
 * A phone reporting the pass added. 'created' the first time, 'exists' when
 * it was already known (Wallet repeats itself), 'unknown' for a ticket that
 * isn't on the list.
 */
export async function registerPass(
  token: string,
  deviceId: string,
  pushToken: unknown
): Promise<'created' | 'exists' | 'unknown'> {
  const push = cleanPushToken(pushToken);
  const had = await q(
    `UPDATE wallet_passes SET push_token = $3 WHERE door_token = $1 AND device_id = $2 RETURNING 1`,
    [token, deviceId, push]
  );
  if (had.length) return 'exists';
  const added = await q(
    `INSERT INTO wallet_passes (door_token, device_id, push_token)
     SELECT door_token, $2, $3 FROM codes WHERE door_token = $1
     ON CONFLICT (door_token, device_id) DO NOTHING
     RETURNING 1`,
    [token, deviceId, push]
  );
  if (added.length) return 'created';
  // Lost a race with the same phone's repeat: it's there all the same.
  const now = await q(`SELECT 1 FROM wallet_passes WHERE door_token = $1 AND device_id = $2`, [token, deviceId]);
  return now.length ? 'exists' : 'unknown';
}

/** A phone reporting the pass deleted from Wallet. */
export async function unregisterPass(token: string, deviceId: string): Promise<void> {
  await q(`DELETE FROM wallet_passes WHERE door_token = $1 AND device_id = $2`, [token, deviceId]);
}

/** Whether any phone has this ticket in Apple Wallet right now. */
export async function inAppleWallet(token: string): Promise<boolean> {
  const rows = await q(`SELECT 1 FROM wallet_passes WHERE door_token = $1 LIMIT 1`, [token]);
  return rows.length > 0;
}
