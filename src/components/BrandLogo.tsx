interface BrandLogoProps {
  compact?: boolean
}

export function BrandLogo({ compact = false }: BrandLogoProps) {
  return (
    <span className="group inline-flex items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="h-9 w-9 shrink-0 transition-transform duration-300 ease-out group-hover:scale-108"
      >
        <defs>
          <linearGradient id="om-bg" x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#122922" />
            <stop offset="100%" stopColor="#07090d" />
          </linearGradient>
          <linearGradient id="om-green" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#a7f3d0" />
            <stop offset="50%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#0d9488" />
          </linearGradient>
        </defs>
        <rect
          x="2"
          y="2"
          width="60"
          height="60"
          rx="20"
          fill="url(#om-bg)"
          stroke="#34d399"
          strokeOpacity="0.4"
          strokeWidth="1.5"
        />
        <g
          className="transition-transform duration-700 ease-out group-hover:rotate-90"
          style={{ transformOrigin: '32px 32px' }}
        >
          <circle
            cx="32"
            cy="32"
            r="21"
            stroke="url(#om-green)"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="96 36"
            transform="rotate(-35 32 32)"
          />
          <circle cx="48.5" cy="18.5" r="3.2" fill="#a7f3d0" />
        </g>
        <path
          d="M27.5 23.2C27.5 21.6 29.25 20.62 30.62 21.45L42.8 28.85C44.12 29.65 44.12 31.55 42.8 32.35L30.62 39.75C29.25 40.58 27.5 39.6 27.5 38V23.2Z"
          fill="url(#om-green)"
        />
      </svg>

      {!compact && (
        <span className="flex items-baseline">
          <span className="text-[19px] font-black tracking-tight text-white">
            omni<span className="text-emerald-gradient">movive</span>
          </span>
        </span>
      )}
    </span>
  )
}
