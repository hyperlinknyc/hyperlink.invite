'use client';

import { useState } from 'react';
import { setMuted } from './soundtrack';

export function SoundButton() {
  const [off, setOff] = useState(false);
  return (
    <button
      type="button"
      className="sound-btn"
      data-off={off}
      onClick={(e) => {
        e.stopPropagation();
        setOff(!off);
        setMuted(!off);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 9h4l5-4v14l-5-4H3z" />
        <path d={off ? 'M16 9l6 6M22 9l-6 6' : 'M16 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13'} />
      </svg>
      {off ? 'TURN SOUND ON' : 'TURN SOUND OFF'}
    </button>
  );
}
