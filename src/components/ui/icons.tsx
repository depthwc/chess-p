/**
 * The few icons the app uses.
 *
 * Deliberately a short list: one mark per idea, and no mark at all where a
 * word already fits. They are drawn small on purpose — 12 to 18px in the rail,
 * the toolbars and the dashboard tiles — which is the size that decides every
 * choice below. A shape that only works at 96px is not in this file.
 *
 * All drawn on a 24-unit grid with `currentColor`, so they inherit the
 * button's colour. Everything sits inside x/y 3.5–20.5 and is centred on
 * (12, 12), which is what keeps a row of them looking like one family rather
 * than a set of unrelated glyphs at slightly different scales.
 */

type Props = { size?: number; className?: string };

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  // 1.8, not the hairline 1.6 these started at. These render at 12–18px, where
  // 1.6 on a 24 grid lands under one device pixel and the renderer greys the
  // whole glyph out to fake it; 1.8 crosses that threshold at 15px and up, so
  // the shapes stay black instead of going soft. The rules and borders keep
  // their own hairline — an icon is a mark, not a rule, and matching them was
  // what made these look washed out next to the text.
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

/**
 * Filters: a funnel, the one shape everyone already reads as "narrow this".
 *
 * Symmetric, with a straight stem and a flat foot. The usual slanted foot is a
 * perspective drawing of a funnel seen from above, and at 17px the slant just
 * reads as a mistake.
 */
export function FilterIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 6h16l-6 7v5h-4v-5Z" />
    </svg>
  );
}

export function PlusIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 4.8v14.4M4.8 12h14.4" />
    </svg>
  );
}

/* Eight rays, each 2.3 long and standing 2.9 clear of the disc: any shorter
   and they close up into a ring at 17px. */
export function SunIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="4.3" />
      <path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M5.3 18.7l1.6-1.6" />
    </svg>
  );
}

/* The bite is cut with a flatter arc than the disc, which leaves the crescent
   thick at the waist and blunt at the horns — thin horns vanish first. */
export function MoonIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M19.8 14.4A9.8 9.8 0 0 1 9.6 4.2 8.6 8.6 0 1 0 19.8 14.4Z" />
    </svg>
  );
}

/** Send: an arrow leaving, rather than a paper plane. */
export function SendIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4.5 12h14M12 5.5 18.5 12 12 18.5" />
    </svg>
  );
}

/**
 * Edit: a pencil writing across the corner of the thing being edited.
 *
 * A pencil alone says "draw"; a pencil leaving a page says "change what is on
 * it". The square breaks where the pencil crosses it, which is what makes the
 * two read as one object rather than two glyphs stacked.
 */
export function EditIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      {/*
        The page, open at the corner the pencil passes through. Rounded, and
        by more than the square looks like it needs: the pencil crosses its
        top-right, and a sharp corner there reads as a third line meeting the
        other two rather than as the edge of a page.
      */}
      <path d="M12.8 5.5H7.7A2.2 2.2 0 0 0 5.5 7.7v9.6a2.2 2.2 0 0 0 2.2 2.2h9.6a2.2 2.2 0 0 0 2.2-2.2v-5.1" />
      {/* Body, nib and the line where the ferrule meets the wood. */}
      <path d="M17.5 3.5 20.5 6.5 11.5 15.5 7.8 16.7 9 13z" />
      <path d="M15.6 5.4 18.6 8.4" />
    </svg>
  );
}

/* Straight sides and a rounded foot. A tapered bin needs both walls read
   separately to see the taper, and at 15px they are three pixels apart. */
export function TrashIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4.5 7h15M9.5 7V4.8h5V7" />
      <path d="M6.6 7v11a1.4 1.4 0 0 0 1.4 1.4h8a1.4 1.4 0 0 0 1.4-1.4V7" />
      <path d="M9.8 11.4v4.4M14.2 11.4v4.4" />
    </svg>
  );
}

/* A lidded box: what is in here has been put away, not thrown away. */
export function ArchiveIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="4.4" width="17" height="4.8" rx="1.2" />
      <path d="M5.5 9.2v9a1.4 1.4 0 0 0 1.4 1.4h10.2a1.4 1.4 0 0 0 1.4-1.4v-9" />
      <path d="M10 13h4" />
    </svg>
  );
}

/**
 * Note: a square leaf with the bottom corner turned up.
 *
 * Square and cornered at the bottom, where the report's page is tall and
 * turned at the top — the two share a room in the record header, and a
 * difference of silhouette is the only difference that survives to 15px.
 */
export function NoteIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M18.5 5v8l-5 5H5.5V5Z" />
      <path d="M18.5 13h-5v5" />
      <path d="M9 9.2h6M9 13.2h3.6" />
    </svg>
  );
}

export function DownloadIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 3.8v10.7M7.7 10.2 12 14.5l4.3-4.3M4.8 19.5h14.4" />
    </svg>
  );
}

/* The carriage is drawn as an open shape that stops either side of the sheet,
   so the paper sits in front of the printer instead of through it. */
export function PrintIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7.5 8.6V4.6h9v4" />
      <path d="M16.5 17.4h2.3A1.2 1.2 0 0 0 20 16.2v-5A1.2 1.2 0 0 0 18.8 10H5.2A1.2 1.2 0 0 0 4 11.2v5a1.2 1.2 0 0 0 1.2 1.2h2.3" />
      <rect x="7.5" y="14" width="9" height="5.4" rx="1" />
    </svg>
  );
}

export function ClockIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.2V12l3.4 2" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* KPI marks                                                                    */
/*                                                                              */
/* One per figure on the dashboard, following the reference design. They are     */
/* identification, not decoration: eight numbers in two rows of four look        */
/* interchangeable at a glance, and the mark is what lets you find "Sessions"    */
/* without reading all eight labels.                                            */
/* -------------------------------------------------------------------------- */

export function PersonIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="8.2" r="3.6" />
      <path d="M4.8 20c0-3.7 3.2-5.6 7.2-5.6s7.2 1.9 7.2 5.6" />
    </svg>
  );
}

/**
 * Two people, both whole, the second smaller and standing further back.
 *
 * The usual second figure — a half head and a stub of shoulder peeping out
 * from behind the first — needs both of its broken strokes read to be
 * understood, and at 18px they read instead as two stray marks beside a
 * person. Two complete figures have nothing broken to lose.
 *
 * They are deliberately unequal. Matched heads over one shoulder line is the
 * other obvious answer and it draws a face: two eyes and a mouth, which is
 * what the eye finds first in anything roughly symmetrical.
 */
export function PeopleIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="9" cy="10" r="3" />
      <path d="M3.8 20.2c0-3 2.3-4.6 5.2-4.6s5.2 1.6 5.2 4.6" />
      <circle cx="17.3" cy="7.8" r="2.4" />
      <path d="M13.8 17.6c0-2.3 1.6-3.5 3.5-3.5s3.5 1.2 3.5 3.5" />
    </svg>
  );
}

export function CalendarIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3.2v3.6M16 3.2v3.6" />
    </svg>
  );
}

/** Sessions: a room with a screen, which is what a session is. */
export function PodiumIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="4.5" width="17" height="10.5" rx="1.5" />
      <path d="M12 15v4M8 19h8" />
    </svg>
  );
}

export function GlobeIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="8" />
      {/* One meridian and one equator. A second meridian is what a globe really
          has and what closes the middle of this one up into a grid at 18px. */}
      <path d="M4 12h16M12 4c2 2.2 3 5 3 8s-1 5.8-3 8c-2-2.2-3-5-3-8s1-5.8 3-8Z" />
    </svg>
  );
}

export function PinIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 20.6c4.1-4.4 6.2-7.9 6.2-10.4a6.2 6.2 0 1 0-12.4 0c0 2.5 2.1 6 6.2 10.4Z" />
      <circle cx="12" cy="10.2" r="2.3" />
    </svg>
  );
}

/** Accreditations: a seal with its ribbon. */
export function AwardIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="8.6" r="4.9" />
      {/* Tails hung wide of the seal: pinched in, the pair closed up into a
          keyhole at dashboard size. */}
      <path d="M8.4 12.3 6.8 20.8 12 18.2l5.2 2.6-1.6-8.5" />
    </svg>
  );
}

/** Duplicate review: two sheets, one behind the other. */
export function CopyIcon({ size = 18, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="8.4" y="8.4" width="11.6" height="11.6" rx="2" />
      <path d="M15.6 8.4V6.4a1.9 1.9 0 0 0-1.9-1.9H5.9A1.9 1.9 0 0 0 4 6.4v7.8a1.9 1.9 0 0 0 1.9 1.9h2" />
    </svg>
  );
}

/**
 * The assistant's mark, as a line icon.
 *
 * A four-point sparkle is the default AI glyph and is now on every product
 * that has bolted a model on; it says "AI" and nothing about what this one
 * does. This is `AiOrb` held still: the sphere, and three of its particles at
 * three depths. It is the only icon in the set that is not a literal object.
 *
 * Rings were the earlier attempt and both failed small. Two crossing orbits
 * put four curves through the same six units of centre and came out a
 * chequered smudge; one orbit round a core is an eye, which is the last thing
 * an assistant should be. Dots hold their shape at any size — they have no
 * thin part to lose — so the mark survives the 14px it is drawn at in the rail.
 */
export function OrbitIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="12" r="8.2" />
      {/* Strung on a diagonal and shrinking, which is the orb's parallax held
          still. Spread evenly they make two eyes and a nose. */}
      <circle cx="8.2" cy="14.8" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="11.4" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15.4" cy="8.4" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* Three bars, 4.4 apart. Four bars fit the grid but not the pixels: below
   about 4 units of pitch the gaps fill in and it becomes a solid block. */
export function ChartIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4.5 3.8v15.7h15.5" />
      <path d="M9.2 19.5v-6M13.6 19.5v-9.6M18 19.5v-4.4" />
    </svg>
  );
}

/** Reports: a tall page, turned at the top corner. */
export function ReportIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M14.5 3.5H5.5v17h13V7.5Z" />
      <path d="M14.5 3.5v4h4" />
      <path d="M9 12.4h6M9 16.4h6" />
    </svg>
  );
}

/** The rail's toggle: a frame with the rail at its side, and an arrow the way a click moves it; only the arrow turns. */
export function CollapseIcon({ size = 17, className, turned = false }: Props & { turned?: boolean }) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="3" />
      <path d="M9 5v14" />
      <path
        d="M16.25 9.5 13.75 12l2.5 2.5"
        className={`origin-center transition-[rotate] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]
          [transform-box:fill-box] motion-reduce:transition-none ${turned ? 'rotate-180' : ''}`}
      />
    </svg>
  );
}

/** Sort: an arrow up beside an arrow down. */
export function SortIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M8 19V5M4.5 8.5 8 5l3.5 3.5M16 5v14M12.5 15.5 16 19l3.5-3.5" />
    </svg>
  );
}

/* A three-quarter turn with a real arrowhead. The corner-of-a-box head this
   had before reads as a broken rectangle once the arc is only 15px across. */
export function RefreshIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M15.5 5.9A7 7 0 1 1 10.2 5.2" />
      <path d="M8.8 7.6 10.2 5.2 7.8 3.8" />
    </svg>
  );
}

/** Back: a chevron pointing the way you came. */
export function BackIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M15 6 9 12l6 6" />
    </svg>
  );
}

export function CloseIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />
    </svg>
  );
}

/** More actions: three dots, stacked, the way a menu of actions opens down. */
export function MoreIcon({ size = 16, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="12" cy="5.4" r="1.45" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.45" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18.6" r="1.45" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Appearance: a painter's palette, for the screen where the colour is chosen. */
export function PaletteIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.3 0 2.1-.8 2.1-1.8 0-.5-.2-.9-.5-1.2a1.75 1.75 0 0 1 1.2-3h2.1a4.6 4.6 0 0 0 4.6-4.6c0-3.5-4.3-6.4-9.5-6.4Z" />
      {/* Wells at 1.2, spread on a wide arc: any smaller or closer and the
          three of them merge into one grey smear at 17px. */}
      <circle cx="7.8" cy="10.2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.4" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="16.2" cy="10.2" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* The two diagonals stop 2.5 short of each other. Run together they make one
   unbroken line across the box, which reads as a slash, not as two arrows. */
export function ExpandIcon({ size = 15, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M14.5 4.5h5v5M19.5 4.5 13.2 10.8" />
      <path d="M9.5 19.5h-5v-5M4.5 19.5l6.3-6.3" />
    </svg>
  );
}

/*
  A tab of its own: the box with a corner open and an arrow leaving through it.
  The gap in the frame is the point — a closed box with an arrow over it reads
  as "download into", which is the opposite. Distinct from ExpandIcon, whose
  two diagonals mean "make this bigger where it is".
*/
export function NewTabIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M19.5 14v4.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4.5" />
      <path d="M14 3.5h6.5V10" />
      <path d="M20.5 3.5 12.5 11.5" />
    </svg>
  );
}

/** Settings: sliders, because a gear says "machinery" and these are choices. */
export function SlidersIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M4 8h8.4M17.8 8H20M4 16h3.4M12.8 16H20" />
      <circle cx="15.1" cy="8" r="2.2" />
      <circle cx="10.1" cy="16" r="2.2" />
    </svg>
  );
}

/** Settings at the foot of the rail: a gear, scaled into the family's 3.5–20.5 box. */
export function GearIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <g transform="translate(12 12) scale(0.78) translate(-12 -12)" strokeWidth={2.3}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </g>
    </svg>
  );
}

/** A list: three plain lines, for "show the list this came from". */
export function ListIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M5 7h14M5 12h14M5 17h14" />
    </svg>
  );
}

/** Home: a roof over walls with a door, the door standing on the floor line. */
export function HomeIcon({ size = 17, className }: Props) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M3.5 11 12 3.8l8.5 7.2" />
      <path d="M5.8 9.4v9.2a1.4 1.4 0 0 0 1.4 1.4h9.6a1.4 1.4 0 0 0 1.4-1.4V9.4" />
      <path d="M10 20v-5.2h4V20" />
    </svg>
  );
}
