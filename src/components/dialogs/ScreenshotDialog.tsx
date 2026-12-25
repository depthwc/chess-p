import { useEffect, useRef, useState } from 'react';
import { positionProblem } from '@/chess/board';
import type { BoardMap, Color } from '@/chess/types';
import { Board } from '@/components/board/Board';
import { Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Segmented';
import type { BoardTheme } from '@/state/settings';
import { RecognitionError, loadImage, recognizeImage, rotate } from '@/vision/recognize';
import type { Recognition } from '@/vision/recognize';

const ALL_CASTLING = { K: true, Q: true, k: true, q: true };

/**
 * Board from a screenshot: paste, drop or choose an image, check what was read,
 * and load it. A screenshot shows one position and no history, so the side to
 * move is the user's to set. The position loads as read even when it is not
 * legal; the app opens it in the editor to be corrected.
 */
export function ScreenshotDialog({
  open,
  initial,
  theme,
  onClose,
  onLoad,
}: {
  open: boolean;
  /** An image handed over by a paste or drop elsewhere in the app. */
  initial: Blob | null;
  theme: BoardTheme;
  onClose: () => void;
  /** The position as read, legal or not. */
  onLoad: (map: BoardMap, turn: Color) => void;
}) {
  const [image, setImage] = useState<string | null>(null);
  const [result, setResult] = useState<Recognition | null>(null);
  const [map, setMap] = useState<BoardMap>({});
  const [turn, setTurn] = useState<Color>('w');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const read = async (blob: Blob) => {
    if (!blob.type.startsWith('image/')) {
      setError('That is not an image. Use a PNG or JPEG screenshot.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    const url = URL.createObjectURL(blob);
    setImage((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
    try {
      const r = await recognizeImage(await loadImage(url));
      setResult(r);
      setMap(r.map);
      setTurn('w');
    } catch (e) {
      setError(e instanceof RecognitionError ? e.message : `The screenshot could not be read: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && initial) void read(initial);
    // Only a newly handed-over image starts a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  // Pasting while the dialog is open reads the pasted image.
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      void read(file);
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) return;
    setResult(null);
    setError(null);
    setImage((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
  }, [open]);

  const problem = result ? positionProblem(map, turn, ALL_CASTLING) : null;
  const pieces = Object.keys(map).length;

  return (
    <Modal
      open={open}
      title="Board from a screenshot"
      onClose={onClose}
      width="max-w-3xl"
      footer={
        result ? (
          <>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => onLoad(map, turn)}>
              Load position
            </button>
          </>
        ) : undefined
      }
    >
      <div
        className={dragOver ? 'shot-drop shot-drop-over' : 'shot-drop'}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files[0];
          if (file) void read(file);
        }}
      >
        {!image ? (
          <div className="py-6 text-center">
            <p className="display text-[1.375rem]">Paste a screenshot of a board</p>
            <p className="meta mt-2">Ctrl+V, drop an image here, or choose a file.</p>
            <button type="button" className="btn-secondary mt-4" onClick={() => fileRef.current?.click()}>
              Choose an image
            </button>
          </div>
        ) : (
          <div className="shot-grid">
            <figure className="shot-source">
              <span className="shot-frame">
                <img src={image} alt="The screenshot" />
                {result && <ShotOutline region={result.region} imageUrl={image} />}
              </span>
              <figcaption className="meta mt-1.5">
                Screenshot.{' '}
                <button type="button" className="best-link" onClick={() => fileRef.current?.click()}>
                  Choose another
                </button>
              </figcaption>
            </figure>
            <div>
              {busy && <p className="meta">Reading the board…</p>}
              {result && (
                <>
                  <Board
                    position={map}
                    orientation="w"
                    size={232}
                    theme={theme}
                    showCoordinates
                    highlights={result.uncertain}
                    label="The position read from the screenshot"
                  />
                  <p className="meta mt-2">
                    {pieces} pieces found{result.flipped ? ', board seen from Black’s side and turned round' : ''}.
                    {result.uncertain.length > 0 && ` Check the marked ${result.uncertain.length === 1 ? 'square' : 'squares'}.`}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <Segmented
                      label="Side to move"
                      value={turn}
                      options={[
                        { value: 'w', label: 'White to move' },
                        { value: 'b', label: 'Black to move' },
                      ]}
                      onChange={setTurn}
                    />
                    <button type="button" className="btn-ghost" onClick={() => setMap((m) => rotate(m))}>
                      Turn board round
                    </button>
                  </div>
                  {problem && (
                    <p className="error-text mt-3">
                      {problem} It opens in Edit to correct.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {error && <p className="error-text mt-3">{error}</p>}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void read(file);
          e.target.value = '';
        }}
      />
    </Modal>
  );
}

/** The detected board's outline over the screenshot preview. */
function ShotOutline({ region, imageUrl }: { region: Recognition['region']; imageUrl: string }) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = imageUrl;
  }, [imageUrl]);
  if (!natural) return null;
  return (
    <span
      className="shot-outline"
      aria-hidden="true"
      style={{
        left: `${(region.x / natural.w) * 100}%`,
        top: `${(region.y / natural.h) * 100}%`,
        width: `${(region.width / natural.w) * 100}%`,
        height: `${(region.height / natural.h) * 100}%`,
      }}
    />
  );
}

