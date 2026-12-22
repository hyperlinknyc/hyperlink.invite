/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['@electric-sql/pglite'],

  // Render metadata into <head> for every request, never streamed.
  //
  // Next streams the output of an async generateMetadata by default, so the
  // title and og: tags arrive late in the body rather than in <head>. It makes
  // an exception for user agents it recognises as crawlers — and the fetchers
  // that build link previews in Messages and WhatsApp do not reliably match
  // that list, so they read a <head> with no title in it and fall back to
  // whatever generic label they have.
  //
  // For this site the link preview is not a nicety. Every invitation travels
  // as a text message, and the card is the first thing anyone sees of
  // HYPERLINK — a blank one is a broken invitation. Matching every agent costs
  // the shell waiting on generateMetadata, which is one settings read we
  // already do.
  htmlLimitedBots: /.*/,

  // The opening film: kept by the phone, so coming back never downloads it
  // again. A new cut gets a new file name (see components/Opening.tsx).
  async headers() {
    return [
      {
        source: '/opening/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default nextConfig;
