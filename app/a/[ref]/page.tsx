import type { Metadata } from 'next';
import { ticketByToken } from '@/lib/door';
import { DEMO_ADDRESS } from '@/lib/invites';
import { ticketAddress, tokenFromAddressRef } from '@/lib/passAddress';
import { getSettings } from '@/lib/settings';
import { dropLabel } from '@/lib/wallet';
import { sweepAddressDrop } from '@/lib/walletUpdates';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HYPERLINK — THE ADDRESS',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * Where a Wallet pass's SEE THE ADDRESS link goes (lib/passAddress.ts): the
 * address for this one ticket, once it's out, and nothing else. The same
 * gates as the invite link; a removed guest gets nothing.
 */
export default async function AddressPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  sweepAddressDrop();
  const token = tokenFromAddressRef(decodeURIComponent(ref).slice(0, 80));
  const ticket = token ? await ticketByToken(token) : null;
  if (!token || !ticket?.ok) {
    return (
      <main className="door-plain address-page">
        <div className="line">HYPERLINK</div>
        <div className="line dim">NOTHING HERE.</div>
      </main>
    );
  }

  const [{ state }, settings] = await Promise.all([ticketAddress(token, ticket.guest.demo), getSettings()]);
  const color = ticket.guest.chain?.hex;
  return (
    <main className="door-plain address-page">
      <div className="line">HYPERLINK</div>
      {state.state === 'open' ? (
        <>
          <div className="line dim">THE ADDRESS</div>
          <div className="addr" style={color ? { color } : undefined}>
            {state.address}
          </div>
          {state.address !== DEMO_ADDRESS && (
            <div className="address-maps">
              <a className="ticket-btn" href={`https://maps.apple.com/?q=${encodeURIComponent(state.address)}`}>
                OPEN IN APPLE MAPS
              </a>
              <a
                className="ticket-btn"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(state.address)}`}
              >
                GOOGLE MAPS
              </a>
            </div>
          )}
          <div className="line dim">IT&apos;S FOR YOU. DON&apos;T POST IT.</div>
          {/* The alert doesn't replace the account: the photos go up there. */}
          {settings.igHandle && (
            <div className="line dim">
              PHOTOS AFTER, ON{' '}
              {settings.igUrl ? (
                <a href={settings.igUrl} target="_blank" rel="noopener noreferrer">
                  {settings.igHandle.toUpperCase()}
                </a>
              ) : (
                settings.igHandle.toUpperCase()
              )}
            </div>
          )}
        </>
      ) : state.state === 'early' ? (
        <>
          <div className="line dim">THE ADDRESS DROPS</div>
          <div className="line">{dropLabel(state.at).toUpperCase()}, NEW YORK TIME.</div>
          <div className="line dim">YOUR PASS WILL TELL YOU.</div>
        </>
      ) : state.state === 'unpaid' ? (
        <>
          <div className="line dim">YOUR TICKET ISN&apos;T PAID YET.</div>
          <div className="line dim">PAY ON YOUR INVITE LINK AND IT OPENS HERE.</div>
        </>
      ) : (
        <>
          <div className="line dim">THE ADDRESS ISN&apos;T OUT YET.</div>
          <div className="line dim">YOUR PASS WILL TELL YOU.</div>
        </>
      )}
    </main>
  );
}
