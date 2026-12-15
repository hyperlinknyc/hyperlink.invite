'use client';

import { useState } from 'react';
import type { ChainColor } from '@/lib/config';

/**
 * The clip a guest keeps.
 *
 * One of six static files, chosen by chain — the mark holding the brand green
 * and then turning to their colour, the same travel the accept screen makes.
 * It carries no date, no address and no name, which is the point: posted to
 * their own story it reaches an audience a private account never could, and
 * says nothing to anyone who was not sent a code.
 *
 * Sharing is offered before saving where the browser can do it, because on a
 * phone the share sheet hands the file straight to Instagram, while a download
 * lands in Files and has to be found again. Saving is the fallback that always
 * works.
 */
export default function Credential({ chain }: { chain: ChainColor }) {
  const src = `/credential/${chain.name.toLowerCase()}.mp4`;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const canShare =
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';

  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await fetch(src).then((r) => r.blob());
      const file = new File([blob], 'hyperlink.mp4', { type: 'video/mp4' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        setNote('SHARING NOT AVAILABLE — USE SAVE');
      }
    } catch {
      // A cancelled share sheet throws too, and telling someone their deliberate
      // cancel failed is worse than saying nothing.
    } finally {
      setBusy(false);
    }
  }

  const act: React.CSSProperties = {
    font: 'inherit',
    background: 'transparent',
    border: 'none',
    padding: 0,
    cursor: 'pointer',
    color: 'var(--text)',
    textDecoration: 'none',
  };

  return (
    <div style={{ margin: '4px 0 28px' }}>
      <video
        src={src}
        // Muted and inline, or iOS refuses to play it without a tap.
        autoPlay
        muted
        loop
        playsInline
        style={{ width: '100%', maxWidth: 260, display: 'block' }}
      />
      <div style={{ marginTop: 10, display: 'flex', gap: '1.5rem' }}>
        {canShare && (
          <button type="button" style={act} onClick={share} disabled={busy}>
            [ SHARE ]
          </button>
        )}
        <a href={src} download="hyperlink.mp4" style={act}>
          [ SAVE ]
        </a>
      </div>
      {note && (
        <div style={{ color: 'var(--dim)', marginTop: 8 }}>{note}</div>
      )}
    </div>
  );
}
