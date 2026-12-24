'use client';

import { useState } from 'react';
import { setMuted } from './soundtrack';

export function SoundButton() {
  const [off, setOff] = useState(false);
  return (
    <button
      type="button"
      className="sound-btn"
      aria-pressed={off}
      onClick={(e) => {
        e.stopPropagation();
        setOff(!off);
        setMuted(!off);
      }}
    >
      {off ? '[ SOUND OFF ]' : '[ SOUND ON ]'}
    </button>
  );
}
