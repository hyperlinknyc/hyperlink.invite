import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { q } from './db';

const COOKIE_NAME = 'hl_admin';
const SESSION_HOURS = 24 * 7;

// Door staff get their own cookie. It opens the scanner and nothing else:
// the admin console can kill codes and purge the party, and whoever is on
// the door that night does not need either. Signed over a different string
// from the admin cookie, so one can never be passed off as the other.
const DOOR_COOKIE = 'hl_door';
const DOOR_HOURS = 24;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET env var is not set');
  return s;
}

function sign(exp: string): string {
  return createHmac('sha256', secret()).update(exp).digest('hex');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(password: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  return same(password, expected);
}

// ── the door password ────────────────────────────────────────────────
// Where it comes from, first match wins:
//   1. one set in /admin (stored hashed, in door_access)
//   2. the DOOR_PASSWORD env var
// The admin password always opens the door as well, so the door is never
// locked out by a password nobody remembers setting.

export type DoorPasswordSource = 'admin' | 'env' | 'none';

/** scrypt, salted: what /admin stores. Never the password itself. */
function hashDoorPassword(password: string, salt = randomBytes(16).toString('hex')): string {
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString('hex')}`;
}

function matchesHash(password: string, stored: string): boolean {
  const [kind, salt, hex] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hex) return false;
  return same(hashDoorPassword(password, salt), stored);
}

async function storedDoorHash(): Promise<{ hash: string; changedAt: string } | null> {
  const rows = await q(`SELECT pass_hash, changed_at::text AS changed_at FROM door_access WHERE id = 1`);
  return rows.length ? { hash: String(rows[0].pass_hash), changedAt: String(rows[0].changed_at) } : null;
}

/** Which door password is in force, for /admin. Never the password. */
export async function doorPasswordStatus(): Promise<{ source: DoorPasswordSource; changedAt: string | null }> {
  const stored = await storedDoorHash();
  if (stored) return { source: 'admin', changedAt: stored.changedAt };
  return { source: process.env.DOOR_PASSWORD ? 'env' : 'none', changedAt: null };
}

export type SetDoorPassword = { ok: true } | { ok: false; reason: 'short' | 'long' | 'admin' };

/** Set (or replace) the door password from /admin. Door phones logged in
 *  with the old one are logged out: their cookies were signed against it. */
export async function setDoorPassword(password: string): Promise<SetDoorPassword> {
  const p = password.trim();
  if (p.length < 4) return { ok: false, reason: 'short' };
  if (p.length > 100) return { ok: false, reason: 'long' };
  // The point of a door password is that it cannot open /admin.
  if (checkPassword(p)) return { ok: false, reason: 'admin' };
  await q(
    `INSERT INTO door_access (id, pass_hash, changed_at) VALUES (1, $1, now())
     ON CONFLICT (id) DO UPDATE SET pass_hash = EXCLUDED.pass_hash, changed_at = now()`,
    [hashDoorPassword(p)]
  );
  return { ok: true };
}

/** Back to DOOR_PASSWORD (or the admin password alone). Logs door phones out. */
export async function clearDoorPassword(): Promise<void> {
  await q(`DELETE FROM door_access WHERE id = 1`);
}

/**
 * The door login: the password set in /admin, else DOOR_PASSWORD, so the
 * organiser can hand the door one that cannot open /admin; the admin
 * password works too. Surrounding spaces are forgiven, as /admin trims them.
 */
export async function checkDoorPassword(password: string): Promise<boolean> {
  const p = password.trim();
  if (checkPassword(password)) return true;
  if (!p) return false;
  const stored = await storedDoorHash();
  if (stored) return matchesHash(p, stored.hash);
  const env = process.env.DOOR_PASSWORD;
  return !!env && same(p, env);
}

/**
 * What a door cookie is signed against besides its expiry: the password in
 * force. Change the password and every door cookie made under the old one
 * stops verifying, so a phone that walked off is locked out. Only ever an
 * HMAC input: it never leaves the server.
 */
async function doorEpoch(): Promise<string> {
  const stored = await storedDoorHash();
  if (stored) return `admin:${stored.hash}`;
  const env = process.env.DOOR_PASSWORD;
  return env ? `env:${createHash('sha256').update(env).digest('hex')}` : 'none';
}

function cookie(name: string, value: string, hours: number): string {
  const attrs = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${hours * 3600}`,
  ];
  if (process.env.NODE_ENV === 'production') attrs.push('Secure');
  return attrs.join('; ');
}

/** Value + attributes for the session cookie after a successful login. */
export function sessionCookie(): string {
  const exp = String(Date.now() + SESSION_HOURS * 3600 * 1000);
  return cookie(COOKIE_NAME, `${exp}.${sign(exp)}`, SESSION_HOURS);
}

/** The door's cookie: one night long, signed apart from the admin one, and
 *  against the door password in force (see doorEpoch). */
export async function doorCookie(): Promise<string> {
  const exp = String(Date.now() + DOOR_HOURS * 3600 * 1000);
  const epoch = await doorEpoch();
  return cookie(DOOR_COOKIE, `${exp}.${sign(`door.${exp}.${epoch}`)}`, DOOR_HOURS);
}

function readSigned(req: Request, name: string, signed: (exp: string) => string): boolean {
  const cookies = req.headers.get('cookie') ?? '';
  const match = cookies.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (!match) return false;
  const [exp, sig] = match[1].split('.');
  if (!exp || !sig) return false;
  if (Number(exp) < Date.now()) return false;
  return same(sign(signed(exp)), sig);
}

export function isAuthed(req: Request): boolean {
  return readSigned(req, COOKIE_NAME, (exp) => exp);
}

/** Door staff, or the organiser: admin can always work the door. */
export async function isDoorAuthed(req: Request): Promise<boolean> {
  if (isAuthed(req)) return true;
  if (!/(?:^|;\s*)hl_door=/.test(req.headers.get('cookie') ?? '')) return false;
  const epoch = await doorEpoch();
  return readSigned(req, DOOR_COOKIE, (exp) => `door.${exp}.${epoch}`);
}
