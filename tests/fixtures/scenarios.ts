// Representative inputs for the copy tests. Shared by the snapshot that was
// taken before the card split and by the test that checks against it.
import type { Settings, Session } from '../../app/cards';

const base: Settings = {
  edition: 'EDITION 001',
  eventDate: 'SAT 20 SEPT',
  eventTime: '10PM',
  hood: 'EAST WILLIAMSBURG, BROOKLYN',
  cover: '$20',
  bar: 'BYOB',
  igHandle: '@hyperlink.nyc',
  igUrl: 'https://instagram.com/hyperlink.nyc',
  hasCalendar: true,
  guestMail: true,
};

export const SETTINGS: Record<string, Settings> = {
  off: { ...base, tickets: false, ticketMode: 'off' },
  embedded: { ...base, tickets: true, ticketMode: 'embedded' },
  link: { ...base, tickets: true, ticketMode: 'link', ticketUrl: 'https://x.test' },
  nomail: { ...base, tickets: false, ticketMode: 'off', guestMail: false },
  ticketsNomail: { ...base, tickets: true, ticketMode: 'embedded', guestMail: false },
};

export const CHAIN = { name: 'BLUE', hex: '#4060ff', glow: 0.8 };

export function session(over: Partial<Session> = {}): Session {
  return {
    code: 'ABC123',
    name: 'SAM RIVERA',
    position: 7,
    seat: 7,
    capacity: 40,
    invites: [
      { slot: 1, code: 'AAA111', status: 'unused' },
      { slot: 2, code: 'BBB222', status: 'unused' },
    ],
    settings: base,
    chain: CHAIN,
    ...over,
  };
}
