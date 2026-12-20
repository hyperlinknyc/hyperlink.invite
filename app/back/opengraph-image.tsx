import { ImageResponse } from 'next/og';

/**
 * The share card for /back: an invitation coming back to the person who
 * sent it. The mark, with an arrow turning back over it, and what to do —
 * the inviter decides from this card whether to bother opening the link,
 * and the one thing it has to say is that the invite is theirs to send on.
 *
 * Same frame as app/opengraph-image.tsx, so it reads as the same party.
 * No neighbourhood and no settings read: the inviter already knows where.
 */
export const runtime = 'nodejs';
export const alt = 'HYPERLINK — your invite came back. Send it to someone else.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  const green = '#3ee63e';
  const text = '#e6e6e3';
  const dim = '#82827e';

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
        {/* The chain mark (the paths from components/Logo.tsx), with an
            arrow arching back over it from right to left: the invitation
            going back up the chain. The arrow is drawn, not typed — the
            card's font has no arrows. */}
        <svg width={318} height={239} viewBox="0 0 200 150" fill="none" style={{ marginBottom: 22 }}>
          <g stroke={text} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M150 34 C 134 2, 66 2, 52 28" />
            <path d="M67 22 L52 28 L49 12" />
          </g>
          <g transform="translate(0 30)" stroke={green} strokeWidth={14} strokeLinecap="butt" strokeLinejoin="round">
            <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86" />
            <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114" />
            <path d="M79 60 H121" />
          </g>
        </svg>

        <div
          style={{
            display: 'flex',
            fontSize: 52,
            letterSpacing: 8,
            color: text,
            fontWeight: 700,
          }}
        >
          YOUR INVITE CAME BACK
        </div>

        <div style={{ display: 'flex', fontSize: 34, color: text, marginTop: 20 }}>
          Send it to someone else.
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
          HYPERLINK · IT’S YOURS TO GIVE AGAIN
        </div>
      </div>
    ),
    size
  );
}
