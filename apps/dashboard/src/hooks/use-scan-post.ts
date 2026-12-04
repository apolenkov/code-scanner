import { useRef, useState } from "react";

import type { CreateScanResult, DashboardApi } from "../api/dashboard-api.js";
import type { CreateScanRequest } from "../api/types.js";
import type { FormError } from "../model/form-error.js";
import {
  serverErrorCode,
  serverErrorField,
  serverErrorIssues,
} from "../model/form-error.js";

/** The scan POST with its busy flag and error state. Returns null on a
 * transport error or a re-entrant call — the error (if any) is already
 * in state. */

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Optional error props stay absent when the server sent none: the type
 * keeps them exact, so `undefined` must not be assigned. */
const toFormError = (
  message: string,
  field: FormError["field"],
  code: string | undefined,
  issues: readonly string[] | undefined,
): FormError => ({
  message,
  field,
  ...(code === undefined ? {} : { code }),
  ...(issues === undefined ? {} : { issues }),
});

export const useScanPost = (api: DashboardApi) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // `busy` is React state: it is still false for a submit fired before the
  // re-render, so re-entrancy has to be guarded by a ref.
  const inFlight = useRef(false);
  const post = async (
    request: CreateScanRequest,
  ): Promise<CreateScanResult | null> => {
    if (inFlight.current) {
      return null;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      return await api.createScan(request);
    } catch (error_) {
      setError(
        toFormError(
          errorMessage(error_),
          serverErrorField(error_),
          serverErrorCode(error_),
          serverErrorIssues(error_),
        ),
      );
      return null;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return { busy, error, setError, post };
};
