import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Detector, DetectorInput, DetectorResult, FileItem, ScanDeps } from "@codescan/core";
import { runScan } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import {
  listFixturePaths,
  materializeDemoFixture,
} from "../../../../../tools/core-agw/demo-fixture.js";
import type { AgwCompleted } from "../agw-transport/agw.client.js";
import { createAgwDetector } from "../agw-transport/agw.detector.js";
import { type BatchPorts, scanBatch } from "./agw-batch.js";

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

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string => {
  if (typeof url === "string") return url;
  if (url instanceof URL) return url.href;
  return url.url;
};

interface FakeEntity {
  readonly original: string;
  readonly type: string;
}

/** Detects like a real NER would inside one submitted text: a Cyrillic
 * three-word name (single spaces only — never across a line break) and
 * an e-mail. Every occurrence is replaced, one mapping entry per unique
 * original. */
const detect = (text: string): readonly FakeEntity[] => [
  ...[...text.matchAll(/[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+/g)].map((m) => ({
    original: m[0],
    type: "PERSON",
  })),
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
  const unique = [...new Map(found.map((e) => [e.original, e] as const)).values()];
  return unique.reduce<{
    readonly entities: Thread["entities"];
    readonly counters: ReadonlyMap<string, number>;
  }>(
    (state, e) => {
      const n = (state.counters.get(e.type) ?? 0) + 1;
      const counters = new Map([...state.counters.entries(), [e.type, n] as const]);
      return {
        entities: [...state.entities, { ...e, placeholder: `{{${e.type}:${String(n)}}}` }],
        counters,
      };
    },
    { entities: [], counters: new Map() },
  ).entities;
};

const keepPrefix = (options: FakeOptions, text: string, original: string): number =>
  text.includes(AGW_PACK_SEPARATOR) && (options.keepFirstWhenPacked ?? []).includes(original)
    ? text.indexOf(original) + original.length
    : 0;

const replaceIn = (
  options: FakeOptions,
  text: string,
  entity: { readonly original: string; readonly placeholder: string },
): string => {
  const kept = keepPrefix(options, text, entity.original);
  return text.slice(0, kept) + text.slice(kept).replaceAll(entity.original, entity.placeholder);
};

const anonymizedOf = (options: FakeOptions, { text, entities }: Thread): string =>
  // An entity absent from the text still shows up as a placeholder —
  // what AGW does when it rewrote something the mapping cannot locate.
  entities.reduce((acc, e) => replaceIn(options, acc, e), text) +
  entities
    .filter((e) => !text.includes(e.original))
    .map((e) => ` ${e.placeholder}`)
    .join("");

interface FakeContext {
  readonly options: FakeOptions;
  readonly recordSubmitted: (text: string) => void;
  readonly submittedCount: () => number;
  readonly recordThread: (id: string, thread: Thread) => void;
  readonly threadOf: (id: string) => Thread;
}

const fakePostResponse = (context: FakeContext, init: RequestInit): Promise<Response> => {
  const { text } = JSON.parse(init.body as string) as { text: string };
  context.recordSubmitted(text);
  const rejected = context.options.rejectWhen?.(text);
  if (rejected !== undefined) {
    return Promise.resolve(jsonResponse(rejected, {}));
  }
  const threadId = `t${String(context.submittedCount())}`;
  context.recordThread(threadId, {
    text,
    entities: numbered([...detect(text), ...(context.options.extraEntities?.(text) ?? [])]),
  });
  return Promise.resolve(jsonResponse(202, { status: "CREATED", threadId, taskId: "k" }));
};

const fakeGetResponse = (context: FakeContext, target: string): Promise<Response> => {
  const thread = context.threadOf(threadIdOf(target));
  if (target.includes("/mapping")) {
    return Promise.resolve(jsonResponse(200, { text: thread.entities, file: null }));
  }
  return Promise.resolve(
    jsonResponse(200, {
      status: "COMPLETED",
      anonymizedText: anonymizedOf(context.options, thread),
      detectedEntitiesSummary: [],
      scores: null,
    }),
  );
};

/** State is per thread, like the service: requests may interleave. */
const createFakeAgw = (options: FakeOptions = {}) => {
  const submittedRecorder = vi.fn<(text: string) => void>();
  const threadRecorder = vi.fn<(id: string, thread: Thread) => void>();
  const threadOf = (id: string): Thread =>
    threadRecorder.mock.calls.filter(([threadId]) => threadId === id).at(-1)?.[1] ?? {
      text: "",
      entities: [],
    };
  const context: FakeContext = {
    options,
    recordSubmitted: (text) => submittedRecorder(text),
    submittedCount: () => submittedRecorder.mock.calls.length,
    recordThread: (id, thread) => threadRecorder(id, thread),
    threadOf,
  };
  const fetchImpl = ((url: Parameters<typeof fetch>[0] | URL, init?: RequestInit) => {
    const target = urlOf(url);
    return init?.method === "POST"
      ? fakePostResponse(context, init)
      : fakeGetResponse(context, target);
  }) as typeof fetch;
  return {
    fetchImpl,
    get submitted(): readonly string[] {
      return submittedRecorder.mock.calls.map(([text]) => text);
    },
  };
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
): Promise<readonly DetectorResult[]> =>
  items.reduce<Promise<readonly DetectorResult[]>>(
    (previous, file) => previous.then(async (out) => [...out, await detector.scan(inputOf(file))]),
    Promise.resolve([]),
  );

const batchOf = (detector: ReturnType<typeof createAgwDetector>) => {
  const { batching } = detector;
  if (batching === undefined) throw new Error("no batching");
  return batching;
};

const packedMatchesPerFileTest = (): void => {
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
    const actual = await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    expect(actual).toEqual(expected);
    expect(packed.submitted).toHaveLength(1);
    expect(packed.submitted[0]).toContain(AGW_PACK_SEPARATOR);
    expect(perFile.submitted).toHaveLength(4); // the empty file is never sent
  });
};

const lineMappingTest = (): void => {
  it("maps CRLF, astral and empty files to the right lines", async () => {
    const { fetchImpl } = createFakeAgw();
    const detector = createAgwDetector({ ...options, fetchImpl });
    const results = await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    const lines = results.map((r) =>
      r.status === "ok" ? r.findings.map((f) => f.span?.startLine) : r.status,
    );
    expect(lines).toEqual([[1], [1, 2], "skipped", [1, 2], []]);
  });
};

const splitBatchTest = (): void => {
  it("splits a batch that does not fit one request", async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      item(`f${String(i)}.txt`, `Иванов Иван Иванович ${String(i)}`),
    );
    const fake = createFakeAgw();
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
      chunkChars: 300,
    });
    const results = await batchOf(detector).scanBatch(many.map((f) => inputOf(f)));
    expect(results.every((r) => r.status === "ok")).toBe(true);
    expect(fake.submitted.length).toBeGreaterThan(1);
    expect(fake.submitted.every((t) => t.length <= 300)).toBe(true);
  });
};

const overLimitFileTest = (): void => {
  it("scans an over-limit file alone through the chunker", async () => {
    const big = item("big.txt", `${"x".repeat(50)}\nИванов Иван Иванович\n`);
    const fake = createFakeAgw();
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
      chunkChars: 60,
      overlapChars: 10,
    });
    const [result] = await batchOf(detector).scanBatch([inputOf(big)]);
    expect(result?.status).toBe("ok");
    expect(fake.submitted.every((t) => t.length <= 60)).toBe(true);
  });
};

const fallbackTest = (): void => {
  it("retries members one by one when the packed request is rejected", async () => {
    const fake = createFakeAgw({
      rejectWhen: (text) => (text.includes(AGW_PACK_SEPARATOR) ? 400 : undefined),
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const reference = await scanEach(
      createAgwDetector({ ...options, fetchImpl: createFakeAgw().fetchImpl }),
      files,
    );
    const results = await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    expect(results).toEqual(reference);
    expect(fake.submitted).toHaveLength(1 + 4);
  });
};

const systemicErrorTest = (): void => {
  it("does not retry per file on a systemic error", async () => {
    const fake = createFakeAgw({ rejectWhen: () => 401 });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    expect(results.map((r) => (r.status === "error" ? r.code : r.status))).toEqual([
      "agw-auth",
      "agw-auth",
      "skipped",
      "agw-auth",
      "agw-auth",
    ]);
    expect(fake.submitted).toHaveLength(1);
  });
};

const separatorSpanTest = (): void => {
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
    const results = await batchOf(detector).scanBatch(glued.map((f) => inputOf(f)));
    expect(fake.submitted).toHaveLength(1 + 2);
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);
    expect(results[0]?.status === "ok" && results[0].findings).toEqual([]);
    expect(results[2]?.status === "ok" && results[2].findings).toHaveLength(1);
  });
};

const duplicateTextTest = (): void => {
  it("rescans per file when an entity's text also sits unreplaced in another member", async () => {
    const fake = createFakeAgw({
      extraEntities: (text) =>
        text.includes("inn 12345678") ? [{ original: "12345678", type: "INN" }] : [],
      keepFirstWhenPacked: ["12345678"],
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    const results = await batchOf(detector).scanBatch(
      [item("h.txt", "sha 12345678"), item("i.txt", "inn 12345678")].map((f) => inputOf(f)),
    );
    expect(fake.submitted).toHaveLength(1 + 2);
    expect(results[0]?.status === "ok" && results[0].findings).toEqual([]);
    expect(results[1]?.status === "ok" && results[1].findings).toHaveLength(1);
  });
};

const unplacedEntityTest = (): void => {
  it("rescans per file when an entity cannot be placed", async () => {
    const fake = createFakeAgw({
      extraEntities: (text) =>
        text.includes(AGW_PACK_SEPARATOR) ? [{ original: "нет такого", type: "PERSON" }] : [],
    });
    const detector = createAgwDetector({
      ...options,
      fetchImpl: fake.fetchImpl,
    });
    await batchOf(detector).scanBatch(files.map((f) => inputOf(f)));
    expect(fake.submitted).toHaveLength(1 + 4);
  });
};

const cancellationTest = (): void => {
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
};

const rescanFailureKeepsAnsweredTest = (): void => {
  it("does not re-issue scanFile for packed-answered members after a rescan failure", async () => {
    const inputs = [
      inputOf(item("a.ts", "Иван Петров")),
      inputOf(item("b.ts", "Иван Петров")),
      inputOf(item("c.ts", "other")),
    ];
    const scanFile = vi.fn<BatchPorts["scanFile"]>();
    scanFile.mockRejectedValueOnce(new Error("transient rescan failure"));
    scanFile.mockResolvedValue({ status: "ok", findings: [] });
    const submit = vi.fn<BatchPorts["submit"]>((text) =>
      Promise.resolve<AgwCompleted>({
        status: "COMPLETED",
        anonymizedText: text.replace("Иван Петров", "{{P:1}}"),
        entities: [{ original: "Иван Петров", placeholder: "{{P:1}}", type: "PERSON" }],
      }),
    );
    const results = await scanBatch(inputs, { scanFile, submit, chunkChars: 1000 });
    expect(scanFile.mock.calls.map(([input]) => input.item.path)).toEqual(["a.ts", "a.ts", "b.ts"]);
    expect(results.every((result) => result.status === "ok")).toBe(true);
  });
};

describe("agw scanBatch", () => {
  packedMatchesPerFileTest();
  lineMappingTest();
  splitBatchTest();
  overLimitFileTest();
  fallbackTest();
  systemicErrorTest();
  separatorSpanTest();
  duplicateTextTest();
  unplacedEntityTest();
  cancellationTest();
  rescanFailureKeepsAnsweredTest();
});

const fileSourceOf = (texts: ReadonlyMap<string, string>): ScanDeps["fileSource"] => ({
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
});

const scanDeps = (texts: ReadonlyMap<string, string>, detector: Detector): ScanDeps => ({
  detectors: [detector],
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
  fileSource: fileSourceOf(texts),
  cache: {
    get: () => undefined,
    set: () => undefined,
    flush: () => Promise.resolve(),
  },
  now: () => 0,
  monotonicNow: () => 0,
});

const withoutBatching = (detector: Detector): Detector => ({
  id: detector.id,
  version: detector.version,
  scan: (input) => detector.scan(input),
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
  const chosen = pack ? detector : withoutBatching(detector);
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
    scanDeps(texts, chosen),
  );
  return { outcome, requests: fake.submitted.length };
};

const packedOneLineTest = (): void => {
  it("one-line files: identical findings per file, far fewer requests", async () => {
    const texts = new Map(
      Array.from({ length: 300 }, (_, i) => [
        `d/f${String(i).padStart(4, "0")}.txt`,
        i % 25 === 0 ? `Иванов Иван Иванович ${String(i)}` : `значение ${String(i)}`,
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
};

const packedDemoTest = (): void => {
  it("demo repo: identical findings per file packed and unpacked", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-agw-demo-"));
    try {
      await materializeDemoFixture(root);
      const texts = new Map(
        await Promise.all(
          (await listFixturePaths(root)).map(
            async (path) => [path, await readFile(join(root, path), "utf8")] as const,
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
};

describe("agw packing through the orchestrator", () => {
  packedOneLineTest();
  packedDemoTest();
});
