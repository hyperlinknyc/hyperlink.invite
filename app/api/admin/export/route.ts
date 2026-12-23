import { isAuthed } from '@/lib/adminAuth';
import { allCodes } from '@/lib/invites';
import { WORLD_LIVE } from '@/lib/defaults';
import { tierNames } from '@/lib/tiers';
import { indexChain, inviterOf } from '@/lib/chainView';

import { GUEST_LIST } from '@/lib/guestPass';

export const dynamic = 'force-dynamic';

function csvField(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: Request) {
  if (!isAuthed(req)) return new Response('unauthorized', { status: 401 });
  // Live world only — a demo run must never end up on the door list.
  const [codes, tiers] = await Promise.all([allCodes(WORLD_LIVE), tierNames()]);
  const chain = indexChain(codes);
  // Sorted so the door list reads top-to-bottom in arrival order.
  // chain_color sits beside the name: it is the wristband the door hands out.
  // invited_by is the person whose invitation this was, by name and seat
  // (blank for a seed); invite_number is which of theirs; invited_as is the
  // first name they addressed it to. issuer_id stays for joins, but it is a
  // row number, not something a person can read.
  const header =
    'position,name,chain_color,invited_by,invited_by_position,invite_number,invited_as,email,instagram,ticket_status,ticket_tier,ticket_amount,camera,card_fee,checked_in_at,phone,code,status,declined_reason,sms_status,depth,issuer_id,created_at,decided_at';
  const ordered = [...codes].sort((a, b) => {
    // Accepted guests first, in arrival order; everything else after.
    if (a.position != null && b.position != null) return a.position - b.position;
    if (a.position != null) return -1;
    if (b.position != null) return 1;
    return a.id - b.id;
  });
  const lines = ordered.map((c) => {
    const by = inviterOf(chain, c);
    return [
      c.position,
      c.guest_name,
      c.chain_color,
      by?.guest_name ?? '',
      by?.position ?? '',
      c.slot,
      c.invited_name,
      c.email,
      // NONE for a guest who chose to go without; blank means never asked.
      c.instagram ? `@${c.instagram}` : c.no_instagram ? 'NONE' : '',
      c.ticket_status,
      c.guest_pass ? GUEST_LIST : c.ticket_tier_id != null ? tiers.get(c.ticket_tier_id) ?? '' : '',
      c.ticket_amount != null ? (c.ticket_amount / 100).toFixed(2) : '',
      // What they paid for a disposable camera; blank for none. Kept apart
      // from ticket_amount so the ticket column still sums to the door take.
      c.camera_amount != null ? (c.camera_amount / 100).toFixed(2) : '',
      // What they paid on top to cover Stripe's fee; blank for none. Not
      // takings: it went to Stripe.
      c.card_fee != null ? (c.card_fee / 100).toFixed(2) : '',
      // When the door scanner let them in; blank for not yet.
      c.checked_in_at ?? '',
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
      .join(',');
  });
  return new Response([header, ...lines].join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="hyperlink-guests.csv"',
    },
  });
}
