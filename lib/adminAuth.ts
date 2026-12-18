import { createHmac, timingSafeEqual } from 'crypto';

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

/**
 * The door login. DOOR_PASSWORD when it is set, so the organiser can hand the
 * door a password that cannot open /admin; the admin password works too, so
 * the door is never locked out by an env var nobody set.
 */
export function checkDoorPassword(password: string): boolean {
  const door = process.env.DOOR_PASSWORD;
  if (door && same(password, door)) return true;
  return checkPassword(password);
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

/** The door's cookie: one night long, signed apart from the admin one. */
export function doorCookie(): string {
  const exp = String(Date.now() + DOOR_HOURS * 3600 * 1000);
  return cookie(DOOR_COOKIE, `${exp}.${sign(`door.${exp}`)}`, DOOR_HOURS);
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
export function isDoorAuthed(req: Request): boolean {
  return readSigned(req, DOOR_COOKIE, (exp) => `door.${exp}`) || isAuthed(req);
}
