// ── Telling phones a pass changed ────────────────────────────────────
// Apple Wallet doesn't poll. When a pass changes, the site sends each phone
// that holds it an empty push through Apple's push service (APNs); the phone
// then asks the web service what changed and fetches the new pass
// (app/api/wallet/v1). A field that changed and carries a changeMessage is
// what shows on the lock screen.
//
// The push is signed in with the same certificate and key that sign the
// passes, addressed to the pass type ID, with "{}" as the whole message:
// nothing about the guest travels through it. Production APNs only; Wallet
// passes never use Apple's sandbox.

import http2 from 'node:http2';
import { pem } from './wallet';

const APNS = 'https://api.push.apple.com';
const AT_ONCE = 50;
const TIMEOUT_MS = 10_000;

export type PushResult = {
  /** Tokens APNs accepted. */
  sent: number;
  /** Tokens APNs says are dead (the phone deleted the pass, or Wallet's
   *  registration lapsed): the caller forgets them. */
  gone: string[];
  /** Anything else: refused for another reason, or no answer in time. */
  failed: number;
};

/** For tests: a stand-in for APNs, and the CA that signed its certificate. */
export type PushTarget = { origin: string; ca?: string };

/**
 * One empty push to each token. Never throws: a push that fails just means
 * that phone sees the change the next time Wallet refreshes on its own.
 */
export async function pushPassUpdates(tokens: string[], target: PushTarget = { origin: APNS }): Promise<PushResult> {
  const result: PushResult = { sent: 0, gone: [], failed: 0 };
  const unique = [...new Set(tokens.filter(Boolean))];
  const e = process.env;
  const topic = e.APPLE_PASS_TYPE_ID;
  const cert = pem(e.APPLE_PASS_CERT);
  const key = pem(e.APPLE_PASS_KEY);
  if (!unique.length) return result;
  if (!topic || !cert || !key) return { ...result, failed: unique.length };

  let session: http2.ClientHttp2Session;
  try {
    session = http2.connect(target.origin, {
      cert,
      key,
      ...(e.APPLE_PASS_KEY_PASSPHRASE ? { passphrase: e.APPLE_PASS_KEY_PASSPHRASE } : {}),
      ...(target.ca ? { ca: target.ca } : {}),
    });
  } catch (err) {
    console.error('apns connect failed', err);
    return { ...result, failed: unique.length };
  }
  // A refused handshake surfaces here and on every stream; the streams count it.
  session.on('error', (err) => console.error('apns session error', err));

  const one = (token: string) =>
    new Promise<void>((resolve) => {
      let done = false;
      const finish = (outcome: 'sent' | 'gone' | 'failed') => {
        if (done) return;
        done = true;
        if (outcome === 'sent') result.sent++;
        else if (outcome === 'gone') result.gone.push(token);
        else result.failed++;
        resolve();
      };
      try {
        const req = session.request({
          ':method': 'POST',
          ':path': `/3/device/${encodeURIComponent(token)}`,
          'apns-topic': topic,
          'content-type': 'application/json',
        });
        req.setTimeout(TIMEOUT_MS, () => {
          req.close();
          finish('failed');
        });
        let status = 0;
        let body = '';
        req.on('response', (h) => (status = Number(h[':status'])));
        req.setEncoding('utf8');
        req.on('data', (c: string) => (body += c));
        req.on('end', () => {
          if (status === 200) return finish('sent');
          // 410: the token is no longer active. 400 BadDeviceToken: it never
          // was (or is for the other environment). Either way, forget it.
          const reason = (() => {
            try {
              return String(JSON.parse(body).reason ?? '');
            } catch {
              return '';
            }
          })();
          if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered') return finish('gone');
          console.warn('apns refused a pass push', status, reason);
          finish('failed');
        });
        req.on('error', () => finish('failed'));
        req.end('{}');
      } catch {
        finish('failed');
      }
    });

  try {
    for (let i = 0; i < unique.length; i += AT_ONCE) {
      await Promise.all(unique.slice(i, i + AT_ONCE).map(one));
    }
  } finally {
    session.close();
  }
  return result;
}
