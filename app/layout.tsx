import type { Metadata, Viewport } from 'next';
import { Geist_Mono } from 'next/font/google';
import './globals.css';
import { DEFAULTS } from '@/lib/defaults';
import { getSettings } from '@/lib/settings';

/**
 * The share card is what people judge the link by. 'ENTER ACCESS CODE' as the
 * description, with no image, reads as a credential-harvesting page — which is
 * the opposite of the intended effect and the main reason an invite goes
 * unopened. The title and description here say plainly what the link is; the
 * terminal on the other side can stay as cold as it likes.
 *
 * Still noindex: unlisted, just not unexplained.
 */
/* Resolved from the deployment, never hardcoded. hyperlink.nyc does NOT serve
   this app — it points at the Studio Hyperlink site — so pinning metadataBase
   there made og:image resolve to a 404 and the share card silently vanished,
   which is the exact failure the card exists to prevent. */
/* A monospace drawn for screens: even widths, open counters, uppercase that
   stays legible small. Self-hosted by next/font, so no request leaves for a
   font host at runtime. The system monospaces stay behind it as fallbacks. */
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

const SITE =
  process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000';

/* The neighbourhood was hardcoded here and in the card, so moving the party
   changed /admin and nothing a recipient could see. Both now read the
   settings row. Parenthetical asides ("(NEAR THE MORGAN L)") are dropped —
   they earn their place on the card, not mid-sentence in a description. */
function placeName(hood: string): string {
  return hood
    .replace(/\s*\(.*$/, '')
    .trim()
    .toLowerCase()
    .replace(/(^|[\s,/-])([a-z])/g, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
}

/* Without this the page prerenders at build time and freezes the description
   with whatever the settings row said when it was deployed — the same class
   of bug as the hardcoded neighbourhood, just with a longer fuse: the card
   image would follow /admin while the description quietly did not. The route
   is a terminal that fetches its own state anyway, so there is no static
   render worth keeping. */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  let hood = DEFAULTS.hood;
  try {
    const s = await getSettings();
    if (s.hood) hood = s.hood;
  } catch {
    // Seed value. A slightly stale description beats no page.
  }
  const place = placeName(hood);
  const title = 'HYPERLINK — you’re invited';
  const description = `An invite-only party in ${place}. Someone used their one invitation on you. Tap to open it.`;

  return {
    metadataBase: new URL(SITE),
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      type: 'website',
      siteName: 'HYPERLINK',
      title,
      description,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: `An invite-only party in ${place}. Tap to open your invitation.`,
    },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: '#030904',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={mono.variable}>
      <body>{children}</body>
    </html>
  );
}
