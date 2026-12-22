// What counts as an address, in one place: the contact card, the card form
// and the routes that save one all ask here.
//
// Shape only. Whether mail actually arrives is the real test, and refusing an
// unusual but valid address at the prompt costs more than accepting one that
// bounces — a bounce is visible in Resend, a refused guest just leaves.
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Trimmed and lowercased, the way it is stored. */
export function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isEmailAddress(email: string): boolean {
  return EMAIL_SHAPE.test(email) && email.length <= 254;
}
