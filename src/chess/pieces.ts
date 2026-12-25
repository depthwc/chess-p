/*
  Piece artwork: Colin M.L. Burnett's set ("Cburnett"), the one Wikipedia uses,
  triple-licensed GPLv2+/GFDL/BSD. Rendered to standalone SVG from the
  react-chessboard (MIT) component set; see src/assets/pieces.
*/
import bB from '@/assets/pieces/bB.svg';
import bK from '@/assets/pieces/bK.svg';
import bN from '@/assets/pieces/bN.svg';
import bP from '@/assets/pieces/bP.svg';
import bQ from '@/assets/pieces/bQ.svg';
import bR from '@/assets/pieces/bR.svg';
import wB from '@/assets/pieces/wB.svg';
import wK from '@/assets/pieces/wK.svg';
import wN from '@/assets/pieces/wN.svg';
import wP from '@/assets/pieces/wP.svg';
import wQ from '@/assets/pieces/wQ.svg';
import wR from '@/assets/pieces/wR.svg';
import type { Color, PieceSymbol } from './types';

const URLS: Record<string, string> = { bB, bK, bN, bP, bQ, bR, wB, wK, wN, wP, wQ, wR };

export function pieceUrl(color: Color, type: PieceSymbol): string {
  return URLS[`${color}${type.toUpperCase()}`];
}
