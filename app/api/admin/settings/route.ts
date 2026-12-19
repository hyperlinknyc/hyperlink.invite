import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { getSettings, updateSettings } from '@/lib/settings';
import { afterSettingsSaved, soon } from '@/lib/walletUpdates';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const before = await getSettings();
  const res = await updateSettings(body ?? {});
  if (!res.ok) return NextResponse.json(res, { status: 400 });
  const settings = await getSettings();
  // Passes in Wallet show the date, time and place: they follow, with an alert.
  soon(() => afterSettingsSaved(before, settings));
  return NextResponse.json({ ok: true, settings });
}
