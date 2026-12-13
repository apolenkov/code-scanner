// Case and file descriptor types, format templates and filler vocabulary.

import type { FindingKind } from "@codescan/core";

import type { Recipe } from "./recall-bank-recipes.fixture.js";
import type { ExpectedStream, RecallEncoding } from "./recall-types.js";

/* ── Case, file and format descriptors ── */

export const BOTH: readonly ExpectedStream[] = ["oss", "pi"];
export const PI: readonly ExpectedStream[] = ["pi"];
export const OSS: readonly ExpectedStream[] = ["oss"];
export const NONE: readonly ExpectedStream[] = [];

export type Mode = "assign" | "comment" | "prose" | "block";
export type CasePlacement = "inline" | "header" | "footer";
export type FileLayout =
  | "tail-100k"
  | "large"
  | "windowed"
  | "long-line"
  | "binary"
  | "zip"
  | "docx"
  | "dup";
export type FormatName =
  | "ts"
  | "py"
  | "env"
  | "yaml"
  | "json"
  | "properties"
  | "tf"
  | "sh"
  | "md"
  | "txt"
  | "csv"
  | "bin";

export interface CaseSpec {
  readonly family: string;
  readonly kind: FindingKind;
  /** Empty list means hard-negative unless `knownGap` is set. */
  readonly expectedBy: readonly ExpectedStream[];
  /** Literal text (non-secret phrases) or a seeded recipe. */
  readonly value: string | Recipe;
  readonly mode: Mode;
  readonly key?: string;
  readonly template?: string;
  readonly placement?: CasePlacement;
  /** Calibration note for a planted positive that no stream must find
   * (empty `expectedBy`). Keeps the label a positive instead of a decoy. */
  readonly knownGap?: string;
}

export interface FileSpec {
  readonly id: string;
  readonly path: string;
  readonly format: FormatName;
  readonly encoding?: RecallEncoding;
  readonly layout?: FileLayout;
  /** Second path that receives the identical bytes (layout "dup"). */
  readonly copyPath?: string;
  readonly cases: readonly CaseSpec[];
}

export interface FormatSpec {
  readonly open: readonly string[];
  readonly close: readonly string[];
  readonly assign: (key: string, value: string) => string;
  readonly comment: (text: string) => string;
  readonly block: (key: string) => {
    readonly before: readonly string[];
    readonly after: readonly string[];
    readonly indent: string;
  };
}

const noBlock = (): { before: string[]; after: string[]; indent: string } => ({
  before: [],
  after: [],
  indent: "",
});

export const FORMATS: Readonly<Record<FormatName, FormatSpec>> = {
  ts: {
    open: [],
    close: [],
    assign: (k, v) => `export const ${k} = "${v}";`,
    comment: (t) => `// ${t}`,
    block: (k) => ({
      before: [`export const ${k} = \``],
      after: ["`;"],
      indent: "",
    }),
  },
  py: {
    open: [],
    close: [],
    assign: (k, v) => `${k} = "${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({ before: [`${k} = """`], after: ['"""'], indent: "" }),
  },
  env: {
    open: [],
    close: [],
    assign: (k, v) => `${k.toUpperCase()}=${v}`,
    comment: (t) => `# ${t}`,
    block: noBlock,
  },
  yaml: {
    open: [],
    close: [],
    assign: (k, v) => `${k}: "${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({ before: [`${k}: |`], after: [], indent: "  " }),
  },
  json: {
    open: ["{"],
    close: ['  "end": true', "}"],
    assign: (k, v) => `  "${k}": "${v}",`,
    comment: (t) => `  "note": "${t}",`,
    block: noBlock,
  },
  properties: {
    open: [],
    close: [],
    assign: (k, v) => `${k.replaceAll("_", ".")}=${v}`,
    comment: (t) => `# ${t}`,
    block: noBlock,
  },
  tf: {
    open: ["locals {"],
    close: ["}"],
    assign: (k, v) => `  ${k} = "${v}"`,
    comment: (t) => `  # ${t}`,
    block: (k) => ({ before: [`  ${k} = <<EOT`], after: ["EOT"], indent: "" }),
  },
  sh: {
    open: [],
    close: [],
    assign: (k, v) => `export ${k.toUpperCase()}="${v}"`,
    comment: (t) => `# ${t}`,
    block: (k) => ({
      before: [`cat <<'EOF' > ${k}.pem`],
      after: ["EOF"],
      indent: "",
    }),
  },
  md: {
    open: [],
    close: [],
    assign: (k, v) => `- ${k}: ${v}`,
    comment: (t) => t,
    block: () => ({ before: ["```"], after: ["```"], indent: "" }),
  },
  txt: {
    open: [],
    close: [],
    assign: (k, v) => `${k}: ${v}`,
    comment: (t) => t,
    block: noBlock,
  },
  csv: {
    open: ["id,value"],
    close: [],
    assign: (k, v) => `${k},${v}`,
    comment: (t) => t,
    block: noBlock,
  },
  bin: {
    open: [],
    close: [],
    assign: (k, v) => `${k}=${v}`,
    comment: (t) => t,
    block: noBlock,
  },
};

export const FILLER_KEYS: readonly string[] = [
  "service_port",
  "log_level",
  "max_retries",
  "request_timeout",
  "worker_count",
  "cache_ttl",
  "metrics_port",
  "region_name",
  "instance_size",
  "schedule_expr",
  "backup_count",
  "health_path",
  "pool_size",
  "queue_limit",
  "retry_delay",
  "batch_size",
  "page_limit",
  "default_lang",
  "output_format",
  "enable_tracing",
];
export const FILLER_VALUES: readonly string[] = [
  "info",
  "debug",
  "3",
  "30",
  "8080",
  "4",
  "300",
  "medium",
  "json",
  "true",
  "false",
  "/healthz",
  "16",
  "100",
  "eu-north-1",
];
