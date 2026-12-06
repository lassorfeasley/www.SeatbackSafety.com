import { useLayoutEffect, useRef } from 'react';

// The canvas sets requested only for the first drawn crop on a new face.
// Consume it once, including when Undo restores the original crop object.
export function useFirstCropSnap(requested: boolean, snap: () => void) {
  const consumed = useRef(false);
  useLayoutEffect(() => {
    if (requested && !consumed.current) {
      consumed.current = true;
      snap();
    }
  }, [requested, snap]);
}
