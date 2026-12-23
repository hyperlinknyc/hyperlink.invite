import { NextResponse } from 'next/server';
import { GET as sweep } from '@/app/api/status/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Once a day (vercel.json), the same sweeps a visit runs, so reminders and
 * expiries go out on a quiet day. Vercel calls a deployment's own address,
 * so links in mail are built on the production domain instead.
 */
export async function GET(req: Request) {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = domain ? `https://${domain}` : new URL(req.url).origin;
  await sweep(new Request(`${origin}/api/status`));
  return NextResponse.json({ ok: true });
}
