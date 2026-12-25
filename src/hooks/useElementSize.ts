import { useLayoutEffect, useState } from 'react';

/**
 * Content-box size of an element, kept current with a ResizeObserver.
 * Returns a callback ref, so an element that unmounts and comes back (the
 * board area, after a visit to Settings) is observed again.
 */
export function useElementSize<T extends HTMLElement>() {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    if (!node) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);

  return [setNode, size] as const;
}
