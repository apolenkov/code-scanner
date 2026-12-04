import { useEffect, useRef, useState } from "react";

import type { CreateScanRequest } from "../api/types.js";

/** The 8 s Undo offer after a queue cancel: `offerUndo` starts the window,
 * `takeUndo` consumes the request once (or yields null when it expired). */

const UNDO_MS = 8000;

export const useUndoOffer = () => {
  const [undoRequest, setUndoRequest] = useState<CreateScanRequest | null>(
    null,
  );
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (undoTimer.current !== null) {
        clearTimeout(undoTimer.current);
      }
    },
    [],
  );
  const offer = (request: CreateScanRequest): void => {
    if (undoTimer.current !== null) {
      clearTimeout(undoTimer.current);
    }
    setUndoRequest(request);
    undoTimer.current = setTimeout(() => setUndoRequest(null), UNDO_MS);
  };
  const take = (): CreateScanRequest | null => {
    if (undoRequest === null) {
      return null;
    }
    if (undoTimer.current !== null) {
      clearTimeout(undoTimer.current);
    }
    setUndoRequest(null);
    return undoRequest;
  };
  return {
    undoAvailable: undoRequest !== null,
    offerUndo: offer,
    takeUndo: take,
  };
};
