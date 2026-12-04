import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  DetectorInput,
  DetectorResult,
  FileItem,
  ScanDeps,
} from "@codescan/core";
import { runScan } from "@codescan/core";
import { describe, expect, it } from "vitest";

import {
  listFixturePaths,
  materializeDemoFixture,
} from "../../../../tools/demo-fixture.js";
import { createAgwDetector } from "./agw.detector.js";

/** Mirrors the production separator on purpose: a change must fail here. */
const AGW_PACK_SEPARATOR = "\n\n---\n\n";

const item = (path: string, text: string): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "0".repeat(64),
  sizeBytes: Buffer.byteLength(text),
  text,
});

const inputOf = (
  fileItem: FileItem,
  signal: AbortSignal = new AbortController().signal,
): DetectorInput => ({ item: fileItem, signal });

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string =>
  typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

interface FakeEntity {
  readonly original: string;
  readonly type: string;
}

/** Detects like a real NER would inside one submitted text: a Cyrillic
 * three-word name (single spaces only — never across a line break) and
 * an e-mail. Every occurrence is replaced, one mapping entry per unique
 * original. */
const detect = (text: string): readonly FakeEntity[] => [
  ...[...text.matchAll(/[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+/g)].map(
    (m) => ({ original: m[0], type: "PERSON" }),
  ),
  ...[...text.matchAll(/\b\w+@\w+\.\w+/g)].map((m) => ({
    original: m[0],
    type: "EMAIL_ADDRESS",
  })),
];

interface FakeOptions {
  /** Status for a submit of this text; undefined → accept. */
  readonly rejectWhen?: (text: string) => number | undefined;
  /** Extra entities returned for a submit of this text. */
  readonly extraEntities?: (text: string) => readonly FakeEntity[];
  /** Originals whose first occurrence a packed request leaves unreplaced. */
  readonly keepFirstWhenPacked?: readonly string[];
}

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

interface Thread {
  readonly text: string;
  readonly entities: readonly {
    original: string;
    placeholder: string;
    type: string;
  }[];
}

const threadIdOf = (target: string): string =>
  new URL(target).searchParams.get("threadId") ??
  /threads\/([^/]+)\/mapping/.exec(target)?.[1] ??
  "";

const numbered = (found: readonly FakeEntity[]): Thread["entities"] => {
  const unique = new Map(found.map((e) => [e.original, e] as const));
  const counters = new Map<string, number>();
  return [...unique.values()].map((e) => {
    const n = (counters.get(e.type) ?? 0) + 1;
    counters.set(e.type, n);
    return { ...e, placeholder: `{{${e.type}:${String(n)}}}` };
  });
};

/** State is per thread, like the service: requests may interleave. */
const createFakeAgw = (options: FakeOptions = {}) => {
  const submitted: string[] = [];
  const threads = new Map<string, Thread>();
  const replaceIn = (text: string, original: string, placeholder: string) => {
    const kept =
      text.includes(AGW_PACK_SEPARATOR) &&
      (options.keepFirstWhenPacked ?? []).includes(original)
        ? text.indexOf(original) + original.length
        : 0;
    return (
      text.slice(0, kept) + text.slice(kept).replaceAll(original, placeholder)
    );
  };
  const anonymized = ({ text, entities }: Thread): string =>
    // An entity absent from the text still shows up as a placeholder —
    // what AGW does when it rewrote something the mapping cannot locate.
    entities.reduce(
      (acc, e) => replaceIn(acc, e.original, e.placeholder),
      text,
    ) +
    entities
      .filter((e) => !text.includes(e.original))
      .map((e) => ` ${e.placeholder}`)
      .join("");
  const fetchImpl = ((
    url: Parameters<typeof fetch>[0] | URL,
    init?: RequestInit,
  ) => {
    const target = urlOf(url);
    if (init?.method === "POST") {
      const { text } = JSON.parse(init.body as string) as { text: string };
      submitted.push(text);
      const rejected = options.rejectWhen?.(text);
      if (rejected !== undefined) {
        return Promise.resolve(jsonResponse(rejected, {}));
      }
      const threadId = `t${String(submitted.length)}`;
      threads.set(threadId, {
        text,
        entities: numbered([
          ...detect(text),
          ...(options.extraEntities?.(text) ?? []),
        ]),
      });
      return Promise.resolve(
        jsonResponse(202, { status: "CREATED", threadId, taskId: "k" }),
      );
    }
    const thread = threads.get(threadIdOf(target)) ?? {
      text: "",
      entities: [],
    };
    if (target.includes("/mapping")) {
      return Promise.resolve(
        jsonResponse(200, { text: thread.entities, file: null }),
      );
    }
    return Promise.resolve(
      jsonResponse(200, {
        status: "COMPLETED",
        anonymizedText: anonymized(thread),
        detectedEntitiesSummary: [],
        scores: null,
      }),
    );
  }) as typeof fetch;
  return { fetchImpl, submitted };
};

const options = {
  baseUrl: "https://agw.example.invalid/v1",
  apiKey: "k",
  userId: "u",
  deadlineMs: 5000,
  pollIntervalMs: 1,
};

const files: readonly FileItem[] = [
  item("a.txt", "Автор Иванов Иван Иванович\nвторая строка\n"),
  item("b.txt", "Петров Пётр Петрович\r\nmail: p@corp.example\r\n"),
  item("empty.txt", ""),
  item("c.txt", "😀 Сидоров Сидор Сидорович 😀\n😀😀 x@corp.example"),
  item("d.txt", "чисто"),
];

const scanEach = async (
  detector: ReturnType<typeof createAgwDetector>,
  items: readonly FileItem[],
): Promise<readonly DetectorResult[]> => {
  const out: DetectorResult[] = [];
  for (const file of items) out.push(await detector.scan(inputOf(file)));
  return out;
};

const batchOf = (detector: ReturnType<typeof createAgwDetector>) => {
  const { batching } = detector;
  if (batching === undefined) throw new Error("no batching");
  return batching;
};

describe("agw scanBatch", () => {
  it("packs files into one request and matches per-file results", async () => {
    const perFile = createFakeAgw();
    const expected = await scanEach(
      createAgwDetector({ ...options, fetchImpl: perFile.fetchImpl }),
      files,
    );
    const packed = createFakeAgw();
    const detector = createAgwDetector({
      ...options,
      fetchImpl: packed.fetchImpl,
    });
    const actual = await batchOf(detector).scanBatch(
      files.map((f) => inputOf(f)),
    );
    expect(actual).toEqual(expected);
    expect(packed.submitted).toHaveLength(1);
    expect(packed.submitted[0]).toContain(AGW_PACK_SEPARATOR);
    expect(perFile.submitted).toHaveLength(4); // the empty file is never sent
  });

  it("maps CRLF, astral and empty files to the right lines", async () => {
    const { fetchImpl } = createFakeAgw();
    const detector = createAgwDetector({ ...options, fetchImpl });
    const results = await batchOf(detector).scanBatch(
      files.map((f) => inputOf(f)),
    );
    const lines = results.map((r) =>
      r.status === "ok" ? r.findings.map((f) => f.span?.startLine) : r.status,
    );
    expect(lines).toEqual([[1], [1, 2], "skipped", [1, 2], []]);
  });

  it("splits a batch that does not fit one request", async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      item(`f${String(i)}.txt`, `Иванов Иван Иванович ${String(i)}`),
    );
    const { fetchImpl, submitted } = createFakeAgw();
    const detector = createAgwDetector({
      ...options,
      fetchImpl,
      chunkChars: 300,
    });
    const results = await batchOf(detector).scanBatch(
      many.map((f) => inputOf(f)),
    );
    expect(results.every((r) => r.status === "ok")).toBe(true);
    expect(submitted.length).toBeGreaterThan(1);
    expect(submitted.every((t) => t.length <= 300)).toBe(true);
  });

  it("scans an over-limit file alone through the chunker", async () => {
    const big = item("big.txt", `${"x".repeat(50)}\nИванов Иван Иванович\n`);
    const { fetchImpl, submitted } = createFakeAgw();
    const detector = createAgwDetector({
      ...options,
      fetchImpl,
      chunkChars: 60,
      overlapChars: 10,
    });
    const [result] = await batchOf(detector).scanBatch([inputOf(big)]);
    expect(result?.status).toBe("ok");
    expect(submitted.every((t) => t.length <= 60)).toBe(true);
  });

  it("retries members one by one when the packed request is rejected", async () => {
    const fake = createFakeAgw({
      rejectWhen: (text) =>
        text.includes(AGW_PACK_SEPARATOR) ? 400 : undefined,
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const reference = await scanEach(
      createAgwDetector({ ...options, fetchImpl: createFakeAgw().fetchImpl }),
      files,
    );
    const results = await batchOf(detector).scanBatch(
      files.map((f) => inputOf(f)),
    );
    expect(results).toEqual(reference);
    expect(fake.submitted).toHaveLength(1 + 4);
  });

  it("does not retry per file on a systemic error", async () => {
    const fake = createFakeAgw({ rejectWhen: () => 401 });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(
      files.map((f) => inputOf(f)),
    );
    expect(
      results.map((r) => (r.status === "error" ? r.code : r.status)),
    ).toEqual(["agw-auth", "agw-auth", "skipped", "agw-auth", "agw-auth"]);
    expect(fake.submitted).toHaveLength(1);
  });

  it("rescans only the members an entity spans across the separator", async () => {
    const fake = createFakeAgw({
      extraEntities: (text) =>
        text.includes(AGW_PACK_SEPARATOR)
          ? [{ original: `второй${AGW_PACK_SEPARATOR}x`, type: "PERSON" }]
          : [],
    });
    const glued = [
      item("g1.txt", "abc второй"),
      item("g2.txt", "x Иванов Иван Иванович"),
      item("g3.txt", "Сидоров Сидор Сидорович"),
    ];
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(
      glued.map((f) => inputOf(f)),
    );
    expect(fake.submitted).toHaveLength(1 + 2);
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);
    expect(results[0]?.status === "ok" && results[0].findings).toEqual([]);
    expect(results[2]?.status === "ok" && results[2].findings).toHaveLength(1);
  });

  it("rescans per file when an entity's text also sits unreplaced in another member", async () => {
    const fake = createFakeAgw({
      extraEntities: (text) =>
        text.includes("inn 12345678")
          ? [{ original: "12345678", type: "INN" }]
          : [],
      keepFirstWhenPacked: ["12345678"],
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(
      [item("h.txt", "sha 12345678"), item("i.txt", "inn 12345678")].map((f) =>
        inputOf(f),
      ),
    );
    expect(fake.submitted).toHaveLength(1 + 2);
    expect(results[0]?.status === "ok" && results[0].findings).toEqual([]);
    expect(results[1]?.status === "ok" && results[1].findings).toHaveLength(1);
  });

  it("rescans per file when an entity cannot be placed", async () => {
    const fake = createFakeAgw({
      extraEntities: (text) =>
        text.includes(AGW_PACK_SEPARATOR)
          ? [{ original: "нет такого", type: "PERSON" }]
          : [],
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    expect(fake.submitted).toHaveLength(1 + 4);
  });

  it("does not fall back after cancellation", async () => {
    const controller = new AbortController();
    const fake = createFakeAgw({
      rejectWhen: () => {
        controller.abort();
        return 400;
      },
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(
      files.map((f) => inputOf(f, controller.signal)),
    );
    expect(fake.submitted).toHaveLength(1);
    expect(results.filter((r) => r.status === "error")).toHaveLength(4);
  });
});

const scanRepo = async (
  texts: ReadonlyMap<string, string>,
  pack: boolean,
): Promise<{
  readonly outcome: Awaited<ReturnType<typeof runScan>>;
  readonly requests: number;
}> => {
  const fake = createFakeAgw();
  const detector = createAgwDetector({
    ...options,
    fetchImpl: fake.fetchImpl,
  });
  // Unpacked baseline: the same detector without its batching capability,
  // so every file takes the per-file `scan` path.
  const { batching: _batching, ...unbatched } = detector;
  const deps: ScanDeps = {
    detectors: [pack ? detector : unbatched],
    discovery: {
      list: () =>
        Promise.resolve(
          [...texts.keys()].map((path) => ({
            path,
            absPath: `/r/${path}`,
            mode: 0o10_0644,
          })),
        ),
    },
    fileSource: {
      read: (entry) => {
        const text = texts.get(entry.path) ?? "";
        return Promise.resolve({
          ok: true,
          item: {
            path: entry.path,
            absPath: entry.absPath,
            sha256: createHash("sha256").update(text).digest("hex"),
            sizeBytes: Buffer.byteLength(text),
            text,
          },
        } as const);
      },
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.resolve(),
    },
    now: () => 0,
    monotonicNow: () => 0,
  };
  const outcome = await runScan(
    {
      targetDir: "/r",
      streams: ["agw"],
      maxFileBytes: 1_000_000,
      concurrency: { files: 4, agw: 3, pi: 1, oss: 1 },
      reveal: false,
      cacheEnabled: false,
      configHash: "c",
    },
    deps,
  );
  return { outcome, requests: fake.submitted.length };
};

describe("agw packing through the orchestrator", () => {
  it("one-line files: identical findings per file, far fewer requests", async () => {
    const texts = new Map(
      Array.from({ length: 300 }, (_, i) => [
        `d/f${String(i).padStart(4, "0")}.txt`,
        i % 25 === 0
          ? `Иванов Иван Иванович ${String(i)}`
          : `значение ${String(i)}`,
      ]),
    );
    const single = await scanRepo(texts, false);
    const packed = await scanRepo(texts, true);
    expect(packed.outcome.findings).toEqual(single.outcome.findings);
    expect(packed.outcome.files).toEqual(single.outcome.files);
    expect(packed.outcome.findings).toHaveLength(12);
    expect(single.requests).toBe(300);
    expect(packed.requests).toBeLessThan(20);
  });

  it("demo repo: identical findings per file packed and unpacked", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-agw-demo-"));
    try {
      await materializeDemoFixture(root);
      const texts = new Map(
        await Promise.all(
          (await listFixturePaths(root)).map(
            async (path) =>
              [path, await readFile(join(root, path), "utf8")] as const,
          ),
        ),
      );
      const single = await scanRepo(texts, false);
      const packed = await scanRepo(texts, true);
      expect(packed.outcome.findings).toEqual(single.outcome.findings);
      expect(packed.outcome.files).toEqual(single.outcome.files);
      expect(packed.outcome.findings.length).toBeGreaterThan(0);
      expect(packed.requests).toBeLessThan(single.requests);
    } finally {
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    }
  });
});
