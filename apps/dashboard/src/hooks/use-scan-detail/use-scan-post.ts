import { useState } from "react";

import type { CreateScanResult, DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { CreateScanRequest } from "../../api/types.js";
import type { FormError } from "../../model/file-adapter/form-error.js";
import {
  serverErrorCode,
  serverErrorField,
  serverErrorIssues,
} from "../../model/file-adapter/form-error.js";

/** The scan POST with its busy flag and error state. Returns null on a
 * transport error or a re-entrant call — the error (if any) is already
 * in state. */

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Optional error props stay absent when the server sent none: the type
 * keeps them exact, so `undefined` must not be assigned. */
interface FormErrorInput {
  readonly message: string;
  readonly field: FormError["field"];
  readonly code: string | undefined;
  readonly issues: readonly string[] | undefined;
}

const toFormError = ({ message, field, code, issues }: FormErrorInput): FormError => ({
  message,
  field,
  ...(code === undefined ? {} : { code }),
  ...(issues === undefined ? {} : { issues }),
});

const postError = (error: unknown): FormError =>
  toFormError({
    message: errorMessage(error),
    field: serverErrorField(error),
    code: serverErrorCode(error),
    issues: serverErrorIssues(error),
  });

export interface ScanPost {
  readonly busy: boolean;
  readonly error: FormError | null;
  readonly setError: (error: FormError | null) => void;
  readonly post: (request: CreateScanRequest) => Promise<CreateScanResult | null>;
}

export const useScanPost = (api: DashboardApi): ScanPost => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // `busy` is React state: it is still false for a submit fired before the
  // re-render, so re-entrancy has to be guarded by a synchronous token.
  const [guard, setGuard] = useState(() => new AbortController());
  const post = async (request: CreateScanRequest): Promise<CreateScanResult | null> => {
    if (guard.signal.aborted) {
      return null;
    }
    guard.abort();
    setBusy(true);
    setError(null);
    try {
      return await api.createScan(request);
    } catch (error_) {
      setError(postError(error_));
      return null;
    } finally {
      setGuard(new AbortController());
      setBusy(false);
    }
  };
  return { busy, error, setError, post };
};
