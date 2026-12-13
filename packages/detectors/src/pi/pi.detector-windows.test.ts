import { describe, expect, it, vi } from "vitest";

import {
  detector,
  FakeChild,
  input,
  item,
  sequenceSpawn,
  stdinOf,
  verdict,
  verdictJsonl,
  WINDOWED,
} from "./pi.detector.fixture.js";
import { splitIntoWindows } from "./pi-windows.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./pi.detector.fs-mock.fixture.js")).mockNodeFsPromises(
    importOriginal,
  ),
);
const WINDOW_TOKENS = 190;
const finding = (line: number, excerpt: string) => ({
  kind: "person-name",
  line,
  excerpt,
  rationale: "employee full name",
});

describe("pi.detector", () => {
  describe("windows for files over the target (spec: Окна для файлов сверх контекста)", () => {
    it("splits into three windows, numbers each from its absolute first line and merges the findings", async () => {
      const windows = splitIntoWindows(WINDOWED, WINDOW_TOKENS);
      expect(windows).toHaveLength(3);
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(1, "Иван Петров")]))],
        [verdictJsonl(verdict([finding(15, "Пётр Сидоров")]))],
        [verdictJsonl(verdict([finding(30, "Анна Кузнецова")]))],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(WINDOWED)));
      expect(spawn).toHaveBeenCalledTimes(3);
      windows.forEach((window, index) => {
        expect(stdinOf(spawn, index)).toContain(
          `<<<CODE-SCAN-FILE-BEGIN>>>\n${window.startLine}\t`,
        );
      });
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.findings.map((f) => f.span?.startLine)).toEqual([
        1, 15, 30,
      ]);
      expect(result.usage).toEqual({ input: 300, output: 60, attempts: 3 });
      expect(result.diagnostics).toEqual([
        { code: "pi-windowed", message: "file scanned in 3 windows" },
      ]);
    });

    it("finds a planted name on both sides of a window boundary", async () => {
      const windows = splitIntoWindows(WINDOWED, WINDOW_TOKENS);
      const boundary = windows[1]?.startLine ?? 0;
      expect(boundary).toBeGreaterThan(1);
      // Same character and digit counts keep the token estimate — and so
      // the window boundaries — byte-identical to WINDOWED.
      const sameShape = (line: string | undefined, text: string): string => {
        const original = line ?? "";
        const digits = original.replaceAll(/\D/gu, "");
        return `// ${text} ${digits}`.padEnd(original.length, " ");
      };
      const lines = WINDOWED.split("\n");
      lines[boundary - 2] = sameShape(
        lines[boundary - 2],
        "Ревью: Олег Смирнов",
      );
      lines[boundary - 1] = sameShape(
        lines[boundary - 1],
        "Правки: Мария Белова",
      );
      const text = lines.join("\n");
      expect(
        splitIntoWindows(text, WINDOW_TOKENS).map((w) => w.startLine),
      ).toEqual(windows.map((w) => w.startLine));
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(boundary - 1, "Олег Смирнов")]))],
        [verdictJsonl(verdict([finding(boundary, "Мария Белова")]))],
        [verdictJsonl(verdict([]))],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(text)));
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.findings.map((f) => f.span?.startLine)).toEqual([
        boundary - 1,
        boundary,
      ]);
      // Each side is quoted from its own window — neither window sees the
      // other's line.
      expect(stdinOf(spawn, 0)).toContain("Олег Смирнов");
      expect(stdinOf(spawn, 0)).not.toContain("Мария Белова");
      expect(stdinOf(spawn, 1)).toContain("Мария Белова");
      expect(stdinOf(spawn, 1)).not.toContain("Олег Смирнов");
    });

    it("keeps earlier findings when a window fails after its retries and skips the rest", async () => {
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(1, "Иван Петров")]))],
        [verdictJsonl("not json at all")],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(WINDOWED)));
      expect(result).toMatchObject({
        status: "error",
        code: "pi-verdict-invalid",
        usage: { input: 400, output: 80, attempts: 4 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(spawn).toHaveBeenCalledTimes(4);
    });

    it("stops between windows once the run is aborted", async () => {
      const controller = new AbortController();
      const spawn = vi.fn(() => {
        const child = new FakeChild();
        child.respond(verdictJsonl(verdict([])));
        // Abort after this window answered and before the next starts.
        child.on("close", () => queueMicrotask(() => controller.abort()));
        return child;
      });
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      expect(result).toEqual({
        status: "skipped",
        reason: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it("keeps findings collected before an abort between windows", async () => {
      const controller = new AbortController();
      const spawn = vi.fn(() => {
        const child = new FakeChild();
        child.respond(verdictJsonl(verdict([finding(1, "Иван Петров")])));
        // Abort only once this window has answered and before the next starts.
        child.on("close", () => queueMicrotask(() => controller.abort()));
        return child;
      });
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      expect(result).toMatchObject({
        status: "error",
        code: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(result.findings?.[0]).toMatchObject({
        kind: "person-name",
        span: { startLine: 1, endLine: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it("keeps findings collected before an abort during a later window", async () => {
      const controller = new AbortController();
      const second = new FakeChild();
      let calls = 0;
      const spawn = vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          const first = new FakeChild();
          first.respond(verdictJsonl(verdict([finding(1, "Иван Петров")])));
          return first;
        }
        return second;
      });
      const pending = detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
      controller.abort();
      const result = await pending;
      expect(result).toMatchObject({
        status: "error",
        code: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(result.findings?.[0]).toMatchObject({
        kind: "person-name",
        span: { startLine: 1, endLine: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(2);
      expect(second.kills).toContain("SIGKILL");
    });
  });
});
