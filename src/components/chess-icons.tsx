/**
 * Chess-specific marks, drawn like the kit's icons (components/ui/icons.tsx):
 * a 24-unit grid, currentColor, a 1.8 stroke, everything inside 3.5–20.5.
 */
type Props = { size?: number; className?: string };

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export function FirstIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M6.5 5.5v13M17.5 6l-6.5 6 6.5 6" />
    </svg>
  );
}

export function PrevIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M15 5.5 8.5 12l6.5 6.5" />
    </svg>
  );
}

export function NextIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m9 5.5 6.5 6.5L9 18.5" />
    </svg>
  );
}

export function LastIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M17.5 5.5v13M6.5 6l6.5 6-6.5 6" />
    </svg>
  );
}

/** Turn the board round: two arrows chasing each other. */
export function FlipIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7 9.5h11l-3-3M17 14.5H6l3 3" />
    </svg>
  );
}

export function UndoIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M9 6.5 4.5 11 9 15.5" />
      <path d="M4.5 11h9a5 5 0 0 1 0 10H11" />
    </svg>
  );
}

export function HandIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M8.5 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5a1.5 1.5 0 0 1 3 0V11m0-4a1.5 1.5 0 0 1 3 0v6.5c0 3.5-2.5 6.5-6 6.5-2.5 0-3.7-1.2-5-3.2L4.6 13a1.4 1.4 0 0 1 2.3-1.6l1.6 2" />
    </svg>
  );
}

export function EraserIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m10 19.5-5-5a1.5 1.5 0 0 1 0-2.1l7.4-7.4a1.5 1.5 0 0 1 2.1 0l4.6 4.6a1.5 1.5 0 0 1 0 2.1L12 19.5zM8.5 9.5l6 6M10 19.5h9.5" />
    </svg>
  );
}

