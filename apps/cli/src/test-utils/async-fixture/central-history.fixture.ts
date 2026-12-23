import type {
  CustomDetectorSpec,
  Detector,
  DetectorId,
  Finding,
  GroupCompleted,
} from "@codescan/core";

import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import { buildRequestFingerprint } from "../../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import type { BuiltDetectors } from "../../stream-activity/wire-detectors.js";
import { SHA256_LENGTH } from "./test-values.fixture.js";

const findingsFor = (excerpt: string): readonly Finding[] => [
  {
    id: "finding-1234567890",
    paths: ["src/a.ts"],
    kind: "credential-secret",
    detectors: ["oss"],
    severity: "high",
    span: { startLine: 1, endLine: 1 },
    excerpt,
    confidence: "high",
    detectorVersion: "oss@0.1.0+gl:abcdef",
  },
];

const groupFor = (excerpt: string, sha256: string): GroupCompleted["scan"]["group"] => ({
  canonical: {
    path: "src/a.ts",
    absPath: "/repo/src/a.ts",
    mode: 0o10_0644,
    sha256,
    sizeBytes: Buffer.byteLength(excerpt),
  },
  members: [
    {
      path: "src/a.ts",
      absPath: "/repo/src/a.ts",
      mode: 0o10_0644,
      sha256,
      sizeBytes: Buffer.byteLength(excerpt),
    },
  ],
  paths: ["src/a.ts"],
});

const scanFor = (
  ...[excerpt, sha256, findings, perStream]: [
    excerpt: string,
    sha256: string,
    findings: readonly Finding[],
    perStream: Map<DetectorId, "checked" | "skipped" | "error">,
  ]
): GroupCompleted["scan"] => ({
  group: groupFor(excerpt, sha256),
  findings,
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream,
});

export const completedGroup = (excerpt: string): GroupCompleted => {
  const sha256 = "a".repeat(SHA256_LENGTH);
  const findings = findingsFor(excerpt);
  const perStream = new Map<DetectorId, "checked" | "skipped" | "error">([["oss", "checked"]]);
  return {
    sha256,
    paths: ["src/a.ts"],
    scan: scanFor(excerpt, sha256, findings, perStream),
    resumeKeys: [`${sha256}|oss`],
  };
};
export const request = {
  v: 1,
  streams: ["oss"],
  judge: "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "1".repeat(SHA256_LENGTH),
    roster: "2".repeat(SHA256_LENGTH),
    customSpecs: "3".repeat(SHA256_LENGTH),
  },
  detectors: ["oss@0.1.0+gl:abcdef"],
} as const;

export const HTTP_HEADER_ENV = "CODESCAN_HTTP_HEADER";

export const COMMAND_HEADER_ENV = "CODESCAN_COMMAND_HEADER";

export const GITLEAKS_DIGEST = "a".repeat(SHA256_LENGTH);

const CUSTOM_HTTP_ID = "custom-http";
const CUSTOM_COMMAND_ID = "custom-command";

export const customHttpSpec: Extract<CustomDetectorSpec, { kind: "http" }> = {
  id: CUSTOM_HTTP_ID,
  kind: "http",
  endpoint: "https://codescan.invalid/http",
  kindMap: { "*": "credential-secret" },
  headersEnv: { Authorization: HTTP_HEADER_ENV },
};

export const customCommandSpec: Extract<CustomDetectorSpec, { kind: "command" }> = {
  id: CUSTOM_COMMAND_ID,
  kind: "command",
  command: "codescan-custom-command",
  args: [],
  headersEnv: { Authorization: COMMAND_HEADER_ENV },
};

const customSpecs: readonly CustomDetectorSpec[] = [customHttpSpec, customCommandSpec];

export const fingerprintResolved: ResolvedInput = {
  config: {
    streams: ["agw", "pi", "oss", CUSTOM_HTTP_ID, CUSTOM_COMMAND_ID],
    maxFileBytes: 1_048_576,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: ".code-scanner-cache",
    reveal: false,
    noFail: false,
    allowCheckErrors: false,
    failOnSkip: false,
    piBatch: false,
    piProvider: TEST_PI_PROVIDER,
    customDetectors: customSpecs,
  },
  customSpecs,
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: ["CODESCAN_DOMAIN_SENTINEL"],
  roster: ["CODESCAN_ROSTER_SENTINEL"],
  inputNotices: [],
};

export const detector = (id: Detector["id"], version: string): Detector => ({
  id,
  version,
  scan: () => Promise.resolve({ status: "ok", findings: [] }),
});

export const fingerprintBuilt: BuiltDetectors = {
  detectors: [
    detector("agw", "agw@1.0.0"),
    detector("pi", "pi@1.0.0"),
    detector("oss", `oss@0.1.0+gl:${GITLEAKS_DIGEST}`),
    detector("custom-http", "custom-http@1.0.0"),
    detector("custom-command", "custom-command@1.0.0"),
  ],
  close: () => Promise.resolve(),
};

export const activeEnv = {
  AGW_API_KEY: "CODESCAN_AGW_KEY_SENTINEL",
  AGW_USER_ID: "CODESCAN_AGW_USER_SENTINEL",
  TEST_PI_API_KEY: "CODESCAN_PI_KEY_SENTINEL",
  PATH: "/codescan/path-sentinel",
  HOME: "/codescan/home-sentinel",
  TYPESAFE_API_KEY: "CODESCAN_JEV_KEY_SENTINEL",
  [HTTP_HEADER_ENV]: "CODESCAN_HTTP_KEY_SENTINEL",
  [COMMAND_HEADER_ENV]: "CODESCAN_COMMAND_KEY_SENTINEL",
};

export const fingerprint = (
  env: Readonly<Record<string, string | undefined>>,
  resolved: ResolvedInput = fingerprintResolved,
): ReturnType<typeof buildRequestFingerprint> =>
  buildRequestFingerprint(resolved, fingerprintBuilt, { env });
