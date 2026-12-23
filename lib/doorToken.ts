// What the door and the ticket agree on, with nothing server-side in it, so
// the scanner page can read tickets in the browser — including with no
// signal — the same way the server does. lib/door.ts re-exports all of it.

/** 16 lowercase hex characters, as the column default makes them. */
const TOKEN = /^[a-f0-9]{16}$/;

export function isDoorToken(s: string): boolean {
  return TOKEN.test(s);
}

/** What the QR code says. Short, so the code stays coarse and quick to read
 *  off a cracked screen in a dark doorway. */
export function doorUrl(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/d/${token}`;
}

/**
 * The token out of whatever a scanner read: the ticket link on any host (a
 * pass made before the domain moved still carries the old one), or a bare
 * token typed in by hand. Null for anything else, so a stray QR code on a
 * flyer reads as "not a ticket" rather than as a lookup.
 */
export function tokenFromScan(text: string): string | null {
  const s = text.trim();
  const fromLink = /\/d\/([a-f0-9]{16})(?:[/?#]|$)/i.exec(s);
  const t = (fromLink ? fromLink[1] : s).toLowerCase();
  return TOKEN.test(t) ? t : null;
}

/**
 * Where a guest stands with their ticket, as the door needs to read it.
 *
 *   paid       paid for here, through the card form (or marked paid)
 *   unpaid     sold here and not paid: do not let them in on this ticket
 *   elsewhere  sold through TICKET URL on another site, which this one
 *              cannot see — check their receipt from that seller
 *   none       nothing is being sold
 */
export type DoorTicket = 'paid' | 'unpaid' | 'elsewhere' | 'none';

export type DoorGuest = {
  token: string;
  name: string;
  position: number | null;
  /** The wristband. Null only for a chain that never got a colour. */
  chain: { name: string; hex: string } | null;
  /** A sandbox ticket: never valid at the real door. */
  demo: boolean;
  ticket: DoorTicket;
  tier: string | null;
  /** In free on a guest list code: the note typed on the code in /admin (may
   *  be ''). Null for everyone else. */
  guestList: string | null;
  /** A disposable camera to hand over with the wristband. */
  camera: boolean;
  instagram: string | null;
  /** ISO time the door first scanned them in, or null. */
  checkedInAt: string | null;
  /** Taken off the list in /admin after accepting. Not to be let in. */
  removed: boolean;
};

// ── reading a ticket with no signal ──────────────────────────────────

export type ScanResult = 'in' | 'already' | 'removed' | 'unpaid' | 'unknown';

/**
 * A scan answered from the list kept on the phone, by the same rules as the
 * server's checkIn (lib/door.ts): removed and unpaid are refused and never
 * stamped; anyone else is in, or already in. The caller stamps the copy and
 * queues the scan, and the server has the last word once the signal is back.
 */
export function resolveLocal(
  list: readonly DoorGuest[],
  token: string
): { result: ScanResult; guest?: DoorGuest } {
  const guest = list.find((g) => g.token === token);
  if (!guest) return { result: 'unknown' };
  if (guest.removed) return { result: 'removed', guest };
  if (guest.ticket === 'unpaid') return { result: 'unpaid', guest };
  return { result: guest.checkedInAt ? 'already' : 'in', guest };
}

/** "GUEST LIST · DJ ALEX", or null for a guest who is not on it. */
export function guestListLabel(g: DoorGuest): string | null {
  // != null: a list saved on the phone before this field has none.
  if (g.guestList == null) return null;
  return g.guestList ? `GUEST LIST · ${g.guestList.toUpperCase()}` : 'GUEST LIST';
}

/**
 * Find a guest with nothing to scan: by any part of their name or handle, or
 * of the note on their guest list code, case and an @ ignored. Whole list on
 * the phone, so it works offline. People still on the list come before removed
 * ones; at most `limit`, except that "guest list" lists all of them.
 */
export function searchGuests(list: readonly DoorGuest[], query: string, limit = 8): DoorGuest[] {
  const q = query.trim().replace(/^@/, '').replace(/\s+/g, ' ').toLowerCase();
  if (q.length < 2) return [];
  const all = q.length >= 5 && ('guest list'.startsWith(q) || q === 'guestlist');
  const hit = (s: string | null | undefined) => (s ?? '').toLowerCase().includes(q);
  const found = list
    .filter((g) => hit(g.name) || hit(g.instagram) || hit(g.guestList) || (all && g.guestList != null))
    .sort((a, b) => Number(a.removed) - Number(b.removed) || a.name.localeCompare(b.name));
  return all ? found : found.slice(0, limit);
}

/** Who is in, of everyone with a real ticket: live, still on the list. */
export function doorCounts(list: readonly DoorGuest[]): {
  in: number;
  total: number;
  byColor: { name: string; hex: string; in: number; total: number }[];
  /** Disposable cameras: bought with a ticket, and handed over (the buyer is in). */
  cameras: { given: number; total: number };
} {
  const real = list.filter((g) => !g.demo && !g.removed);
  const colors = new Map<string, { name: string; hex: string; in: number; total: number }>();
  for (const g of real) {
    const k = g.chain?.name ?? '—';
    const c = colors.get(k) ?? { name: k, hex: g.chain?.hex ?? '#82827e', in: 0, total: 0 };
    c.total++;
    if (g.checkedInAt) c.in++;
    colors.set(k, c);
  }
  return {
    in: real.filter((g) => g.checkedInAt).length,
    total: real.length,
    byColor: [...colors.values()].sort((a, b) => b.total - a.total),
    cameras: {
      given: real.filter((g) => g.camera && g.checkedInAt).length,
      total: real.filter((g) => g.camera).length,
    },
  };
}
