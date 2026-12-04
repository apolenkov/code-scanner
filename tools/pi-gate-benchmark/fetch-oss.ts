/// <reference types="node" />

// On-demand public-OSS layer for the Pi-gate benchmark corpus. Twelve
// files from MIT / Apache-2.0 repositories, each pinned by commit SHA in
// the URL and by SHA-256 of the exact bytes. Nothing is committed to the
// repository: files land in `<repo>/oss/` at benchmark time. Only the
// standard library (global fetch, node:crypto) is used.

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { CorpusLanguage } from "./render.js";

export interface OssPin {
  readonly repo: string;
  readonly commit: string;
  readonly path: string;
  readonly target: string;
  readonly language: CorpusLanguage;
  readonly license: "MIT" | "Apache-2.0";
  readonly sha256: string;
  readonly bytes: number;
}

const LICENSE_MIT = "MIT";
const LICENSE_APACHE = "Apache-2.0";

/** Twelve pins, verified 2026-10-03 (commit SHAs resolve the refs in
 * parentheses; `sha256` is over the exact downloaded bytes). */
export const OSS_PINS: readonly OssPin[] = [
  {
    repo: "axios/axios",
    commit: "e5a33366d75b65f88052b230b103731eb7dcb793",
    path: "lib/cancel/CanceledError.js",
    target: "ts/oss-axios-canceled-error.js",
    language: "ts",
    license: LICENSE_MIT,
    sha256: "e65016b25969fed98af22824b8b65ea9668d0df235d3a5d246d0a84d2639ee05",
    bytes: 697,
  },
  {
    repo: "axios/axios",
    commit: "e5a33366d75b65f88052b230b103731eb7dcb793",
    path: "lib/helpers/toFormData.js",
    target: "ts/oss-axios-to-form-data.js",
    language: "ts",
    license: LICENSE_MIT,
    sha256: "366713d86b94d8837704ae9a6a5ef30280a9e58d81b7641b85d6b014c3b46326",
    bytes: 6116,
  },
  {
    repo: "psf/requests",
    commit: "611c6162cbc4ac2020a2f91c7cfa4f3abf9bbb60",
    path: "src/requests/status_codes.py",
    target: "py/oss-requests-status-codes.py",
    language: "py",
    license: LICENSE_APACHE,
    sha256: "1950f47c89cf18019787e07d8ce48f66d6b38e622f7d94d70a90247fee6c040e",
    bytes: 4351,
  },
  {
    repo: "psf/requests",
    commit: "611c6162cbc4ac2020a2f91c7cfa4f3abf9bbb60",
    path: "src/requests/structures.py",
    target: "py/oss-requests-structures.py",
    language: "py",
    license: LICENSE_APACHE,
    sha256: "ba9460c39078f25e6f1d2a24ac941ac6f8d2ee97197fa8c8d0c262d8a1e67a02",
    bytes: 4134,
  },
  {
    repo: "stretchr/testify",
    commit: "87a7b9d57689f6579db2da795ab8deeab29cb724",
    path: "assert/http_assertions.go",
    target: "go/oss-testify-http-assertions.go",
    language: "go",
    license: LICENSE_MIT,
    sha256: "6d651a63c225bf3d4683381327706cce64985085d171fa5c01033121ddc48ec9",
    bytes: 5724,
  },
  {
    repo: "stretchr/testify",
    commit: "87a7b9d57689f6579db2da795ab8deeab29cb724",
    path: "assert/forward_assertions.go",
    target: "go/oss-testify-forward-assertions.go",
    language: "go",
    license: LICENSE_MIT,
    sha256: "f171cf6c9c97917b0b2ae267395a6e8150fc05e1d4d201e1435c6344eaf52976",
    bytes: 428,
  },
  {
    repo: "ohmyzsh/ohmyzsh",
    commit: "4d4cfc287e9d887b81242c0e431b5f49f9cec5c1",
    path: "lib/history.zsh",
    target: "sh/oss-ohmyzsh-history.sh",
    language: "sh",
    license: LICENSE_MIT,
    sha256: "82e8491f4cbda2fa19c49f026d43db49c918d9cb7dfcd0b86fc09469f06a180a",
    bytes: 1730,
  },
  {
    repo: "ohmyzsh/ohmyzsh",
    commit: "4d4cfc287e9d887b81242c0e431b5f49f9cec5c1",
    path: "lib/clipboard.zsh",
    target: "sh/oss-ohmyzsh-clipboard.sh",
    language: "sh",
    license: LICENSE_MIT,
    sha256: "8fc63657c6a9c3eb58d57fec11a83053edbcc0308cf8902672e235d07797f564",
    bytes: 4154,
  },
  {
    repo: "kubernetes/examples",
    commit: "d6b8cd27eacb51e651a1aa6f7c190a28713eff6e",
    path: "web/guestbook/frontend-deployment.yaml",
    target: "k8s/oss-guestbook-frontend-deployment.yaml",
    language: "yaml",
    license: LICENSE_APACHE,
    sha256: "32f89da7eaa127c26f4dbf5086fb7985eb60789004da8ed969100a27a1dd9d69",
    bytes: 1265,
  },
  {
    repo: "kubernetes/examples",
    commit: "d6b8cd27eacb51e651a1aa6f7c190a28713eff6e",
    path: "web/guestbook/redis-master-deployment.yaml",
    target: "k8s/oss-guestbook-redis-master-deployment.yaml",
    language: "yaml",
    license: LICENSE_APACHE,
    sha256: "7b0b50088107fdecb099e3029e50a81341025e788028efd0666d4c4918f78a09",
    bytes: 612,
  },
  {
    repo: "terraform-aws-modules/terraform-aws-security-group",
    commit: "b3c1b2e8beff9671960f874f5569d77c803b0127",
    path: "outputs.tf",
    target: "tf/oss-security-group-outputs.tf",
    language: "tf",
    license: LICENSE_APACHE,
    sha256: "6a1f7632a29036024a35120a9290a92ff5342fd93af25f49c40e27acb5e025b6",
    bytes: 779,
  },
  {
    repo: "terraform-aws-modules/terraform-aws-security-group",
    commit: "b3c1b2e8beff9671960f874f5569d77c803b0127",
    path: "versions.tf",
    target: "tf/oss-security-group-versions.tf",
    language: "tf",
    license: LICENSE_APACHE,
    sha256: "633773149b381fe05997371f0bb5f29960cad616863ef3486748a1b77a952625",
    bytes: 274,
  },
];

export const pinUrl = (pin: OssPin): string =>
  `${RAW_BASE}/${pin.repo}/${pin.commit}/${pin.path}`;

const RAW_BASE = "https://raw.githubusercontent.com";
const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const SHORT_SHA_LENGTH = 7;

const sha256Hex = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

export interface OssFetchResult {
  readonly pin: OssPin;
  readonly bytes: Uint8Array;
}

/** Download every pin and verify size + SHA-256. Throws on first mismatch:
 * a partially fetched OSS layer must never silently join the corpus. */
export const fetchOssPins = async (
  pins: readonly OssPin[] = OSS_PINS,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<readonly OssFetchResult[]> => {
  const out: OssFetchResult[] = [];
  for (const pin of pins) {
    const response = await fetch(pinUrl(pin), {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!response.ok) {
      throw new Error(
        `OSS fetch failed: ${pinUrl(pin)} -> HTTP ${response.status}`,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== pin.bytes || sha256Hex(bytes) !== pin.sha256) {
      throw new Error(
        `OSS pin mismatch: ${pin.repo}@${pin.commit.slice(0, SHORT_SHA_LENGTH)} ${pin.path}`,
      );
    }
    out.push({ pin, bytes });
  }
  return out;
};

interface OssLayer {
  readonly files: readonly { readonly path: string; readonly sha256: string }[];
}

/** Write a verified OSS layer into the scanned tree (`<repoDir>/<target>`
 * — fetched at benchmark time, never committed to this repository). */
export const writeOssLayer = async (
  repoDir: string,
  fetched: readonly OssFetchResult[],
): Promise<OssLayer> => {
  const files: { readonly path: string; readonly sha256: string }[] = [];
  for (const { pin, bytes } of fetched) {
    const absolute = join(repoDir, pin.target);
    await mkdir(join(absolute, ".."), { recursive: true });
    await writeFile(absolute, bytes);
    files.push({ path: pin.target, sha256: sha256Hex(bytes) });
  }
  return { files };
};
