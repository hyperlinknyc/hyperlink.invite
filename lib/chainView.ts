// ── The invite chain, as admin reads it ──────────────────────────────
// Who invited whom, which invitations belong to whom, and how to find
// anyone in it. Pure functions over the rows admin already has: no
// database, so the admin page (a client component) and the CSV export
// (a route) read the chain the same way.
//
// One code is two things at once. Until it is accepted it is an
// invitation: one of its issuer's slots, addressed to a first name. Once
// accepted it is also a person — the guest on the door list — and the
// codes it issues are that person's invitations. The tree used to print
// both as the same row, code first, which is why the chain was hard to
// follow. Everything here exists to say which of the two a row is.

/** What the chain view reads from a code. Both CodeRow types satisfy it. */
export type ChainCode = {
  id: number;
  code: string;
  status: 'unused' | 'accepted' | 'declined' | 'dead';
  issuer_id: number | null;
  /** Which of its issuer's invitations this is (1..n). Null for a seed. */
  slot: number | null;
  position: number | null;
  guest_name: string | null;
  /** The first name the inviter addressed it to. */
  invited_name: string | null;
  chain_color: string | null;
  /** 'expired' for an invitation nobody opened in time; null for a real no. */
  declined_reason?: string | null;
  instagram?: string | null;
  guest_phone?: string | null;
  invitee_phone?: string | null;
};

export type ChainIndex<T extends ChainCode> = {
  byId: Map<number, T>;
  /** Codes issued by each code, by slot and then age, so a declined
   *  invitation sits directly above the one that replaced it. Seeds are
   *  under `null`. */
  kids: Map<number | null, T[]>;
};

/**
 * A row is a person once someone has taken its seat: accepted, or removed by
 * the admin afterwards (a dead code with a name on it). Everything else is an
 * invitation still waiting, turned down, or killed before anyone used it.
 */
export function isPerson(c: ChainCode): boolean {
  return c.status === 'accepted' || (c.status === 'dead' && !!c.guest_name);
}

export function indexChain<T extends ChainCode>(codes: readonly T[]): ChainIndex<T> {
  const byId = new Map(codes.map((c) => [c.id, c]));
  const kids = new Map<number | null, T[]>();
  for (const c of codes) {
    // An issuer outside this list (another world, or a partial list) would
    // strand the code: show it as a root rather than lose it.
    const k = c.issuer_id != null && byId.has(c.issuer_id) ? c.issuer_id : null;
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(c);
  }
  for (const list of kids.values()) {
    list.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0) || a.id - b.id);
  }
  return { byId, kids };
}

/** The code this one was issued by, or null for a seed. */
export function inviterOf<T extends ChainCode>(idx: ChainIndex<T>, c: ChainCode): T | null {
  return c.issuer_id != null ? idx.byId.get(c.issuer_id) ?? null : null;
}

/** Every code from the seed down to this one, both ends included. */
export function lineage<T extends ChainCode>(idx: ChainIndex<T>, c: T): T[] {
  const out: T[] = [c];
  const seen = new Set([c.id]);
  let n = inviterOf(idx, c);
  // `seen` guards a malformed cycle; the schema cannot make one, but a loop
  // here would hang the admin page.
  while (n && !seen.has(n.id)) {
    out.unshift(n);
    seen.add(n.id);
    n = inviterOf(idx, n);
  }
  return out;
}

/**
 * For a turned-down invitation: the code minted into the same slot after it,
 * if the inviter refilled it. Null while the slot is still free.
 */
export function replacementOf<T extends ChainCode>(idx: ChainIndex<T>, c: T): T | null {
  if (c.status !== 'declined' || c.issuer_id == null) return null;
  const sibs = idx.kids.get(c.issuer_id) ?? [];
  return sibs.find((s) => s.slot === c.slot && s.id > c.id) ?? null;
}

/**
 * A declined invitation whose slot nobody has refilled, held by someone still
 * at the party: the same rows as admin's FREE SLOTS, seen from the tree.
 */
export function isFreeSlot<T extends ChainCode>(idx: ChainIndex<T>, c: T): boolean {
  if (c.status !== 'declined') return false;
  const by = inviterOf(idx, c);
  if (!by || by.status !== 'accepted') return false;
  const sibs = idx.kids.get(c.issuer_id) ?? [];
  return !sibs.some((s) => s.slot === c.slot && (s.status === 'unused' || s.status === 'accepted'));
}

// ── words ────────────────────────────────────────────────────────────

const upper = (v: string | null | undefined) => (v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

/** The name on the list, upper case. */
export function personName(c: ChainCode): string {
  return upper(c.guest_name) || '(UNNAMED)';
}

/** "#04", or nothing for someone who never took a numbered seat. */
export function seatTag(c: ChainCode): string {
  return c.position != null ? `#${String(c.position).padStart(2, '0')}` : '';
}

/** "RYAN PARK #02": a person, with the seat number that tells two RYANs apart. */
export function whoTag(c: ChainCode): string {
  return [personName(c), seatTag(c)].filter(Boolean).join(' ');
}

/** "ALEX #01": first name and seat, short enough to sit on a phone row. */
export function shortTag(c: ChainCode): string {
  return [personName(c).split(' ')[0], seatTag(c)].filter(Boolean).join(' ');
}

/** "INVITE 2", or "SEED" for a code the host minted. */
export function inviteLabel(c: ChainCode): string {
  return c.issuer_id == null ? 'SEED' : `INVITE ${c.slot ?? '?'}`;
}

/** Who an invitation was meant for, upper case, or '' if nobody was named. */
export function invitedTo(c: ChainCode): string {
  return upper(c.invited_name);
}

/**
 * Where an invitation stands, in a word or two. An accepted code is a person
 * and is described by its name instead, so it has no state here.
 */
export function inviteState<T extends ChainCode>(idx: ChainIndex<T>, c: T): string {
  switch (c.status) {
    case 'unused':
      return 'OPEN';
    case 'accepted':
      return 'ACCEPTED';
    case 'declined': {
      const what = c.declined_reason === 'expired' ? 'EXPIRED' : 'DECLINED';
      if (replacementOf(idx, c)) return `${what} · REPLACED`;
      if (isFreeSlot(idx, c)) return `${what} · SLOT FREE`;
      return what;
    }
    case 'dead':
      return c.guest_name ? 'REMOVED' : 'KILLED';
  }
}

/**
 * One step of a trace, as it reads in a sentence: a person by name and seat,
 * an invitation by whose it is and who it was for.
 */
function step<T extends ChainCode>(idx: ChainIndex<T>, c: T): string {
  if (isPerson(c)) return whoTag(c) + (c.status === 'dead' ? ' (REMOVED)' : '');
  const to = invitedTo(c);
  return `${inviteLabel(c)}${to ? ` FOR ${to}` : ''} (${inviteState(idx, c)} · ${c.code})`;
}

/**
 * The whole line from the host to this code:
 * "SEED → ALEX STONE #01 → RYAN PARK #02 → INVITE 2 FOR JO (OPEN · 3QHXNU)".
 * Every person on it invited the next; an invitation can only be last.
 */
export function traceText<T extends ChainCode>(idx: ChainIndex<T>, c: T): string {
  const path = lineage(idx, c);
  const parts = path.map((n) => step(idx, n));
  // A seed someone accepted is already a person; say where it came from.
  if (path[0].issuer_id == null && isPerson(path[0])) parts.unshift('SEED');
  return parts.join(' → ');
}

/**
 * "ALEX STONE #01'S INVITE 1": the invitation a person came in on. A seed
 * came from the host.
 */
export function cameInOn<T extends ChainCode>(idx: ChainIndex<T>, c: T): string {
  const by = inviterOf(idx, c);
  if (!by) return 'A SEED FROM YOU';
  return `${whoTag(by)}'S ${inviteLabel(c)}`;
}

// ── finding someone ──────────────────────────────────────────────────

/**
 * What the admin typed, made comparable: a pasted share link is cut down to
 * its code, an @ is dropped from a handle, case and spacing stop mattering.
 */
export function normalizeQuery(raw: string): string {
  let s = raw.trim();
  const fromLink = /[?&]c=([A-Za-z0-9]+)/.exec(s);
  if (fromLink) s = fromLink[1];
  return s.replace(/^@/, '').replace(/\s+/g, ' ').toLowerCase();
}

/** Does this code answer to the query: its code, either name, handle, or phone? */
export function matches(c: ChainCode, query: string): boolean {
  const q = normalizeQuery(query);
  if (!q) return false;
  const text = [c.code, c.guest_name, c.invited_name, c.instagram]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());
  if (text.some((t) => t.includes(q))) return true;
  // Phones by digits only, and only for a query that is mostly digits, so
  // "4" in a name search does not drag in every number with a 4 in it.
  const digits = q.replace(/\D/g, '');
  if (digits.length >= 4 && digits.length >= q.replace(/[\s()+.-]/g, '').length) {
    return [c.guest_phone, c.invitee_phone].some((p) => (p ?? '').replace(/\D/g, '').includes(digits));
  }
  return false;
}

/**
 * The tree, cut down to a search: every match, everyone above it (so the line
 * back to the seed stays readable), and a matched person's own invitations
 * (so "whose links are these" is answered on the spot).
 */
export function findInChain<T extends ChainCode>(
  idx: ChainIndex<T>,
  query: string
): { hits: T[]; shown: Set<number> } {
  const hits = [...idx.byId.values()].filter((c) => matches(c, query));
  const shown = new Set<number>();
  for (const h of hits) {
    for (const n of lineage(idx, h)) shown.add(n.id);
    if (isPerson(h)) for (const k of idx.kids.get(h.id) ?? []) shown.add(k.id);
  }
  return { hits, shown };
}
