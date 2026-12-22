import type { Metadata } from 'next';
import Home from '../page';

/**
 * The link in the text a guest who declined sends back to whoever invited
 * them (sendBackMessage in app/cards.ts).
 *
 * The same terminal as /, so the inviter who taps it lands on their own
 * board, where the freed slot is waiting as a new code. It has its own
 * address only so it can have its own share card: the preview is the first
 * thing the inviter reads, and the ordinary one says "you're invited" —
 * the wrong news. This one says the invite came back and what to do with it.
 *
 * Nothing on it says who declined, or anything else about the chain: the
 * text it arrives in is from them, and says the rest.
 */
export const dynamic = 'force-dynamic';

/* iMessage shows the title alone under the image, so the title carries the
   whole message; the description is for the apps that show one. */
const title = '↩ Your invite came back — send it to someone else';
const description =
  'They can’t make it, so the invitation is yours to give again. Open it and send it on.';

export const metadata: Metadata = {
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
    description,
  },
};

export default function Back() {
  return <Home />;
}
