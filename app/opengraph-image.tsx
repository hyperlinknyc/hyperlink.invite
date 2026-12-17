import { ImageResponse } from 'next/og';
import { DEFAULTS } from '@/lib/defaults';
import { getSettings } from '@/lib/settings';

/**
 * The link preview card.
 *
 * This is the single highest-leverage thing on the whole invite flow. The
 * message arrives as a bare link plus a six-character code, which is the exact
 * shape of a phishing text — and with no og:image, iMessage renders an empty
 * grey rectangle, which makes it look worse. Most people decide whether to tap
 * from this card alone, before they ever reach the terminal.
 *
 * So the card does the reassuring that the terminal deliberately refuses to do:
 * it shows the mark, says the word "party" in plain language, and names the
 * neighbourhood. The date and the address are still withheld — that is the
 * payoff for actually opening the link, and it stays intact.
 */
/* Node runtime, not edge: this now reads the settings row, and lib/db falls
   back to PGlite when DATABASE_URL is unset, which will not bundle for edge.
   force-dynamic because the card has to follow the admin console — a cached
   build-time render is exactly how it came to be advertising the wrong
   neighbourhood. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const alt = 'HYPERLINK — an invite-only party';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image() {
  const green = '#3ee63e';
  const text = '#e6e6e3';
  const dim = '#82827e';

  /* The live settings, which is the whole point of this change — DEFAULTS is
     a seed used once at database creation and is wrong the moment anything is
     edited in /admin. Falling back to it only if the lookup actually fails:
     a stale card still beats a missing one, because with no og:image iMessage
     renders a bare grey rectangle. */
  let hood = DEFAULTS.hood;
  try {
    const s = await getSettings();
    if (s.hood) hood = s.hood;
  } catch {
    // Keep the seed value.
  }

  /* No headcount: the capacity is only ever shown beside a low spots-left
     count (see spotsLeftShown in app/cards.ts), and this card is fetched
     whenever. The neighbourhood alone. */
  const detail = hood.toUpperCase();
  /* The hood is free text in the admin console, so it can be anything from
     "BUSHWICK" to "BUSHWICK, BROOKLYN (NEAR THE MORGAN L)". Step the type
     down rather than let a long one run off the 1200px card. */
  const detailSize = detail.length > 46 ? 18 : detail.length > 38 ? 20 : 23;
  const detailTracking = detail.length > 46 ? 1.5 : 3;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#08090b',
          fontFamily: 'monospace',
          position: 'relative',
        }}
      >
        {/* The chain mark, using the exact paths from components/Logo.tsx.
            Built from two plain rounded rects it came out looking like a pair
            of spectacles — the links have to be OPEN toward the middle and
            bridged, which is what these paths do. */}
        <svg width={318} height={191} viewBox="0 0 200 120" fill="none" style={{ marginBottom: 26 }}>
          <g stroke={green} strokeWidth={14} strokeLinecap="butt" strokeLinejoin="round">
            <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86" />
            <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114" />
            <path d="M79 60 H121" />
          </g>
        </svg>

        <div
          style={{
            display: 'flex',
            fontSize: 64,
            letterSpacing: 15,
            color: text,
            fontWeight: 700,
          }}
        >
          HYPERLINK
        </div>

        {/* "An invite-only party. You've been invited." said the same thing
            twice. The card only has to do one job — establish that this is a
            real party and not a credential page — so it states that once and
            gets out of the way. */}
        <div style={{ display: 'flex', fontSize: 30, color: text, marginTop: 20 }}>
          An invite-only party.
        </div>

        <div
          style={{
            display: 'flex',
            fontSize: detailSize,
            color: dim,
            marginTop: 14,
            letterSpacing: detailTracking,
          }}
        >
          {detail}
        </div>

        <div
          style={{
            display: 'flex',
            position: 'absolute',
            bottom: 34,
            fontSize: 21,
            color: dim,
            letterSpacing: 4,
          }}
        >
          ONE CODE · ONE PERSON · ONE USE
        </div>
      </div>
    ),
    size
  );
}
