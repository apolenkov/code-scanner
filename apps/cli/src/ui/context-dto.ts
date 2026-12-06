/** Wire types of the finding-context and health endpoints. */

/** One file line of a finding-context window. */
export interface ApiContextLine {
  readonly n: number;
  readonly text: string;
  readonly truncated: boolean;
}

/** Hit span the window was cut around (1-based, inclusive). */
export interface ApiContextHit {
  readonly start: number;
  readonly end: number;
}

/** Finding-context response: window lines plus the sha256 of the decoded
 * blob text the line numbers refer to. No finding content is stored. */
export interface ApiContextResponse {
  readonly hit: ApiContextHit;
  readonly hitLine: number;
  readonly fileSha: string;
  readonly lines: readonly ApiContextLine[];
}

/** Health response: liveness plus whether the context endpoint serves
 * file lines (false under `--no-auth`). */
export interface ApiHealth {
  readonly ok: true;
  readonly context: boolean;
}
