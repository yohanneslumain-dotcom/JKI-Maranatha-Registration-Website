import React from 'react';

interface SessionClosedStampProps {
  reason: 'full' | 'closed';
  size?: 'md' | 'sm';
  className?: string;
}

export const SessionClosedStamp: React.FC<SessionClosedStampProps> = ({
  reason,
  size = 'md',
  className = '',
}) => {
  const topLine = reason === 'full' ? 'KUOTA PENUH' : 'PENDAFTARAN';
  const bottomLine = 'SESI DITUTUP';

  const dimensionsClass =
    size === 'sm'
      ? 'w-32 sm:w-36 h-auto'
      : 'w-44 sm:w-56 lg:w-60 max-w-[82%] max-h-[82%] h-auto';

  return (
    <div
      aria-hidden="true"
      data-testid={`session-closed-stamp-${reason}`}
      className={`pointer-events-none select-none -rotate-12 ${dimensionsClass} ${className}`}
    >
      <svg
        viewBox="0 0 320 132"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full drop-shadow-[0_2px_6px_rgba(127,29,29,0.18)]"
      >
        {/* Subtle parchment pill backing inside the stamp frame so lettering stays crisp over photos */}
        <rect
          x="18"
          y="18"
          width="284"
          height="96"
          rx="18"
          fill="#FAF8F4"
          fillOpacity="0.9"
        />

        {/* Bold outer ornamental crimson stamp frame */}
        <rect
          x="12"
          y="12"
          width="296"
          height="108"
          rx="22"
          stroke="#991B1B"
          strokeWidth="5"
        />
        <rect
          x="22"
          y="22"
          width="276"
          height="88"
          rx="14"
          stroke="#B91C1C"
          strokeWidth="2"
          strokeDasharray="10 4"
        />

        {/* Top & bottom rhythmic chevron flourishes echoing classic stamp borders */}
        <g fill="#991B1B">
          {/* Top border center medallion & chevrons */}
          <circle cx="160" cy="12" r="7" fill="#FAF8F4" stroke="#991B1B" strokeWidth="3" />
          <circle cx="160" cy="12" r="2.5" />
          <polygon points="104,7 112,12 104,17 109,12" />
          <polygon points="118,7 126,12 118,17 123,12" />
          <polygon points="132,7 140,12 132,17 137,12" />
          <polygon points="216,7 208,12 216,17 211,12" />
          <polygon points="202,7 194,12 202,17 197,12" />
          <polygon points="188,7 180,12 188,17 183,12" />

          {/* Bottom border center medallion & chevrons */}
          <circle cx="160" cy="120" r="7" fill="#FAF8F4" stroke="#991B1B" strokeWidth="3" />
          <circle cx="160" cy="120" r="2.5" />
          <polygon points="104,115 112,120 104,125 109,120" />
          <polygon points="118,115 126,120 118,125 123,120" />
          <polygon points="132,115 140,120 132,125 137,120" />
          <polygon points="216,115 208,120 216,125 211,120" />
          <polygon points="202,115 194,120 202,125 197,120" />
          <polygon points="188,115 180,120 188,125 183,120" />

          {/* Left & right four-point star corner seals */}
          <path d="M32 52 L35 61 L44 64 L35 67 L32 76 L29 67 L20 64 L29 61 Z" />
          <path d="M288 52 L291 61 L300 64 L291 67 L288 76 L285 67 L276 64 L285 61 Z" />
        </g>

        {/* Bold crimson ink stamp typography */}
        <text
          x="160"
          y="60"
          textAnchor="middle"
          fill="#991B1B"
          fontSize="24"
          fontWeight="800"
          letterSpacing="2.5"
          fontFamily="Georgia, 'Playfair Display', serif"
        >
          {topLine}
        </text>
        <text
          x="160"
          y="92"
          textAnchor="middle"
          fill="#B91C1C"
          fontSize="24"
          fontWeight="800"
          letterSpacing="2.2"
          fontFamily="Georgia, 'Playfair Display', serif"
        >
          {bottomLine}
        </text>
      </svg>
    </div>
  );
};
