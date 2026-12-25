import { CLASS_META } from '@/chess/classes';
import type { ClassIcon } from '@/chess/classes';
import type { Classification } from '@/chess/types';
import { cn } from '@/lib/utils';

/**
 * The classification mark: a disc in the class's colour carrying either the
 * classical annotation glyph (!!, !, ?!, ?, ??, !?) or a small icon. These
 * discs are the only colour in the app.
 */
export function ClassBadge({
  cls,
  size = 18,
  className,
  title,
}: {
  cls: Classification;
  size?: number;
  className?: string;
  /** Defaults to the class's label; pass '' to hide it from assistive tech when a label is next to it. */
  title?: string;
}) {
  const meta = CLASS_META[cls];
  const label = title ?? meta.label;
  return (
    <span
      className={cn('cls-badge', className)}
      data-cls={cls}
      style={{ width: size, height: size, fontSize: size * (meta.glyph && meta.glyph.length > 1 ? 0.5 : 0.62) }}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      title={label || undefined}
    >
      {meta.glyph ? <span className="cls-glyph">{meta.glyph}</span> : <ClassGlyph icon={meta.icon!} />}
    </span>
  );
}

function ClassGlyph({ icon }: { icon: ClassIcon }) {
  const common = { width: '64%', height: '64%', viewBox: '0 0 24 24', 'aria-hidden': true } as const;
  switch (icon) {
    case 'star':
      return (
        <svg {...common}>
          <path fill="currentColor" d="M12 2.8l2.7 5.7 6.2.8-4.5 4.3 1.1 6.2L12 16.8l-5.5 3 1.1-6.2-4.5-4.3 6.2-.8z" />
        </svg>
      );
    case 'thumb':
      return (
        <svg {...common}>
          <path
            fill="currentColor"
            d="M7.5 10.5V20H4.2A1.2 1.2 0 0 1 3 18.8v-7.1c0-.7.5-1.2 1.2-1.2zm2 9.5h7.6a2.4 2.4 0 0 0 2.4-2l1-5.6a2 2 0 0 0-2-2.4h-4.3l.7-3.2A2 2 0 0 0 13 4.4c-.4 0-.8.3-1 .7L9.5 10.5z"
          />
        </svg>
      );
    case 'check':
      return (
        <svg {...common} fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.5 12.5l4.2 4.2 8.8-9.2" />
        </svg>
      );
    case 'book':
      return (
        <svg {...common} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinejoin="round">
          <path d="M3.5 5.5c3-1.3 5.8-1 8.5 1 2.7-2 5.5-2.3 8.5-1v13c-3-1.3-5.8-1-8.5 1-2.7-2-5.5-2.3-8.5-1zM12 6.5v13" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...common} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5" />
        </svg>
      );
    case 'cross':
      return (
        <svg {...common} fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round">
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      );
  }
}
