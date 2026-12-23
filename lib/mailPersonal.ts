// ── What a mail may carry about its own guest ────────────────────────
// Read off the node link the mail is already carrying. Nothing here until
// they have seen their chain colour on the site (app/api/revealed): a mail
// must never be where it is revealed, and the wallet pass shows it too.

import { q } from './db';
import { chainColor, type ChainColor } from './config';
import { guestTicket, ticketRef } from './door';
import { appleWalletConfigured, googleWalletConfigured } from './wallet';
import { inAppleWallet } from './walletService';

export type Personal = {
  chain: ChainColor | null;
  /** Add-to-wallet links with their button labels; empty without a ticket. */
  wallet: [url: string, label: string][];
};

const NOTHING: Personal = { chain: null, wallet: [] };

export async function personalFor(text: string): Promise<Personal> {
  const link = text.match(/(https?:\/\/[^/\s]+)\/n\/([^/?\s]+)/);
  if (!link) return NOTHING;
  const [, origin, token] = link;
  try {
    const rows = await q(
      `SELECT code, chain_color FROM codes WHERE url_token = $1 AND revealed_at IS NOT NULL`,
      [token]
    );
    if (!rows.length) return NOTHING;
    const chain = chainColor(rows[0].chain_color as string | null);
    const t = await guestTicket(String(rows[0].code));
    if (!t.ok) return { chain, wallet: [] };
    const ref = ticketRef(t.guest.token);
    const wallet: Personal['wallet'] = [];
    if (appleWalletConfigured() && !(await inAppleWallet(t.guest.token))) {
      wallet.push([`${origin}/api/pass/apple?t=${ref}`, 'ADD TO APPLE WALLET']);
    }
    if (googleWalletConfigured()) {
      wallet.push([`${origin}/api/pass/google?t=${ref}`, 'ADD TO GOOGLE WALLET']);
    }
    return { chain, wallet };
  } catch (e) {
    console.error('mail personal failed', e);
    // The mail goes out plain before it does not go at all.
    return NOTHING;
  }
}
