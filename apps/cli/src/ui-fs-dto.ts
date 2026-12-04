export interface ApiFsEntry {
  readonly name: string;
  readonly path: string;
  readonly isGit: boolean;
}

export interface ApiFsListing {
  readonly path: string;
  readonly parent: string | null;
  readonly entries: readonly ApiFsEntry[];
  readonly truncated?: boolean;
}
