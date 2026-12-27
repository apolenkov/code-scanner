// Discovery port: the application layer declares the contract,
// infrastructure (git-discovery.adapter) implements it. Types live here,
// not in the adapter — the orchestrator cannot import infrastructure/
// (boundaries).

/** Only a display label. Git forbids .git as a tracked component, so
 * this prefix remains unambiguous in old path-and-mode manifests. */
export const BYTE_PATH_PREFIX = ".git/[bytes:";

/** A tracked file from the git index with its mode. */
export interface DiscoveredEntry {
  /** Repo-relative POSIX path, as in git output. */
  readonly path: string;
  readonly absPath: string;
  /** Git mode (octal value): 0o120000 symlink, 0o160000 gitlink,
   * 0o100644/0o100755 regular files. */
  readonly mode: number;
}

/** Port for enumerating tracked files of the repository. */
export interface FileDiscovery {
  list(repoRoot: string): Promise<readonly DiscoveredEntry[]>;
}
