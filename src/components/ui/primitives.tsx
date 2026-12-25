import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * The shared pieces, in monochrome.
 *
 * Two rules run through all of them. No shadows: separation comes from a rule
 * and from space. And status is carried by shape and weight, not by colour —
 * there is no red or green here to lean on, so a state has to be legible in
 * pure black on pure white.
 */

/* -------------------------------------------------------------------------- */
/* Avatar                                                                      */
/* -------------------------------------------------------------------------- */

const AVATAR_SIZES = {
  sm: 'h-7 w-7',
  md: 'h-9 w-9',
  lg: 'h-14 w-14',
  xl: 'h-20 w-20',
} as const;

/**
 * There are no speaker photographs anywhere in the source app. Rather than
 * dress that up, this is an explicit empty frame: a hairline square with a
 * diagonal through it, the convention print uses for a picture yet to be
 * placed. Square, because a circle would imply a portrait that does not exist.
 *
 * `photoUrl` is honoured whenever one appears, so real images need no change.
 */
export function Avatar({
  name,
  photoUrl,
  size = 'md',
}: {
  name?: string | null;
  keyish?: string | null;
  photoUrl?: string | null;
  size?: keyof typeof AVATAR_SIZES;
}) {
  if (photoUrl) {
    return (
      <img src={photoUrl} alt={name ?? ''} className={`${AVATAR_SIZES[size]} shrink-0 object-cover`} />
    );
  }

  return (
    <span
      role="img"
      aria-label={name ? `${name}, no photograph` : 'No photograph'}
      title="No photograph on file"
      className={`${AVATAR_SIZES[size]} shrink-0 overflow-hidden rounded-md border`}
      style={{ borderColor: 'currentColor', opacity: 0.3 }}
    >
      <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
        <line x1="0" y1="24" x2="24" y2="0" stroke="currentColor" strokeWidth="0.75" />
      </svg>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* StatusPill                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Status without colour.
 *
 * `solid` is the emphatic one — an inverted block, for something that should
 * stop you. `outline` is the default. `quiet` is a dashed rule, which reads as
 * provisional or absent without needing amber.
 */
export function StatusPill({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: 'good' | 'warn' | 'bad' | 'solid' | 'outline' | 'quiet';
}) {
  const resolved = tone ?? toneFor(typeof children === 'string' ? children : undefined);

  /*
    Colour here encodes STATE, and nothing else.

    "Inactive" and "Cancelled" are not merely emphatic — they say a record is
    out of play, and that is worth a colour a reader can pick out of a list
    without reading it. The hatch stays for the neutral-but-emphatic case, so
    the design keeps a way to shout without claiming a status.
  */
  const style: Record<string, string> =
    resolved === 'good'
      ? {
          color: 'var(--state-good)',
          background: 'var(--state-good-soft)',
          borderColor: 'var(--state-good)',
        }
      : resolved === 'bad'
        ? {
            color: 'var(--state-bad)',
            background: 'var(--state-bad-soft)',
            borderColor: 'var(--state-bad)',
          }
        : resolved === 'warn'
          ? {
              color: 'var(--state-warn)',
              background: 'var(--state-warn-soft)',
              borderColor: 'var(--state-warn)',
            }
          : resolved === 'solid'
            ? { color: 'var(--ink)', borderColor: 'var(--ink)' }
            : resolved === 'quiet'
              ? {
                  color: 'var(--muted)',
                  borderColor: 'var(--rule-strong)',
                  borderStyle: 'dashed',
                }
              : { color: 'var(--ink)', borderColor: 'var(--rule-strong)' };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-[0.0625rem]
        text-[0.6875rem] font-semibold whitespace-nowrap ${resolved === 'solid' ? 'hatch' : ''}`}
      style={style}
    >
      {/* The hatch goes round the words, not through them: see `.hatch-chip`. */}
      {resolved === 'solid' ? <span className="hatch-chip">{children}</span> : children}
    </span>
  );
}

/**
 * Which treatment a status word gets.
 *
 * The lists are explicit rather than pattern-matched. An unrecognised status
 * falls through to the neutral outline, which is the right default for a code
 * nobody has defined — guessing from the word would eventually paint something
 * green that is not good.
 */
export function toneFor(
  value: string | undefined | null
): 'good' | 'warn' | 'bad' | 'solid' | 'outline' | 'quiet' {
  const v = String(value ?? '').toLowerCase();

  // In play, and fine.
  if (['active', 'confirmed', 'completed', 'succeeded', 'approved'].includes(v)) return 'good';
  // Out of play, or needing a decision.
  if (['cancelled', 'inactive', 'expired', 'failed', 'high', 'merged'].includes(v)) return 'bad';
  // Not yet settled. 'tentative' is an event the source has not committed to
  // running (md_inc_in_fcst = 'T'); it belongs here rather than with the
  // cancelled ones, because it may still happen.
  if (['pending', 'draft', 'upcoming', 'tentative', 'new', 'in review', 'medium', 'on hold']
      .includes(v)) {
    return 'warn';
  }
  // Known but uninformative.
  if (['unknown', 'low', 'not a duplicate'].includes(v)) return 'quiet';
  return 'outline';
}

/* -------------------------------------------------------------------------- */
/* TagChips                                                                    */
/* -------------------------------------------------------------------------- */

export function TagChips({ values, max = 6 }: { values: string[]; max?: number }) {
  if (!values.length) return <Empty />;
  const shown = values.slice(0, max);
  const rest = values.length - shown.length;

  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((v) => (
        <span
          key={v}
          className="rounded border px-1.5 py-[0.0625rem] text-[0.6875rem]"
          style={{ borderColor: 'var(--rule)' }}
        >
          {v}
        </span>
      ))}
      {rest > 0 && <span className="meta self-center">and {rest} more</span>}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Counter                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Counts from zero to the value once, on first paint.
 *
 * Worth the motion because the figures are the point of the dashboard: the
 * count arriving draws the eye to the number rather than to the tile around
 * it. Skipped under reduced motion, and for anything under 3 where it would be
 * noise rather than emphasis.
 */
export function Counter({ value, className = '' }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      setShown(value);
      return;
    }
    started.current = true;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || value < 3) {
      setShown(value);
      return;
    }

    const duration = 900;
    const start = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // Quintic ease-out: fast, then settles, so the last digits stay readable.
      const eased = 1 - Math.pow(1 - t, 5);
      setShown(Math.round(value * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <span className={className}>{shown.toLocaleString()}</span>;
}

/** A missing value. An en dash, set quiet — never a blank cell. */
export function Empty() {
  return (
    /*
      Quieter than it was. On a record with a dozen unfilled fields, a dash at
      --rule-strong made every absence as loud as the data beside it; the eye
      should land on what IS there.
    */
    <span aria-label="No value" style={{ color: 'var(--rule)' }}>
      –
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* EmptyState                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * An empty screen is an invitation to act, so it leads with the reason and the
 * action rather than a shrug. The rule above it draws itself in, which is the
 * only thing moving on an otherwise still screen.
 */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: string;
}) {
  return (
    <div className="empty-state flex flex-col items-start justify-center px-8 py-16">
      <div
        aria-hidden="true"
        className="animate-rule mb-5 h-px w-12"
        style={{ background: 'var(--ink)' }}
      />
      <p className="display max-w-md text-[1.5rem]">{title}</p>
      {description && (
        <p
          className="mt-2 max-w-sm text-[0.8125rem] leading-relaxed"
          style={{ color: 'var(--muted)' }}
        >
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Skeleton                                                                    */
/* -------------------------------------------------------------------------- */

/*
  Marked as a placeholder in so many words. The PDF waits until none are left
  on the record and finds them by this attribute, which says "still loading",
  where the pulse class only says how a placeholder looks.
*/
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      data-loading="true"
      className={`animate-pulse ${className}`}
      style={{ background: 'var(--rule-faint)' }}
    />
  );
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 border-b px-3.5 py-2.5"
          // Fading down the stack reads as "more below", rather than a wall of
          // identical grey bars.
          style={{ borderColor: 'var(--rule-faint)', opacity: 1 - i * 0.12 }}
        >
          <Skeleton className="h-9 w-9" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-2.5 w-1/2" />
            <Skeleton className="h-2 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Field — the read-only detail row                                            */
/* -------------------------------------------------------------------------- */

export function Field({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const empty = children === null || children === undefined || children === '';
  return (
    <div className={wide ? '@sm:col-span-2' : ''}>
      <dt className="label">{label}</dt>
      <dd className="mt-0.5 text-[0.8125rem] leading-snug break-words">
        {empty ? <Empty /> : children}
      </dd>
    </div>
  );
}

export function FieldGrid({ children }: { children: ReactNode }) {
  // @sm here is the CARD's width, not the window's. With the filter drawer and
  // assistant both open the detail pane can be narrow inside a wide window,
  // and a viewport breakpoint would keep forcing two columns into it.
  return <dl className="@sm:grid-cols-2 grid grid-cols-1 gap-x-10 gap-y-4">{children}</dl>;
}

export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    /*
      The header straddles the top border, so the body's top padding depends on
      whether there is one: with a header the row has already provided the gap,
      without one the content would otherwise start hard against the rule.
    */
    /*
      `data-pdf-block` marks this as something a page break must not fall
      inside. A card is the unit a reader takes in at once; splitting one puts
      a field's label on one page and its value on the next.
    */
    <section className={`card @container ${className}`} data-pdf-block="true">
      {(title || action) && (
        <header className="card-header">
          {title && <h3 className="card-title">{title}</h3>}
          {action && <div className="card-action">{action}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}
