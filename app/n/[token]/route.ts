import { redirect } from 'next/navigation';
import { codeByToken } from '@/lib/invites';

export const dynamic = 'force-dynamic';

/**
 * A node's own address, as sent by mail.
 *
 * This exists because a saved session is not enough. Instagram opens links in
 * its own webview, which is a separate cookie jar from the browser someone
 * accepted in, so a guest arriving from a story has no session and — if the
 * original invitation text is buried — no code either. The token in the path
 * is the identity, so it works from any browser on any device.
 *
 * It resolves to the ordinary code link rather than rendering anything of its
 * own: the terminal already knows how to open on a code, and a second way in
 * would be a second thing to keep correct.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ token: string }> }
) {
  const { token } = await ctx.params;
  const code = await codeByToken(token);
  // ?back is the mail sent when an invitation came back: it opens on /back,
  // which takes them straight to resending that one.
  const params = new URL(req.url).searchParams;
  const back = params.has('back');
  // ?nudge is the mail about an unopened invitation: send it again.
  const nudge = !back && params.has('nudge') ? '&nudge' : '';
  // An unknown token is told nothing. Landing on the code prompt is what a
  // stranger should see; confirming that a token is wrong would make this an
  // oracle for guessing them.
  if (!code) redirect(back ? '/back' : '/');
  redirect(`${back ? '/back' : '/'}?c=${encodeURIComponent(code)}${nudge}`);
}
