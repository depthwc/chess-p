import { useRef } from 'react';

/**
 * Two or three choices, one of them current.
 *
 * A checkbox says "on" and leaves the off state unnamed, which is fine for
 * "auto-renew" and wrong for a choice between two equally real options: nobody
 * should have to work out that "Filters as a panel: off" means a dialog. Both
 * answers are written down, and the chosen one is filled.
 *
 * It keys like the radio group it says it is. The group is one stop in the
 * tab order, the chosen option, and the arrow keys move the choice along it,
 * with Home and End for the two ends. It was a row of separate buttons that
 * ignored the arrows, so a screen reader announced a radio group that did not
 * behave like one, and every option was a Tab stop of its own.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
  label?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  // The stop is the chosen option, or the first while nothing is chosen.
  const stop = Math.max(0, options.findIndex((o) => o.value === value));

  function choose(index: number) {
    const i = (index + options.length) % options.length;
    buttons.current[i]?.focus();
    onChange(options[i].value);
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-full border border-[var(--rule)] p-0.5"
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={i === stop ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') choose(i + 1);
              else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') choose(i - 1);
              else if (e.key === 'Home') choose(0);
              else if (e.key === 'End') choose(options.length - 1);
              else return;
              // The arrows would otherwise scroll the page as well.
              e.preventDefault();
            }}
            className="rounded-full px-3 py-1 text-xs font-medium transition-colors duration-150"
            style={
              on
                ? { background: 'var(--accent)', color: 'var(--accent-ink)' }
                : { color: 'var(--muted)' }
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
