import { NextResponse } from 'next/server';
import { accountSigOk, refreshVenue, signAccount, storedVenue } from '@/lib/connect';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A bare page in the terminal's colours: the venue lands here from Stripe. */
function page(lines: string[], status = 200): NextResponse {
  const body = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HYPERLINK // VENUE</title>
<style>body{background:#000;color:#39ff14;font:15px/1.6 ui-monospace,Menlo,monospace;padding:24px;max-width:40em}
a{color:#39ff14}.dim{color:#6a6a6a}</style></head><body>
${lines.map((l) => `<div>${l}</div>`).join('\n')}
</body></html>`;
  return new NextResponse(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/**
 * Where Stripe sends the venue when they leave onboarding — finished or not.
 *
 * Asks Stripe where the account stands and saves it, so /admin and the ticket
 * step see the change without waiting for anyone to open /admin. Coming back
 * here says nothing about whether onboarding is complete; only the account's
 * capabilities do, which is why this reads them rather than trusting the visit.
 */
export async function GET(req: Request) {
  if (await overLimit(clientIp(req))) {
    return new NextResponse('Too many requests', { status: 429 });
  }
  const url = new URL(req.url);
  const account = url.searchParams.get('a') ?? '';
  const sig = url.searchParams.get('s') ?? '';
  if (!accountSigOk(account, sig)) return page(['NOT FOUND.'], 404);

  const stored = await storedVenue();
  if (stored.account !== account) return page(['THIS LINK IS FOR AN ACCOUNT NO LONGER CONNECTED.'], 404);

  const status = await refreshVenue().catch(() => null);
  if (!status) return page(['STRIPE DID NOT ANSWER. REFRESH THIS PAGE IN A MINUTE.'], 502);

  if (status.ready) {
    return page([
      'HYPERLINK // VENUE CONNECTED.',
      '&nbsp;',
      'YOUR STRIPE ACCOUNT CAN TAKE TICKET PAYMENTS.',
      '<span class="dim">PAYMENTS, REFUNDS AND PAYOUTS: <a href="https://dashboard.stripe.com">DASHBOARD.STRIPE.COM</a></span>',
      '<span class="dim">YOU CAN CLOSE THIS PAGE.</span>',
    ]);
  }
  const resume = `/api/connect/refresh?a=${encodeURIComponent(account)}&s=${signAccount(account)}`;
  return page([
    'HYPERLINK // ALMOST THERE.',
    '&nbsp;',
    status.due.length ? 'STRIPE STILL NEEDS:' : 'STRIPE IS REVIEWING YOUR DETAILS.',
    ...status.due.map((d) => `&nbsp;&nbsp;- ${esc(d)}`),
    '&nbsp;',
    status.due.length
      ? `<a href="${resume}">[ CONTINUE WITH STRIPE ]</a>`
      : '<span class="dim">NOTHING ELSE TO DO NOW. STRIPE EMAILS YOU IF IT NEEDS MORE.</span>',
  ]);
}
