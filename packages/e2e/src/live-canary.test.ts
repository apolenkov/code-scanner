// Live canary (tasks.md 5.4): opt-in connectivity + contract check against
// the REAL production services — AGW anonymize cycle and the pi slim
// profile. Not collected by the default suite (vitest.live.config.ts) and
// skipped unless LIVE=1 and the stream's credentials are exported; never runs
// in CI or the default `pnpm test` lane.
//
//   LIVE=1 AGW_API_KEY=… AGW_USER_ID=… LIVE_PI_BASE_URL=… LIVE_PI_PROVIDER_ID=… LIVE_PI_API_KEY_ENV=… LIVE_PI_MODEL_ID=… \
//     pnpm --filter @codescan/e2e test:live
//
// The canary text is synthetic (no real secrets, no real employee names —
// "Ivanov Ivan Ivanovich" is the standard placeholder). Evidence from a
// manual run is recorded in docs/evidence/ by the operator.

import { createHash } from "node:crypto";

import type { FileItem } from "@codescan/core";
import { AGW_CHUNK_CHARS, createAgwDetector, createPiDetector } from "@codescan/detectors";
import { describe, expect, it } from "vitest";

const LIVE = process.env.LIVE === "1";
const AGW_KEY = process.env.AGW_API_KEY;
const AGW_BASE_URL = process.env.AGW_BASE_URL;
const AGW_USER = process.env.AGW_USER_ID;
// Live pi provider: LIVE_PI_BASE_URL, LIVE_PI_PROVIDER_ID, LIVE_PI_API_KEY_ENV (the name of the
// variable that holds the key) and LIVE_PI_MODEL_ID — no defaults.
const PI_BASE_URL = process.env.LIVE_PI_BASE_URL ?? "";
const PI_PROVIDER_ID = process.env.LIVE_PI_PROVIDER_ID;
const PI_API_KEY_ENV = process.env.LIVE_PI_API_KEY_ENV;
const PI_MODEL_ID = process.env.LIVE_PI_MODEL_ID;
const PI_READY =
  PI_PROVIDER_ID !== undefined &&
  PI_API_KEY_ENV !== undefined &&
  PI_MODEL_ID !== undefined &&
  (process.env[PI_API_KEY_ENV] ?? "") !== "";

const CANARY_TIMEOUT_MS = 300_000;

/** One-line canary: a placeholder FIO + a marker — nothing sensitive. */
const CANARY_TEXT = "// Ответственный: Иванов Иван Иванович\n// Коммерческая тайна\n";

const fileOf = (root: string, name: string, text: string): FileItem => ({
  path: name,
  absPath: `${root}/${name}`,
  sha256: createHash("sha256").update(text, "utf8").digest("hex"),
  sizeBytes: Buffer.byteLength(text, "utf8"),
  text,
});

const canaryFile = (root: string): FileItem => fileOf(root, "canary.ts", CANARY_TEXT);

/** A full-size AGW chunk of token-dense text (CJK: ~3 UTF-8 bytes and
 * often more than one model token per char) with the canary on its LAST
 * line: finding it proves AGW reads the whole field, i.e. the char limit —
 * not a hidden token cap — is what bounds a chunk (docs/adr/0004). */
const denseChunkWithTailCanary = (): string => {
  const tail = "\n// Ответственный: Иванов Иван Иванович\n";
  const line = Array.from({ length: 40 }, (_, i) =>
    String.fromCodePoint(0x4e_00 + ((i * 131) % 20_000)),
  ).join("");
  const repeat = Math.ceil(AGW_CHUNK_CHARS / (line.length + 1)) + 1;
  const filler = Array.from({ length: repeat }, () => `${line}\n`).join("");
  return filler.slice(0, AGW_CHUNK_CHARS - tail.length) + tail;
};

const agwReady =
  LIVE && AGW_KEY !== undefined && AGW_USER !== undefined && AGW_BASE_URL !== undefined;

const agwDetector = () =>
  createAgwDetector({
    apiKey: AGW_KEY ?? "",
    userId: AGW_USER ?? "",
    baseUrl: AGW_BASE_URL ?? "",
  });

const scanAgw = async (file: FileItem) => {
  const result = await agwDetector().scan({
    item: file,
    signal: new AbortController().signal,
  });
  expect(result.status).toBe("ok");
  return result.status === "ok" ? result.findings : [];
};

const agwCanaryScan = async (): Promise<void> => {
  const findings = await scanAgw(canaryFile("/tmp"));
  expect(findings.some((f: { readonly kind: string }) => f.kind === "person-name")).toBe(true);
};

const agwDenseScan = async (): Promise<void> => {
  const text = denseChunkWithTailCanary();
  expect(text).toHaveLength(AGW_CHUNK_CHARS);
  const findings = await scanAgw(fileOf("/tmp", "dense.ts", text));
  expect(
    findings.some(
      (f: { readonly kind: string; readonly excerpt?: string }) =>
        f.kind === "person-name" && (f.excerpt ?? "").includes("Иванов"),
    ),
  ).toBe(true);
};

const piCanaryScan = async (): Promise<void> => {
  const detector = createPiDetector({
    provider: {
      baseUrl: PI_BASE_URL,
      providerId: PI_PROVIDER_ID ?? "",
      apiKeyEnv: PI_API_KEY_ENV ?? "",
      modelId: PI_MODEL_ID ?? "",
    },
  });
  const result = await detector.scan({
    item: canaryFile("/tmp"),
    signal: new AbortController().signal,
  });
  // Contract proof, not content proof: the slim profile must answer
  // with parseable verdicts — a graceful "error" status still means
  // the integration is broken, not that the file is clean.
  expect(result.status).toBe("ok");
};

const agwCanaryTest = (): void => {
  it.skipIf(!agwReady)(
    "agw: submit→poll→mapping finds PERSON in the canary",
    { timeout: CANARY_TIMEOUT_MS },
    agwCanaryScan,
  );
};

const agwDenseTest = (): void => {
  it.skipIf(!agwReady)(
    "agw: the tail of a full chunk of token-dense text is still read",
    { timeout: CANARY_TIMEOUT_MS },
    agwDenseScan,
  );
};

const piCanaryTest = (): void => {
  it.skipIf(!(LIVE && PI_READY))(
    "pi: slim profile returns a completed scan of the canary",
    { timeout: CANARY_TIMEOUT_MS },
    piCanaryScan,
  );
};

describe("live canary", () => {
  agwCanaryTest();
  agwDenseTest();
  piCanaryTest();
});
