// Seconds into the mobile edit made by scripts/cut-music.ts. At 44.1 kHz
// every beat is exactly 19,600 samples; don't round the cuts to milliseconds.
export const BAR_S = 240 / 135;
export const SLAM_S = 1.92;
export const BED_S = 8 * BAR_S;
export const FILL_S = BAR_S / 2;
export const RISE_S = 2 * BAR_S;
export const BUILD_S = 2 * BAR_S;
export const FILL_AT = 3 * BED_S;
export const RISE_AT = FILL_AT + FILL_S;
// Skip the 1.92s pickup in existing packs. The dialogue starts at bar six
// of the original vocal; the following drop stays at the same sample.
export const QUESTION_AT = RISE_AT + RISE_S + SLAM_S;
export const DROP_AT = QUESTION_AT + BUILD_S;
export const END_AT = DROP_AT + 16 * BAR_S;
// Keep the checkout layout (bar 31 stored, bars 32–39 played). The
// receipt jumps to the last two “melatonin” bars before the dialogue.
const SALE_BAR = 31;
export const SALE_LEAD_S = (40 - SALE_BAR) * BAR_S;
export const HOOK_S = 2 * BAR_S;
// Checkout opens on the downbeat of bar 32. The sung “melatonin”
// starts one count later, on count 2 of the receipt loop.
export const HOOK_PHRASE_S = BAR_S / 4;
export const VOCAL_S = SALE_LEAD_S + HOOK_S;
// The next line picks up before bar 54. Keep the last half beat
// instrumental, fading the vocal out just after the final syllable.
export const HOOK_FADE_S = 0.03;
export const VOCAL_CUTS = [
  { bar: SALE_BAR, at: 0, end: SALE_LEAD_S, instrumentalTail: 0 },
  { bar: 52, at: SALE_LEAD_S, end: VOCAL_S, instrumentalTail: BAR_S / 8 },
] as const;
export const VOCAL_AT = END_AT;
export const PACK_END = VOCAL_AT + VOCAL_S;
