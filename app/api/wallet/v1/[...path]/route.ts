import { applePassFor, PKPASS_HEADERS } from '@/lib/applePassFile';
import { doorLookup } from '@/lib/door';
import { appleWalletConfigured } from '@/lib/wallet';
import { changedSince, sweepAddressDrop } from '@/lib/walletUpdates';
import {
  isDeviceId,
  passAuthorized,
  passSerial,
  registerPass,
  tokenOfSerial,
  unregisterPass,
} from '@/lib/walletService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Apple Wallet's web service (lib/walletService.ts): the phone reports a pass
 * added or deleted here, and fetches a fresh copy when it refreshes one.
 * Nobody but Wallet calls these.
 */
type Ctx = { params: Promise<{ path: string[] }> };

const empty = (status: number) => new Response(null, { status });

/** The pass a devices/…/registrations/:type/:serial path names, checked. */
function passFrom(req: Request, passType: string, serial: string): { token: string } | Response {
  if (!appleWalletConfigured() || passType !== process.env.APPLE_PASS_TYPE_ID) return empty(404);
  const token = tokenOfSerial(serial);
  if (!token) return empty(404);
  if (!passAuthorized(req, serial)) return empty(401);
  return { token };
}

export async function POST(req: Request, { params }: Ctx) {
  const path = (await params).path;

  // Wallet's own error reports. Worth reading when a pass misbehaves.
  if (path.length === 1 && path[0] === 'log') {
    const body = await req.json().catch(() => ({}));
    const logs = Array.isArray(body?.logs) ? body.logs.slice(0, 20).map((l: unknown) => String(l).slice(0, 500)) : [];
    if (logs.length) console.warn('apple wallet log', logs);
    return empty(200);
  }

  // Added to Wallet on a phone.
  if (path.length === 5 && path[0] === 'devices' && path[2] === 'registrations') {
    const [, device, , passType, serial] = path;
    if (!isDeviceId(device)) return empty(400);
    const pass = passFrom(req, passType, serial);
    if (pass instanceof Response) return pass;
    const body = await req.json().catch(() => ({}));
    const r = await registerPass(pass.token, device, body?.pushToken);
    return empty(r === 'created' ? 201 : r === 'exists' ? 200 : 404);
  }

  return empty(404);
}

export async function DELETE(req: Request, { params }: Ctx) {
  const path = (await params).path;
  // Deleted from Wallet on a phone.
  if (path.length === 5 && path[0] === 'devices' && path[2] === 'registrations') {
    const [, device, , passType, serial] = path;
    if (!isDeviceId(device)) return empty(400);
    const pass = passFrom(req, passType, serial);
    if (pass instanceof Response) return pass;
    await unregisterPass(pass.token, device);
    return empty(200);
  }
  return empty(404);
}

export async function GET(req: Request, { params }: Ctx) {
  const path = (await params).path;

  // Which of this phone's passes changed since it last asked (after a push,
  // lib/walletUpdates.ts). Wallet sends back the lastUpdated it was given.
  if (path.length === 4 && path[0] === 'devices' && path[2] === 'registrations') {
    const [, device, , passType] = path;
    if (!isDeviceId(device)) return empty(400);
    if (!appleWalletConfigured() || passType !== process.env.APPLE_PASS_TYPE_ID) return empty(404);
    sweepAddressDrop();
    const changed = await changedSince(device, new URL(req.url).searchParams.get('passesUpdatedSince'));
    return changed ? Response.json(changed) : empty(204);
  }

  // The pass itself, freshly made: what Wallet shows after a pull to refresh.
  if (path.length === 3 && path[0] === 'passes') {
    const [, passType, serial] = path;
    const pass = passFrom(req, passType, serial);
    if (pass instanceof Response) return pass;
    // A removed guest still gets their pass, voided and without the address
    // (applePassJson): a 404 would leave the old one, address and all, on
    // their phone. An unpaid seat never had one to update.
    const guest = await doorLookup(pass.token);
    if (!guest || guest.ticket === 'unpaid' || passSerial(guest.token, guest.demo) !== serial) return empty(404);
    try {
      const file = await applePassFor(guest, new URL(req.url).origin);
      return new Response(new Uint8Array(file), {
        headers: { ...PKPASS_HEADERS, 'Last-Modified': new Date().toUTCString() },
      });
    } catch (e) {
      console.error('apple pass refresh failed', e);
      return empty(500);
    }
  }

  return empty(404);
}
