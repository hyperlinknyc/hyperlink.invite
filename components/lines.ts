import type { ChainColor } from '@/lib/config';

// One visual line of terminal output, built from spans so parts of a line
// can be links or tappable [ACTIONS]. Kept free of React so the copy can be
// built and tested outside the browser.
export type Span = { t: string; href?: string; act?: string; cls?: string };

/**
 * The guest's ticket, as /api/pass returns it: drawn as a block — the QR the
 * door scans, and the ways to keep it — rather than as text.
 */
export type TicketView = {
  /** The QR code, as an SVG document. */
  qr: string;
  /** Signed reference for the image and wallet links (lib/door ticketRef). */
  ref: string;
  /** The chain's colour, for the ring round the code. */
  hex: string;
  demo: boolean;
  wallet: { apple: boolean; google: boolean };
  /** Already in Apple Wallet on a phone, as Wallet reported it. */
  appleAdded?: boolean;
};
/** `logo: true` renders the mark instead of text. It lands with the rest of
 *  its card and plays its own animation. */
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
  /** Not text: the ticket block. Like the logo, it has no characters, so it
   *  appears at once. */
  ticket?: TicketView;
  /** Not a line: hold here until this resolves. Tapping does not cut it short
   *  — it is the logo's moment, and the label must not land before it ends. */
  wait?: Promise<void>;
  /** Typed out a letter at a time, where everything else on a card lands at
   *  once. Kept for what the node is doing right now (CHECKING ...): typing
   *  there says it is working. See `working`. */
  typed?: boolean;
  /** A story beat: hold this many ms once the line is on screen, before the
   *  rest of the card comes in. Tapping cuts it short. */
  pause?: number;
  /** Set by the typewriter, never by the copy: a serial for a line it brought
   *  in, so the line mounts fresh (and its phosphor flash plays) even where
   *  an earlier line stood in the same place. */
  fresh?: number;
};

export const L = (t: string, cls?: string): Line => ({ spans: [{ t }], cls });
/** A status line, typed out: what the node is doing at this moment. */
export const working = (t: string): Line => ({ spans: [{ t }], cls: 'dim', typed: true });
/** The pause at a story beat — the one or two places a card holds its breath. */
export const BEAT_MS = 400;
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
