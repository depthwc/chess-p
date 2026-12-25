/**
 * Reads a chess position from a screenshot of a flat, on-screen board.
 *
 * 1. Find the board: square boundaries make strong edges at eight equal steps
 *    across the image, so the edge profile of each axis is searched for nine
 *    evenly spaced peaks, and candidates are confirmed by the alternating
 *    light/dark pattern of the squares.
 * 2. Read each square: the square colour comes from its corners, anything that
 *    differs from it is the piece, and the piece's outline (with holes filled) is
 *    its silhouette. Bright fill is White, dark fill is Black.
 * 3. Name each piece by comparing its silhouette with the app's own piece set,
 *    adjusted for the screenshot's piece size.
 * 4. Decide which way up the board is from where each side's pawns and pieces stand.
 *
 * Built for digital boards (Chess-P, Lichess, Chess.com and the like). A photo of a
 * physical board, or a board seen at an angle, is not supported.
 */
import { squareAt } from '@/chess/board';
import { pieceUrl } from '@/chess/pieces';
import type { BoardMap, Color, PieceSymbol, Square } from '@/chess/types';

export interface BoardRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Recognition {
  /** The position as read, White at the bottom (orientation already applied). */
  map: BoardMap;
  /** The screenshot showed the board from Black's side. */
  flipped: boolean;
  /** Where the board was found, in the source image's pixels. */
  region: BoardRegion;
  /** Squares whose piece could not be read with confidence. */
  uncertain: Square[];
  /** Per square, the closest templates and their distances (for diagnosing misreads). */
  scores: Partial<Record<Square, { type: PieceSymbol; d: number; h: number }[]>>;
  /** Squares read as empty, by grid row and column (row 0 at the top), with the reason. */
  empties: { r: number; c: number; why: string }[];
}

export class RecognitionError extends Error {}

type RGB = [number, number, number];

const MAX_DIM = 1400;
/** Analysis resolution of one square. */
const S = 40;
/** Resolution silhouettes are compared at. */
const N = 20;
const TYPES: PieceSymbol[] = ['p', 'n', 'b', 'r', 'q', 'k'];

export async function loadImage(source: Blob | string): Promise<HTMLImageElement> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    throw new RecognitionError('That file could not be opened as an image.');
  } finally {
    if (typeof source !== 'string') setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return img;
}

export async function recognizeImage(img: HTMLImageElement): Promise<Recognition> {
  const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new RecognitionError('Image processing is not available.');
  ctx.drawImage(img, 0, 0, w, h);
  const px = new Pixels(ctx.getImageData(0, 0, w, h));

  const grid = findBoard(px);
  if (!grid) {
    throw new RecognitionError(
      'No chess board was found in that image. Use a screenshot where the whole board is visible, flat and not cut off.',
    );
  }

  const templates = await pieceTemplates();
  const cells = readCells(px, grid);
  const { map, flipped, uncertain, scores, empties } = classify(cells, templates);
  return {
    map,
    flipped,
    uncertain,
    scores,
    empties,
    region: { x: grid.ox / scale, y: grid.oy / scale, width: (8 * grid.px) / scale, height: (8 * grid.py) / scale },
  };
}

/* ------------------------------------------------------------------ pixels -- */

class Pixels {
  readonly w: number;
  readonly h: number;
  private readonly d: Uint8ClampedArray;
  readonly luma: Float32Array;

  constructor(data: ImageData) {
    this.w = data.width;
    this.h = data.height;
    this.d = data.data;
    this.luma = new Float32Array(this.w * this.h);
    for (let i = 0; i < this.w * this.h; i++) {
      this.luma[i] = 0.299 * this.d[i * 4] + 0.587 * this.d[i * 4 + 1] + 0.114 * this.d[i * 4 + 2];
    }
  }

  /** Colour at a fractional position, nearest pixel. */
  at(x: number, y: number): RGB {
    const xi = Math.min(this.w - 1, Math.max(0, Math.round(x)));
    const yi = Math.min(this.h - 1, Math.max(0, Math.round(y)));
    const i = (yi * this.w + xi) * 4;
    return [this.d[i], this.d[i + 1], this.d[i + 2]];
  }

  /** Mean colour of a rectangle, sampled on a small lattice. */
  mean(x: number, y: number, w: number, h: number): RGB {
    const n = 4;
    const out: RGB = [0, 0, 0];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const c = this.at(x + ((i + 0.5) / n) * w, y + ((j + 0.5) / n) * h);
        out[0] += c[0];
        out[1] += c[1];
        out[2] += c[2];
      }
    }
    return [out[0] / (n * n), out[1] / (n * n), out[2] / (n * n)];
  }
}

const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const lumaOf = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const average = (cs: RGB[]): RGB => {
  const s: RGB = [0, 0, 0];
  for (const c of cs) {
    s[0] += c[0];
    s[1] += c[1];
    s[2] += c[2];
  }
  return [s[0] / cs.length, s[1] / cs.length, s[2] / cs.length];
};

/* ------------------------------------------------------------- the board -- */

interface Grid {
  ox: number;
  oy: number;
  px: number;
  py: number;
  light: RGB;
  dark: RGB;
}

interface Comb {
  o: number;
  p: number;
  score: number;
}

function findBoard(px: Pixels): Grid | null {
  const { w, h, luma } = px;
  const col = new Float32Array(w);
  const row = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) col[x] += Math.abs(luma[y * w + x + 1] - luma[y * w + x]);
  }
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w; x++) row[y] += Math.abs(luma[(y + 1) * w + x] - luma[y * w + x]);
  }
  const minP = 16;
  const maxP = Math.min(w, h) / 8;
  if (maxP < minP) return null;
  // A comb can lock on one square off the board's edge; try its neighbours too.
  const widen = (cs: Comb[], n: number) =>
    cs.flatMap((c) => [c, { ...c, o: c.o - c.p }, { ...c, o: c.o + c.p }]).filter((c) => c.o >= 0 && c.o + 8 * c.p <= n);
  const xs = widen(combs(col, minP, maxP), w);
  const ys = widen(combs(row, minP, maxP), h);

  let best: { grid: Grid; score: number } | null = null;
  for (const cx0 of xs) {
    const cx = refine(col, cx0);
    for (const cy0 of ys) {
      const cy = refine(row, cy0);
      if (Math.abs(cx.p - cy.p) / Math.max(cx.p, cy.p) > 0.05) continue;
      const check = checker(px, cx.o, cy.o, cx.p, cy.p);
      if (!check) continue;
      // Prefer clean two-colour boards, then bigger ones (a sub-grid scores lower edges).
      const score = check.score * Math.sqrt(cx.score * cy.score);
      if (!best || score > best.score) best = { grid: { ox: cx.o, oy: cy.o, px: cx.p, py: cy.p, light: check.light, dark: check.dark }, score };
    }
  }
  return best?.grid ?? null;
}

/** Nine evenly spaced edge peaks along one axis: the best offset for each square size. */
function combs(profile: Float32Array, minP: number, maxP: number): Comb[] {
  const n = profile.length;
  const pm = new Float32Array(n);
  for (let i = 0; i < n; i++) pm[i] = Math.max(profile[i - 1] ?? 0, profile[i], profile[i + 1] ?? 0);
  const at = (i: number) => pm[Math.min(n - 1, Math.max(0, Math.round(i)))];

  const perSize: Comb[] = [];
  for (let p = minP; p <= maxP; p += 0.5) {
    const span = 8 * p;
    let bestO = -1;
    let bestS = -1;
    for (let o = 0; o + span <= n; o++) {
      let s = 0;
      for (let k = 1; k <= 7; k++) s += at(o + k * p);
      // The outer edges count for less: the page around a board can match a square's colour.
      s += 0.5 * (at(o - 1) + at(o + span - 1));
      if (s > bestS) {
        bestS = s;
        bestO = o;
      }
    }
    if (bestO >= 0) perSize.push({ o: bestO, p, score: bestS });
  }
  perSize.sort((a, b) => b.score - a.score);
  const kept: Comb[] = [];
  for (const c of perSize) {
    if (kept.some((k) => Math.abs(k.p - c.p) < k.p * 0.04 && Math.abs(k.o - c.o) < k.p * 0.5)) continue;
    kept.push(c);
    if (kept.length >= 8) break;
  }
  return kept;
}

/** Sub-pixel offset and size: the comb that best sits on the edge peaks, with interpolation. */
function refine(profile: Float32Array, c: Comb): Comb {
  const n = profile.length;
  const at = (x: number) => {
    const i = Math.floor(x);
    if (i < 0 || i >= n - 1) return 0;
    const f = x - i;
    return profile[i] * (1 - f) + profile[i + 1] * f;
  };
  const score = (o: number, p: number) => {
    let s = 0;
    for (let k = 1; k <= 7; k++) s += at(o + k * p);
    return s;
  };
  let best = { o: c.o, p: c.p, s: score(c.o, c.p) };
  for (let dp = -1; dp <= 1; dp += 0.125) {
    for (let d = -2; d <= 2; d += 0.25) {
      const s = score(c.o + d, c.p + dp);
      if (s > best.s) best = { o: c.o + d, p: c.p + dp, s };
    }
  }
  // Edge positions sit between pixels: the boundary after column x is at x + 0.5.
  return { o: best.o + 0.5, p: best.p, score: c.score };
}

/** Whether the grid's squares alternate between two colours, and which they are. */
function checker(px: Pixels, ox: number, oy: number, pw: number, ph: number) {
  const colours: RGB[][] = [];
  for (let r = 0; r < 8; r++) {
    colours.push([]);
    for (let c = 0; c < 8; c++) {
      const corners = cornerColours(px, ox + c * pw, oy + r * ph, pw, ph);
      corners.sort((a, b) => lumaOf(a) - lumaOf(b));
      colours[r].push(average([corners[1], corners[2]]));
    }
  }
  const even: RGB[] = [];
  const odd: RGB[] = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) ((r + c) % 2 === 0 ? even : odd).push(colours[r][c]);
  const a = average(even);
  const b = average(odd);
  const sep = dist(a, b);
  if (sep < 18) return null;
  let consistent = 0;
  let spread = 0;
  for (const c of even) {
    if (dist(c, a) < dist(c, b)) consistent++;
    spread += Math.min(dist(c, a), 60);
  }
  for (const c of odd) {
    if (dist(c, b) < dist(c, a)) consistent++;
    spread += Math.min(dist(c, b), 60);
  }
  const consistency = consistent / 64;
  // A few squares may be highlighted; a grid one row off the board has eight wrong.
  if (consistency < 0.9) return null;
  const [light, dark] = lumaOf(a) >= lumaOf(b) ? [a, b] : [b, a];
  return { score: (sep * consistency ** 8) / (1 + spread / 64), light, dark };
}

function squareColour(corners: RGB[]): RGB {
  let best: [RGB, RGB] = [corners[0], corners[1]];
  let bestD = Infinity;
  for (let i = 0; i < corners.length; i++) {
    for (let j = i + 1; j < corners.length; j++) {
      const d = dist(corners[i], corners[j]);
      if (d < bestD) {
        bestD = d;
        best = [corners[i], corners[j]];
      }
    }
  }
  return average(best);
}

function cornerColours(px: Pixels, x: number, y: number, w: number, h: number): RGB[] {
  const i = 0.06;
  const s = 0.1;
  return [
    px.mean(x + w * i, y + h * i, w * s, h * s),
    px.mean(x + w * (1 - i - s), y + h * i, w * s, h * s),
    px.mean(x + w * i, y + h * (1 - i - s), w * s, h * s),
    px.mean(x + w * (1 - i - s), y + h * (1 - i - s), w * s, h * s),
  ];
}

/* ------------------------------------------------------------- the cells -- */

interface Cell {
  r: number;
  c: number;
  /** Why the square was read as empty, if it was. */
  why?: string;
  /** null when the square is empty. */
  silhouette: Shape | null;
  color: Color;
}

interface Shape {
  mask: Uint8Array;
  /** Bounding box height and width as a fraction of the square. */
  hRatio: number;
  wRatio: number;
}

function readCells(px: Pixels, g: Grid): Cell[] {
  const sep = dist(g.light, g.dark);
  const threshold = Math.max(22, Math.min(45, sep * 0.45));
  const cells: Cell[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const x0 = g.ox + c * g.px;
      const y0 = g.oy + r * g.py;
      // The square's own colour, which a highlight may tint: the two corners that agree
      // best (coordinate labels occupy at most two corners of a square).
      const bg = squareColour(cornerColours(px, x0, y0, g.px, g.py));

      const rgb: RGB[] = new Array(S * S);
      const fg = new Uint8Array(S * S);
      const sub = 3;
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          // Box-filtered: thin outlines blur to grey instead of breaking up.
          const acc: RGB = [0, 0, 0];
          for (let b = 0; b < sub; b++) {
            for (let a = 0; a < sub; a++) {
              const c = px.at(x0 + ((i + (a + 0.5) / sub) / S) * g.px, y0 + ((j + (b + 0.5) / sub) / S) * g.py);
              acc[0] += c[0];
              acc[1] += c[1];
              acc[2] += c[2];
            }
          }
          const col: RGB = [acc[0] / (sub * sub), acc[1] / (sub * sub), acc[2] / (sub * sub)];
          rgb[j * S + i] = col;
          const ring = i < 1 || j < 1 || i >= S - 1 || j >= S - 1;
          fg[j * S + i] = !ring && !inCorner(i, j) && !isOverlay(col) && dist(col, bg) > threshold ? 1 : 0;
        }
      }
      const silhouette = solidShape(fg);
      if (!silhouette || silhouette.area < S * S * 0.06) {
        cells.push({ r, c, silhouette: null, color: 'w', why: silhouette ? `small ${silhouette.area}` : 'nothing' });
        continue;
      }
      // The colour is the fill: judge it inside the outline, away from its edge.
      let inner = erode(erode(silhouette.mask));
      if (!inner.some(Boolean)) inner = silhouette.mask;
      let bright = 0;
      let darkCount = 0;
      let innerArea = 0;
      let overlay = 0;
      for (let k = 0; k < S * S; k++) {
        if (!inner[k]) continue;
        innerArea++;
        if (isOverlay(rgb[k])) {
          overlay++;
          continue;
        }
        const l = lumaOf(rgb[k]);
        if (l > 150) bright++;
        else if (l < 105) darkCount++;
      }
      // Mostly mid-tones or overlay colour inside (an arrow, a highlight) is not a piece.
      if (overlay > innerArea * 0.4 || bright + darkCount < (innerArea - overlay) * 0.35) {
        cells.push({ r, c, silhouette: null, color: 'w', why: `marks overlay=${overlay} bright=${bright} dark=${darkCount} inner=${innerArea}` });
        continue;
      }
      cells.push({ r, c, silhouette: describe(silhouette.mask), color: bright >= darkCount ? 'w' : 'b' });
    }
  }
  return cells;
}

/**
 * The corner zones where boards print their coordinates (rank numbers and file
 * letters). No piece of a standard set reaches into them, so they are ignored.
 */
function inCorner(i: number, j: number): boolean {
  const zx = S * 0.2;
  const zy = S * 0.22;
  return (i < zx || i >= S - zx) && (j < zy || j >= S - zy);
}

/**
 * Strongly coloured marks drawn over the board rather than pieces on it:
 * coloured arrows, highlights, the red glow of a check, move badges. Piece fills
 * are near-white or near-black, so this never touches them. (Grey arrows are
 * caught by their shape instead: see `classify`.)
 */
function isOverlay(c: RGB): boolean {
  // Saturated colour, or the faint reddish edge of a check glow.
  return Math.max(...c) - Math.min(...c) > 70 || c[0] - Math.max(c[1], c[2]) > 40;
}

/**
 * The piece's solid outline from its foreground pixels: everything the square's
 * background cannot reach from the edge (so a white piece's fill counts even when
 * it matches a light square), keeping only the largest blob.
 */
function solidShape(raw: Uint8Array): { mask: Uint8Array; area: number } | null {
  // Close one-pixel gaps in the outline first, so the background cannot leak inside.
  const fg = dilate(raw);
  const outside = new Uint8Array(S * S);
  const stack: number[] = [];
  for (let i = 0; i < S; i++) {
    for (const k of [i, (S - 1) * S + i, i * S, i * S + S - 1]) {
      if (!fg[k] && !outside[k]) {
        outside[k] = 1;
        stack.push(k);
      }
    }
  }
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % S;
    const y = (k - x) / S;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]) {
      if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
      const n = ny * S + nx;
      if (!fg[n] && !outside[n]) {
        outside[n] = 1;
        stack.push(n);
      }
    }
  }
  // Connected blobs of what is left; the largest is the piece's body.
  const label = new Int32Array(S * S);
  const areas: number[] = [0];
  const spans: [number, number][] = [[0, 0]];
  let best = 0;
  let bestArea = 0;
  let next = 1;
  for (let k0 = 0; k0 < S * S; k0++) {
    if (outside[k0] || label[k0]) continue;
    let area = 0;
    let minX = S;
    let maxX = -1;
    label[k0] = next;
    stack.push(k0);
    while (stack.length) {
      const k = stack.pop()!;
      area++;
      const x = k % S;
      const y = (k - x) / S;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ]) {
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const n = ny * S + nx;
        if (!outside[n] && !label[n]) {
          label[n] = next;
          stack.push(n);
        }
      }
    }
    areas.push(area);
    spans.push([minX, maxX]);
    if (area > bestArea) {
      bestArea = area;
      best = next;
    }
    next++;
  }
  if (!best) return null;
  // Smaller blobs over the body's width belong to it (a ball, a crown's points); others are noise.
  const [bodyMin, bodyMax] = spans[best];
  const slack = S * 0.1;
  const keep = new Uint8Array(next);
  for (let id = 1; id < next; id++) {
    const [a, b] = spans[id];
    keep[id] = id === best || (areas[id] >= Math.max(3, bestArea * 0.02) && a >= bodyMin - slack && b <= bodyMax + slack) ? 1 : 0;
  }
  let mask: Uint8Array = new Uint8Array(S * S);
  for (let k = 0; k < S * S; k++) mask[k] = keep[label[k]];
  // Undo the closing's growth.
  mask = erode(mask);
  let area = 0;
  for (let k = 0; k < S * S; k++) area += mask[k];
  return area ? { mask, area } : null;
}

function dilate(m: Uint8Array): Uint8Array {
  const out = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) {
        for (let dx = -1; dx <= 1 && !on; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < S && ny < S && m[ny * S + nx]) on = 1;
        }
      }
      out[y * S + x] = on;
    }
  }
  return out;
}

function erode(m: Uint8Array): Uint8Array {
  const out = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const k = y * S + x;
      out[k] = m[k] && m[k - 1] && m[k + 1] && m[k - S] && m[k + S] ? 1 : 0;
    }
  }
  return out;
}

/** Bounding box ratios, and the silhouette fitted into N×N keeping its proportions, standing on the bottom edge. */
function describe(mask: Uint8Array, size = S): Shape {
  let x0 = size;
  let y0 = size;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!mask[y * size + x]) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = N / Math.max(bw, bh);
  const out = new Uint8Array(N * N);
  const offX = (N - bw * k) / 2;
  const offY = N - bh * k;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const sx = Math.floor(x0 + (i - offX + 0.5) / k);
      const sy = Math.floor(y0 + (j - offY + 0.5) / k);
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) out[j * N + i] = mask[sy * size + sx];
    }
  }
  return { mask: out, hRatio: bh / size, wRatio: bw / size };
}

/* -------------------------------------------------------------- templates -- */

interface Template {
  type: PieceSymbol;
  shape: Shape;
}

let templateCache: Promise<Template[]> | null = null;

/** The app's piece set as silhouettes, with the knight mirrored too (some sets face it the other way). */
function pieceTemplates(): Promise<Template[]> {
  templateCache ??= (async () => {
    const R = 128;
    const canvas = document.createElement('canvas');
    canvas.width = R;
    canvas.height = R;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const out: Template[] = [];
    for (const type of TYPES) {
      const img = await loadImage(pieceUrl('w', type));
      for (const mirrored of type === 'n' ? [false, true] : [false]) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, R, R);
        if (mirrored) ctx.setTransform(-1, 0, 0, 1, R, 0);
        ctx.drawImage(img, 0, 0, R, R);
        const data = ctx.getImageData(0, 0, R, R).data;
        const mask = new Uint8Array(S * S);
        for (let j = 0; j < S; j++) {
          for (let i = 0; i < S; i++) {
            const sx = Math.floor(((i + 0.5) / S) * R);
            const sy = Math.floor(((j + 0.5) / S) * R);
            mask[j * S + i] = data[(sy * R + sx) * 4 + 3] > 128 ? 1 : 0;
          }
        }
        out.push({ type, shape: describe(mask) });
      }
    }
    return out;
  })();
  return templateCache;
}

/* ---------------------------------------------------------------- naming -- */

function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let k = 0; k < a.length; k++) {
    if (a[k] && b[k]) inter++;
    if (a[k] || b[k]) union++;
  }
  return union ? inter / union : 0;
}

function classify(cells: Cell[], templates: Template[]) {
  const pieces = cells.filter((c) => c.silhouette);
  // Piece sets differ in size: scale the screenshot's heights so its tallest pieces match the kings.
  const heights = pieces.map((c) => c.silhouette!.hRatio).sort((a, b) => a - b);
  const kingH = templates.find((t) => t.type === 'k')!.shape.hRatio;
  const tall = heights.length ? heights[Math.floor((heights.length - 1) * 0.9)] : kingH;
  const scale = tall > 0 ? kingH / tall : 1;

  const doubtful: Cell[] = [];
  const named: { cell: Cell; type: PieceSymbol; sure: boolean; top: { type: PieceSymbol; d: number; h: number }[] }[] = [];
  for (const cell of pieces) {
    const s = cell.silhouette!;
    const scored = templates
      .map((t) => ({
        type: t.type,
        d: 1 - iou(s.mask, t.shape.mask) + 0.9 * Math.abs(s.hRatio * scale - t.shape.hRatio) + 0.4 * Math.abs(s.wRatio * scale - t.shape.wRatio),
      }))
      .sort((a, b) => a.d - b.d);
    const second = scored.find((x) => x.type !== scored[0].type);
    // An arrow shaft crosses the whole square; no piece does.
    const spans = s.hRatio > 0.9 || s.wRatio > 0.9;
    if (spans && scored[0].d > 0.4) {
      doubtful.push(cell);
      continue;
    }
    // Nothing like any piece: a mark on the board. Leave the square empty, but flag it.
    if (scored[0].d > 0.65) {
      doubtful.push(cell);
      continue;
    }
    const sure = !spans && scored[0].d < 0.55 && (!second || second.d - scored[0].d > 0.03);
    named.push({ cell, type: scored[0].type, sure, top: scored.slice(0, 3).map((x) => ({ ...x, h: s.hRatio * scale })) });
  }

  // Which way up: White's pawns (or pieces) below Black's means White is at the bottom.
  const meanRow = (color: Color, onlyPawns: boolean) => {
    const rows = named.filter((n) => n.cell.color === color && (!onlyPawns || n.type === 'p')).map((n) => n.cell.r);
    return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : null;
  };
  const pawnsKnown = named.filter((n) => n.type === 'p' && n.cell.color === 'w').length >= 2 && named.filter((n) => n.type === 'p' && n.cell.color === 'b').length >= 2;
  const wRow = meanRow('w', pawnsKnown);
  const bRow = meanRow('b', pawnsKnown);
  const flipped = wRow !== null && bRow !== null && wRow < bRow;

  const map: BoardMap = {};
  const uncertain: Square[] = [];
  const scores: Recognition['scores'] = {};
  for (const n of named) {
    const sq = flipped ? squareAt(7 - n.cell.c, n.cell.r) : squareAt(n.cell.c, 7 - n.cell.r);
    map[sq] = { color: n.cell.color, type: n.type };
    scores[sq] = n.top;
    if (!n.sure || (n.type === 'p' && (sq[1] === '1' || sq[1] === '8'))) uncertain.push(sq);
  }
  for (const cell of doubtful) uncertain.push(flipped ? squareAt(7 - cell.c, cell.r) : squareAt(cell.c, 7 - cell.r));
  return { map, flipped, uncertain, scores, empties: cells.filter((c) => c.why).map((c) => ({ r: c.r, c: c.c, why: c.why! })) };
}

/** The position turned 180°, for a board the detector read the wrong way up. */
export function rotate(map: BoardMap): BoardMap {
  const out: BoardMap = {};
  for (const [sq, p] of Object.entries(map) as [Square, NonNullable<BoardMap[Square]>][]) {
    const file = sq.charCodeAt(0) - 97;
    const rank = Number(sq[1]) - 1;
    out[squareAt(7 - file, 7 - rank)] = p;
  }
  return out;
}
