// ── Instagram handles ────────────────────────────────────────────────
// Pure, so the terminal and the server agree on what counts as a handle.
//
// Guests type these every way there is: with the @, without it, as a pasted
// profile link, with a trailing slash or a share-sheet query string. All of
// those name one account, so they are folded to the bare lowercase handle the
// follow request will show — that is what gets matched against the list.

/** Instagram's own rule: letters, digits, periods and underscores, 30 max. */
const HANDLE = /^[a-z0-9._]{1,30}$/;

/**
 * The bare handle (no @), or null when what was typed cannot be one.
 *
 * Lenient on the wrapping, strict on the name itself: a URL or an @ is
 * unwrapped, but a space or a character Instagram does not allow is refused
 * rather than guessed at, because a wrong handle matches nobody's request.
 */
export function normalizeInstagram(raw: string): string | null {
  let s = String(raw ?? '').trim();
  // A pasted profile link: instagram.com/name, with or without the scheme,
  // www., a trailing slash or a ?igsh= share suffix.
  const url = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([^/?#\s]+)/i);
  if (url) s = url[1];
  s = s.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase();
  if (!HANDLE.test(s)) return null;
  // All dots or underscores is not an account anyone can hold.
  if (!/[a-z0-9]/.test(s)) return null;
  return s;
}

/** How a handle is shown: always with its @. */
export const atHandle = (h: string) => `@${h}`;
