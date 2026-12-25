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
// Distinct post-payment loop, appended after the drop edit. Bar 31 is the
// 0:57.031 vocal build; eight bars stay clear of the later Why/drop payoff.
export const VOCAL_BAR = 31;
export const VOCAL_S = 8 * BAR_S;
export const VOCAL_AT = END_AT;
export const PACK_END = VOCAL_AT + VOCAL_S;
