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
/** Production pack-7f73f3ec ends here. Newer packs append after it. */
export const HOOK_END = VOCAL_AT + VOCAL_S;
const BEAT_S = BAR_S / 4;
// Each accent is two beats and ends on a downbeat, like the fill above.
// Rules: percussion from the end of bar 79. Name: the synth pickup from
// the end of bar 15.
export const LIFT_AT = HOOK_END;
export const SWELL_AT = LIFT_AT + FILL_S;
// Isolated vocal hit on bar 23 (0:43.03), half a beat after the downbeat.
// Stored from that downbeat so it keeps its place in the bar.
export const ADLIB_BAR = 23;
export const ADLIB_AT = SWELL_AT + FILL_S;
export const ADLIB_S = 1.5 * BEAT_S;
// The calendar card: the last eight bars of the melatonin build, ending
// where the dialogue begins at bar 54.
export const LEAD_BAR = 46;
export const LEADIN_AT = ADLIB_AT + ADLIB_S;
export const LEADIN_S = 8 * BAR_S;
// After the sixteen drop bars, the rest of the song through the last
// sample of the stems (2:38.700). The quarter beat before PLAY_AT holds
// the same audio as the end of the drop, so the join can be crossfaded.
export const SONG_S = 158.7;
export const PLAY_FROM_BAR = 72;
export const SEAM_S = BEAT_S / 4;
export const PLAY_AT = LEADIN_AT + LEADIN_S + SEAM_S;
export const PLAY_S = SONG_S - (SLAM_S + PLAY_FROM_BAR * BAR_S);
export const PACK_END = PLAY_AT + PLAY_S;
