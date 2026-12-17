import type { ChainColor } from '@/lib/config';

// One visual line of terminal output, built from spans so parts of a line
// can be links or tappable [ACTIONS]. Kept free of React so the copy can be
// built and tested outside the browser.
export type Span = { t: string; href?: string; act?: string; cls?: string };
/** `logo: true` renders the mark instead of text — it has no characters, so
 *  it appears at once and takes the paragraph beat that follows a blank. */
export type Line = {
  spans: Span[];
  cls?: string;
  logo?: boolean;
  /** Logo only: the chain colour it settles on, and whether it travels there
   *  from the brand green or simply starts there. */
  chain?: ChainColor;
  animate?: boolean;
  /** Logo only: ms it holds the brand green before it moves. */
  hold?: number;
  /** Logo only: play the power-on flash-and-glitch as it appears. */
  glitch?: boolean;
  /** Logo only: called once it has reached the chain colour. */
  onSettled?: () => void;
  /** Inline colour for the whole line. Only the chain label uses it. */
  color?: string;
  /** Not a line: hold here until this resolves. Tapping does not cut it short
   *  — it is the logo's moment, and the label must not land before it ends. */
  wait?: Promise<void>;
};

export const L = (t: string, cls?: string): Line => ({ spans: [{ t }], cls });
export const BLANK: Line = { spans: [{ t: '' }] };
export const LOGO: Line = { spans: [{ t: '' }], logo: true };
export const GLITCH_LOGO: Line = { spans: [{ t: '' }], logo: true, glitch: true };

/** Where a first-time guest is in the flow: step n of total. */
export type Progress = { step: number; total: number };

/**
 * The guest's place in their chain, pinned above the step strip on a first
 * visit: the people above them, them, and the people they get to bring.
 * Uncoloured until the chain's colour is revealed on the last cards, so the
 * bar never gives it away early.
 */
export type ChainBar = {
  /** Up to two people above them, nearest last, by first name and seat. */
  above: { name: string; position: number }[];
  /** The chain runs on above those two. */
  more: boolean;
  /** Their own seat number, once they have accepted. */
  you: number | null;
  /** When their code lapses, in Date.now() terms. Null once they are in,
   *  and for a seed, which never lapses. */
  deadline: number | null;
  /** One per invitation they get: who it is addressed to, or null while it
   *  is still theirs to pick. Empty for the final seat. */
  picks: (string | null)[];
  /** Spots left, or null while there are too many to say (spotsLeftShown).
   *  The capacity is shown only beside it, never alone. */
  open: number | null;
  capacity: number;
  /** Their chain's colour, once revealed. */
  lit: ChainColor | null;
};

/** The plain text of a line, for tests and measuring. */
export const lineText = (l: Line): string => l.spans.map((s) => s.t).join('');
