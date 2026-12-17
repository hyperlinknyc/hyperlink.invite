import { isAuthed } from '@/lib/adminAuth';
import { allCodes } from '@/lib/invites';
import { WORLD_LIVE } from '@/lib/defaults';
import { tierNames } from '@/lib/tiers';

export const dynamic = 'force-dynamic';

function csvField(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: Request) {
  if (!isAuthed(req)) return new Response('unauthorized', { status: 401 });
  // Live world only — a demo run must never end up on the door list.
  const [codes, tiers] = await Promise.all([allCodes(WORLD_LIVE), tierNames()]);
  // Sorted so the door list reads top-to-bottom in arrival order.
  // chain_color sits beside the name: it is the wristband the door hands out.
  const header =
    'position,name,chain_color,email,instagram,ticket_status,ticket_tier,ticket_amount,camera,phone,code,status,declined_reason,sms_status,depth,issuer_id,created_at,decided_at';
  const ordered = [...codes].sort((a, b) => {
    // Accepted guests first, in arrival order; everything else after.
    if (a.position != null && b.position != null) return a.position - b.position;
    if (a.position != null) return -1;
    if (b.position != null) return 1;
    return a.id - b.id;
  });
  const lines = ordered.map((c) =>
    [
      c.position,
      c.guest_name,
      c.chain_color,
      c.email,
      // NONE for a guest who chose to go without; blank means never asked.
      c.instagram ? `@${c.instagram}` : c.no_instagram ? 'NONE' : '',
      c.ticket_status,
      c.ticket_tier_id != null ? tiers.get(c.ticket_tier_id) ?? '' : '',
      c.ticket_amount != null ? (c.ticket_amount / 100).toFixed(2) : '',
      // What they paid for a disposable camera; blank for none. Kept apart
      // from ticket_amount so the ticket column still sums to the door take.
      c.camera_amount != null ? (c.camera_amount / 100).toFixed(2) : '',
      c.invitee_phone,
      c.code,
      c.status,
      c.declined_reason ?? '',
      c.sms_status,
      c.depth,
      c.issuer_id,
      c.created_at,
      c.decided_at,
    ]
      .map(csvField)
      .join(',')
  );
  return new Response([header, ...lines].join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="hyperlink-guests.csv"',
    },
  });
}
