import { getSettings } from '@/lib/settings';
import { buildIcs } from '@/lib/ical';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { codeInfo, hasNoInstagram } from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * The calendar file. Contains the date, hour and neighborhood — never the
 * street. Once ADDR DROP is set, it also carries an alert for the drop.
 *
 * With ?c=CODE it is made for one guest and carries their entry code, so the
 * reminder on their phone is also the way back in. Only an accepted code is
 * written in: anything else gets the plain file, which is what everyone got
 * before. Asking with a code counts against the rate limit like any other
 * code lookup, since a personalised answer says the code is a real seat.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const raw = url.searchParams.get('c');
  let code: string | undefined;
  let noInstagram = false;
  if (raw) {
    const c = normalizeCode(raw);
    if (isPlausibleCode(c) && !(await overLimit(clientIp(req)))) {
      const info = await codeInfo(c);
      if (info?.status === 'accepted') {
        code = c;
        noInstagram = await hasNoInstagram(c);
      }
    }
  }

  const s = await getSettings();
  const ics = buildIcs({
    edition: s.edition,
    hood: s.hood,
    cover: s.cover,
    bar: s.bar,
    igHandle: s.igHandle,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    code,
    link: code ? `${url.origin}/?c=${code}` : undefined,
    noInstagram,
    addressAt: s.addressAt,
  });
  if (!ics) return new Response('calendar not configured', { status: 404 });

  return new Response(ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="hyperlink.ics"',
      // Personal now, so never shared out of a cache.
      'Cache-Control': 'private, no-store',
    },
  });
}
