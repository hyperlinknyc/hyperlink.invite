import { chainColor } from '@/lib/config';
import { BRAND, MarkSquare, png } from '@/lib/passArt';

export const runtime = 'nodejs';

/**
 * The mark on black, square. Public: Google Wallet fetches it as the event's
 * logo, as the site shows it at rest (tone=plain: off-white, scanlines, a low
 * glow). Otherwise the brand green or a palette colour. Only those, at a few
 * sizes, so it cannot be used to render anything else.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const size = Math.min(660, Math.max(64, Number(url.searchParams.get('size')) || 660));
  const color =
    url.searchParams.get('tone') === 'plain' ? undefined : (chainColor(url.searchParams.get('color'))?.hex ?? BRAND);
  const body = await png(<MarkSquare color={color} size={size} />, size, size);
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
  });
}
