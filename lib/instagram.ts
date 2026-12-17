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
 * What people type when they have no account to give. Each one is a valid
 * handle by Instagram's rules, so the shape check let them through: a guest
 * typed `none`, it was read back as @NONE, and the list held a stranger's
 * account in place of a guest with no Instagram. Compared squashed, so
 * `n/a`, `N.A.` and `i don't have one` land on the same word.
 */
const NO_ACCOUNT = new Set([
  'none', 'no', 'nope', 'nah', 'na', 'n', 'x', 'nil', 'null', 'nothing',
  'idk', 'skip', 'pass', 'notapplicable',
  'noinsta', 'noig', 'noinstagram', 'nohandle', 'noaccount',
  'donthave', 'donthaveone', 'idonthave', 'idonthaveone', 'dont', 'idont',
  'donthaveinsta', 'donthaveig', 'donthaveinstagram', 'dontuseit', 'dontuseinsta',
  'notoninsta', 'notonig', 'notoninstagram', 'notonit', 'deleted', 'deletedit',
]);

/**
 * True when what was typed means "I have no Instagram" rather than naming
 * an account. The terminal answers it with the no-Instagram card instead of
 * an error, and the server refuses it as a handle.
 */
export function looksLikeNoInstagram(raw: string): boolean {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^@+/, '');
  if (!s) return false;
  // Spacing and punctuation only. Digits stay, so a real handle such as
  // no_ig_99 is not mistaken for a refusal.
  return NO_ACCOUNT.has(s.replace(/[\s'’"./_\-]/g, ''));
}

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
  // "none" is a refusal, not an account (see NO_ACCOUNT).
  if (looksLikeNoInstagram(s)) return null;
  return s;
}

/** How a handle is shown: always with its @. */
export const atHandle = (h: string) => `@${h}`;
