import {
  lstat,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { stableStringify } from "./deterministic-json.js";
import {
  makeSummary,
  PI_DISABLED,
  realRename,
  realWriteFile,
  registerCleanup,
  tempDir,
} from "./report-writer.fixture.js";
import {
  renderHtml,
  REPORT_JSON_MARKER,
  writeReport,
} from "./report-writer.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./report-writer.fs-mock.fixture.js")).mockNodeFsPromises(
    importOriginal,
  ),
);
registerCleanup();

describe("writeReport atomicity", () => {
  const payload = (target: string): Parameters<typeof writeReport>[1] => ({
    findings: [],
    files: [],
    summary: { ...makeSummary(), target },
    htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
    target,
    pi: PI_DISABLED,
  });

  it("rejects summary Pi metadata that diverges from the report block before creating the output dir", async () => {
    const root = await tempDir();
    const coverageDir = join(root, "coverage-report");
    const provenanceDir = join(root, "provenance-report");
    const valid = payload("/repo");
    const mismatchedCoverage: typeof valid = {
      ...valid,
      summary: {
        ...valid.summary,
        piCoverage: {
          ...valid.summary.piCoverage,
          eligible: valid.summary.piCoverage.eligible + 1,
        },
      },
    };
    const mismatchedProvenance: typeof valid = {
      ...valid,
      summary: {
        ...valid.summary,
        piProvenance: {
          providerId: "relay",
          modelId: "pi-model",
          modelRevision: "unknown",
          routeFingerprint: "unknown",
          detectorVersion: "pi@1",
          contractVersion: "pi-review-v1",
        },
      },
    };

    expect(() => renderHtml(mismatchedCoverage)).toThrow(
      "summary Pi metadata must match report Pi data",
    );
    for (const [dir, input] of [
      [coverageDir, mismatchedCoverage],
      [provenanceDir, mismatchedProvenance],
    ] as const) {
      await expect(writeReport(dir, input)).rejects.toThrow(
        "summary Pi metadata must match report Pi data",
      );
      await expect(stat(dir)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("writes every doc 0600 inside a 0700 dir and leaves no tmp files", async () => {
    const dir = await tempDir();
    const paths = await writeReport(dir, payload("/repo"));

    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    for (const path of paths) {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
    expect(
      (await readdir(dir)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  const snapshot = async (dir: string): Promise<Map<string, string>> =>
    new Map(
      await Promise.all(
        (await readdir(dir))
          .sort()
          .map(
            async (name) =>
              [name, await readFile(join(dir, name), "utf8")] as const,
          ),
      ),
    );

  const tmpNames = async (dir: string): Promise<string[]> =>
    (await readdir(dir)).filter((name) => name.endsWith(".tmp")).sort();

  it("a planted symlink at a predictable tmp name is never followed or published", async () => {
    const root = await tempDir();
    const dir = join(root, "report");
    const outside = join(root, "outside.txt");
    await writeReport(dir, payload("/repo-old"));
    await writeFile(outside, "SENTINEL");

    // The review reproducer: a symlink pre-created where the old
    // predictable tmp name would land. An exclusive, unpredictable tmp
    // create must not touch it — the write succeeds and the link stays
    // inert instead of overwriting its target and being renamed onto
    // the artifact.
    const planted = join(dir, `findings.json.${process.pid}.tmp`);
    await symlink(outside, planted, "file");

    await writeReport(dir, payload("/repo-new"));

    expect(await readFile(outside, "utf8")).toBe("SENTINEL");
    // The plant is foreign — left alone, still a link to the sentinel.
    expect((await lstat(planted)).isSymbolicLink()).toBe(true);
    expect(await readFile(planted, "utf8")).toBe("SENTINEL");
    // The published artifact is a real file, not the renamed symlink.
    const published = join(dir, "findings.json");
    expect((await lstat(published)).isSymbolicLink()).toBe(false);
    const summary = JSON.parse(
      await readFile(join(dir, "summary.json"), "utf8"),
    ) as { target: string };
    expect(summary.target).toBe("/repo-new");
  });

  it("a failed tmp create keeps the previous report and foreign tmp files byte-for-byte", async () => {
    const root = await tempDir();
    const dir = join(root, "report");
    await writeReport(dir, payload("/repo-old"));
    const before = await snapshot(dir);

    // Foreign lookalikes at the old predictable names — a regular file
    // and a symlink out of the report dir. A failed write may only
    // unlink a tmp file this call created; these are not ours.
    const foreignFile = join(dir, `summary.json.${process.pid}.tmp`);
    await writeFile(foreignFile, "FOREIGN-BYTES");
    const outside = join(root, "outside.txt");
    await writeFile(outside, "OUT");
    const foreignLink = join(dir, `findings.json.${process.pid}.tmp`);
    await symlink(outside, foreignLink, "file");

    // Exclusive create fails (EEXIST) for every tmp path — the write
    // dies before rename, so prior artifacts must be untouched.
    vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        const error = new Error(
          "tmp name already taken",
        ) as NodeJS.ErrnoException;
        error.code = "EEXIST";
        throw error;
      }
      return realWriteFile(path, ...rest);
    });
    await expect(writeReport(dir, payload("/repo-new"))).rejects.toThrow(
      "tmp name already taken",
    );

    for (const [name, content] of before) {
      expect(await readFile(join(dir, name), "utf8")).toBe(content);
    }
    expect(await readFile(foreignFile, "utf8")).toBe("FOREIGN-BYTES");
    expect((await lstat(foreignLink)).isSymbolicLink()).toBe(true);
    expect(await readFile(foreignLink, "utf8")).toBe("OUT");
    // Promise.all rejects on the first failure — sibling writeDocs may
    // still be in flight; keep the mock armed and wait for them to
    // settle, then only the planted names may remain.
    await expect
      .poll(() => tmpNames(dir))
      .toEqual([
        `findings.json.${process.pid}.tmp`,
        `summary.json.${process.pid}.tmp`,
      ]);
  });

  it("a failed rename unlinks only the tmp file this call created", async () => {
    const dir = await tempDir();
    await writeReport(dir, payload("/repo-old"));
    const before = await snapshot(dir);

    const foreign = `index.html.${process.pid}.tmp`;
    await writeFile(join(dir, foreign), "NOT-OURS");

    vi.mocked(rename).mockImplementation(async (oldPath, newPath) => {
      if (typeof oldPath === "string" && oldPath.endsWith(".tmp")) {
        throw new Error("rename blocked");
      }
      return realRename(oldPath, newPath);
    });
    await expect(writeReport(dir, payload("/repo-new"))).rejects.toThrow(
      "rename blocked",
    );

    // Sibling writeDocs can still be in flight after the rejection —
    // the mock stays armed (afterEach restores it) so no late rename
    // slips through while their cleanup settles.
    await expect.poll(() => tmpNames(dir)).toEqual([foreign]);
    for (const [name, content] of before) {
      expect(await readFile(join(dir, name), "utf8")).toBe(content);
    }
    expect(await readFile(join(dir, foreign), "utf8")).toBe("NOT-OURS");
  });

  it("two concurrent writeReport calls to the same directory do not collide", async () => {
    const dir = await tempDir();
    // Stall every tmp write so both calls' creates are genuinely in
    // flight together — pid-keyed names would share a single path.
    vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        await delay(25);
      }
      return realWriteFile(path, ...rest);
    });
    const first = payload("/repo-a");
    const second = payload("/repo-b");

    await Promise.all([writeReport(dir, first), writeReport(dir, second)]);

    // Per-file atomicity: each artifact ends as one coherent document,
    // never a torn mix of the two writes, and no tmp file is stranded.
    const summary = await readFile(join(dir, "summary.json"), "utf8");
    expect([
      stableStringify(first.summary),
      stableStringify(second.summary),
    ]).toContain(summary);
    const published = (await readdir(dir)).sort();
    expect(published).toEqual(
      [
        "findings.json",
        "findings.sarif",
        "fix-request.md",
        "index.html",
        "remediation-plan.md",
        "summary.json",
      ].sort(),
    );
  });
});
