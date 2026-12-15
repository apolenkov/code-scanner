import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import { createUiServer } from "../../scan-deps/server.js";
import { createMutableArray } from "../mutable-collections.js";

export const TOKEN = "lifecycle-test-token";

export const SCAN_TIMEOUT_MS = 60_000;

const POLL_MS = 50;

export const AUTH_HEADERS = {
  "content-type": "application/json",
  "x-codescan-request": "1",
  "x-codescan-token": TOKEN,
};

export const roots = createMutableArray<string>();

export const stores = createMutableArray<ReturnType<typeof openHistory>>();

export const handles = createMutableArray<Awaited<ReturnType<typeof createUiServer>>>();

export const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "codescan-lifecycle-"));
  roots.push(root);
  return root;
};

const GIT_COMMAND = "/usr/bin/git";

export const git = (cwd: string, args: readonly string[]): void => {
  execFileSync(GIT_COMMAND, [...args], { cwd, stdio: "ignore" });
};

export const staticDir = async (root: string): Promise<string> => {
  const dir = join(root, "ui-dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>ui</title>");
  return dir;
};

export const get = (port: number, path: string): Promise<Response> =>
  fetch(`http://127.0.0.1:${String(port)}${path}`, {
    headers: { "x-codescan-token": TOKEN },
  });

export const waitForTerminal = async (
  store: ReturnType<typeof openHistory>,
  scanId: string,
): Promise<NonNullable<ReturnType<typeof store.getScan>>> => {
  const deadlineAt = Date.now() + SCAN_TIMEOUT_MS;
  const poll = async (): Promise<NonNullable<ReturnType<typeof store.getScan>>> => {
    const scan = store.getScan(scanId);
    if (scan?.finishedAt !== undefined) {
      return scan;
    }
    if (Date.now() > deadlineAt) {
      throw new Error(
        `scan ${scanId} still ${scan?.status ?? "absent"} after ${String(SCAN_TIMEOUT_MS)}ms`,
      );
    }
    await new Promise((resolvePoll) => setTimeout(resolvePoll, POLL_MS));
    return poll();
  };
  return poll();
};

async function splitStep0001(
  body: { outDir: string; files: readonly string[] },
  outDir: string,
): Promise<void> {
  body.files.forEach((file) => {
    {
      expect(existsSync(join(outDir, file))).toBe(true);
    }
  });
  const exportedFindings = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly { kind: string }[];
  };
  expect(exportedFindings.findings.some((row) => row.kind === "person-name")).toBe(true);
}

export interface SplitStep0002Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly manager: import("../../resume/run-manager.js").UiRunManager;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export async function splitStep0003(exported: Response, outDir: string): Promise<void> {
  const body = (await exported.json()) as {
    outDir: string;
    files: readonly string[];
  };
  expect(body.files).toEqual(
    expect.arrayContaining([
      "index.html",
      "findings.json",
      "summary.json",
      "remediation-plan.md",
      "fix-request.md",
      "findings.sarif",
      "findings.db",
    ]),
  );
  await splitStep0001(body, outDir);
}

export interface SplitStep0004Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0006Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0007Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly port: number;
  readonly root: string;
}

export interface SplitStep0008Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0009Context {
  readonly port: number;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly root: string;
}

export interface SplitStep0010Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0011Context {
  readonly handle: import("../../scan-deps/server.js").UiServerHandle;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly root: string;
}

export interface SplitStep0012Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0013Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0014Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0015Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0016Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0017Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0018Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0019Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0020Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0021Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0022Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0023Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export interface SplitStep0024Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly dbPath: string;
  readonly root: string;
  readonly path: string;
  readonly requestBody:
    | ((repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      })
    | (() => { detectorId: string });
  readonly repo: string;
  readonly code: string;
}

export type SplitObject0001Type = Pick<
  import("@codescan/history").OpenScanInput,
  "total" | "startedAt" | "request"
>;

export type SplitArray0001Type = {
  name: string;
  streams: string[];
  piMode: string;
  code: string;
}[];

export type SplitObject0002Type = Pick<
  {
    route: string;
    path: string;
    body: (repo: string) => {
      targetDir: string;
      streams: string[];
      ossTools: string[];
      resumeFrom: string;
    };
  },
  "route" | "path" | "body"
>;

export type SplitArray0002Type = (
  | {
      route: string;
      path: string;
      body: (repo: string) => {
        targetDir: string;
        streams: string[];
        ossTools: string[];
        resumeFrom: string;
      };
    }
  | { route: string; path: string; body: () => { detectorId: string } }
)[];
