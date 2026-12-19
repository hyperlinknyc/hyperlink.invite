// How the copy reaches the screen. A card's lines land all at once, in one
// phosphor flash; only status lines (`working`) type, and a story beat is a
// pause carried by the line before it. These pin the few lines that do
// either, so a copy edit cannot drop a beat, or add one, without saying so.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as C from '../app/cards';
import { BEAT_MS, lineText, working, type Line } from '../components/lines';
import { SETTINGS, CHAIN, session } from './fixtures/scenarios';

/** The lines on a card that type, and those that hold a beat. */
const marks = (ls: Line[]) => ({
  typed: ls.filter((l) => l.typed).map(lineText),
  paused: ls.filter((l) => l.pause).map((l) => `${lineText(l)} @${l.pause}`),
});
const NONE = { typed: [], paused: [] };

test('a status line is dim and typed', () => {
  assert.deepEqual(working('CHECKING ...'), { spans: [{ t: 'CHECKING ...' }], cls: 'dim', typed: true });
});

test('the invitation types its status line, then holds a beat before the rest', () => {
  for (const [named, sender] of [[null, null], ['Jo', null], ['Jo', 'KERA']] as const) {
    const card = C.trimBlank(C.invitationLines(SETTINGS.embedded, named, sender));
    assert.deepEqual(marks(card), {
      typed: ['KEY ACCEPTED, DECRYPTING INVITATION ...'],
      paused: [`KEY ACCEPTED, DECRYPTING INVITATION ... @${BEAT_MS}`],
    });
    // It opens the card, so the beat comes before every word of the invitation.
    assert.equal(card[0].pause, BEAT_MS);
  }
});

test('YOU ARE IN. lands alone, a beat ahead of the name prompt', () => {
  for (const named of [null, 'Jo']) {
    const card = C.trimBlank(C.namePromptLines(SETTINGS.embedded, named));
    assert.deepEqual(marks(card), { typed: [], paused: [`YOU ARE IN. @${BEAT_MS}`] });
    assert.equal(lineText(card[0]), 'YOU ARE IN.');
  }
});

test('the trace types its verify line and nothing else', () => {
  const card = C.nodeRevealLines([1, 4, 9], 3, 120, { above: [{ name: 'KERA' }], more: false });
  assert.deepEqual(marks(card), { typed: ['> VERIFYING ············ OK'], paused: [] });
});

test('every other card lands whole, with no beat', () => {
  const s = SETTINGS.embedded;
  const sess = session({ settings: s });
  const cards: [string, Line[]][] = [
    ['plan', C.planLines(30, 40, s)],
    ['rules 1–2', C.rules12Lines()],
    ['rules 3–4', C.rules34Lines()],
    ['decision', C.acceptLines()],
    ['decline', C.CONFIRM_DECLINE],
    ['name confirm', C.nameConfirmLines('Jo Park')],
    ['email', C.emailPrompt(s)],
    ['instagram', C.INSTAGRAM_ASK],
    ['contact confirm', C.contactConfirmLines({ email: 'jo@example.com', instagram: 'jo' })],
    ['payoff', C.payoffLines(sess)],
    ['invite', C.inviteStep(sess.invites[0], sess.invites.length)],
    ['ticket', C.ticketLines(s)],
    ['done', C.doneLines(s, 'CODE')],
    ['sign-off', C.signOff(CHAIN, false, undefined, 'Jo Park')],
    ['instagram link', C.instagramLines(s)],
  ];
  for (const [name, card] of cards) assert.deepEqual(marks(card), NONE, name);
});
