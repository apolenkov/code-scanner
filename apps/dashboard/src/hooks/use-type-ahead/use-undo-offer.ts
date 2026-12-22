import { useEffect, useState } from "react";

import type { CreateScanRequest } from "../../api/types.js";

/** The 8 s Undo offer after a queue cancel: `offerUndo` starts the window,
 * `takeUndo` consumes the request once (or yields null when it expired). */

const UNDO_MS = 8000;

export interface UndoOffer {
  readonly undoAvailable: boolean;
  readonly offerUndo: (request: CreateScanRequest) => void;
  readonly takeUndo: () => CreateScanRequest | null;
}

export const useUndoOffer = (): UndoOffer => {
  const [undoRequest, setUndoRequest] = useState<CreateScanRequest | null>(null);
  useEffect(() => {
    if (undoRequest === null) {
      return;
    }
    const timer = setTimeout(() => {
      setUndoRequest(null);
    }, UNDO_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [undoRequest]);
  return {
    undoAvailable: undoRequest !== null,
    offerUndo: (request: CreateScanRequest): void => {
      setUndoRequest(request);
    },
    takeUndo: (): CreateScanRequest | null => {
      if (undoRequest === null) {
        return null;
      }
      setUndoRequest(null);
      return undoRequest;
    },
  };
};
