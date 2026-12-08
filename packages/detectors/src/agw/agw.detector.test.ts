import type { DetectorInput, FileItem } from "@codescan/core";
import { fuseFindings, normalizeFinding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { createAgwDetector } from "./agw.detector.js";

const item = (path: string, text: string): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "0".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string =>
  typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

/** Fake fetch: for each POST /anonymize answers submit, GET poll →
 * COMPLETED with the given anonymized, GET mapping → entities. */
const fakeAgw = (
  anonymizedByRequest: (text: string) => string,
  entities: readonly {
    original: string;
    placeholder: string;
    type: string;
  }[],
): { fetchImpl: typeof fetch; calls: string[] } => {
  const calls: string[] = [];
  const fetchImpl = ((
    url: Parameters<typeof fetch>[0] | URL,
    init?: RequestInit,
  ) => {
    const u = urlOf(url);
    calls.push(u);
    if (init?.method === "POST") {
      return Promise.resolve(
        jsonResponse(202, {
          status: "CREATED",
          threadId: "t1",
          taskId: "k1",
        }),
      );
    }
    if (u.includes("/mapping")) {
      return Promise.resolve(jsonResponse(200, { text: entities, file: null }));
    }
    // poll — return anonymized matching the first POST chunk content
    return Promise.resolve(
      jsonResponse(200, {
        status: "COMPLETED",
        anonymizedText: anonymizedByRequest(""),
        detectedEntitiesSummary: [],
        scores: null,
      }),
    );
  }) as typeof fetch;
  return { fetchImpl, calls };
};

const baseOptions = {
  baseUrl: "https://agw.example.invalid/v1",
  apiKey: "k",
  userId: "u",
  deadlineMs: 5000,
  pollIntervalMs: 1,
};

/** Fake AGW with a `maxText` submit limit (longer text → 400, like the
 * service) that detects `names` per chunk: a name inside the chunk comes
 * back whole, a name cut at the chunk end comes back as the truncated
 * prefix — what a real NER sees in cut text. */
const namesAgw = (
  names: readonly string[],
  maxText: number,
): { fetchImpl: typeof fetch; submitted: string[] } => {
  const submitted: string[] = [];
  let current = "";
  const detect = (text: string): readonly string[] =>
    names.flatMap((name) => {
      if (text.includes(name)) return [name];
      const prefix = Array.from({ length: name.length - 2 }, (_, index) =>
        name.slice(0, name.length - 1 - index),
      ).find((candidate) => text.endsWith(candidate));
      return prefix === undefined ? [] : [prefix];
    });
  const entities = (text: string) =>
    detect(text).map((original, index) => ({
      original,
      placeholder: `{{PERSON:${String(index + 1)}}}`,
      type: "PERSON",
    }));
  const fetchImpl = ((
    url: Parameters<typeof fetch>[0] | URL,
    init?: RequestInit,
  ) => {
    if (init?.method === "POST") {
      if (typeof init.body !== "string") {
        throw new TypeError("AGW submit body must be JSON text");
      }
      const body = JSON.parse(init.body) as { readonly text: string };
      if (body.text.length > maxText) {
        return Promise.resolve(jsonResponse(400, { status: 400 }));
      }
      current = body.text;
      submitted.push(current);
      return Promise.resolve(
        jsonResponse(202, { status: "CREATED", threadId: "t1", taskId: "k1" }),
      );
    }
    if (urlOf(url).includes("/mapping")) {
      return Promise.resolve(
        jsonResponse(200, { text: entities(current), file: null }),
      );
    }
    return Promise.resolve(
      jsonResponse(200, {
        status: "COMPLETED",
        anonymizedText: entities(current).reduce(
          (text, entity) => text.replace(entity.original, entity.placeholder),
          current,
        ),
        detectedEntitiesSummary: [],
        scores: null,
      }),
    );
  }) as typeof fetch;
  return { fetchImpl, submitted };
};

describe("createAgwDetector", () => {
  it("PERSON → person-name finding with a verbatim span", async () => {
    const { fetchImpl } = fakeAgw(
      () => "Автор {{PERSON:1}}",
      [
        {
          original: "Иван Петров",
          placeholder: "{{PERSON:1}}",
          type: "PERSON",
        },
      ],
    );
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan(
      input(item("a.ts", "Автор Иван Петров\n")),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const finding = result.findings[0];
    expect(finding?.kind).toBe("person-name");
    expect(finding?.span).toEqual({ startLine: 1, endLine: 1 });
    expect(finding?.confidence).toBe("medium");
    // Raw contract: excerpt unmasked — the pipeline masks it.
    expect(finding?.excerpt).toBe("Иван Петров");
  });

  it("non-PERSON type → agw-entity", async () => {
    const { fetchImpl } = fakeAgw(
      () => "x {{PHONE:1}}",
      [
        {
          original: "+7 900",
          placeholder: "{{PHONE:1}}",
          type: "PHONE_NUMBER",
        },
      ],
    );
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan(input(item("a.ts", "x +7 900")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.kind).toBe("agw-entity");
  });

  it("chunking: file is split, positions are global", async () => {
    const name = "Пётр Сидоров";
    const pad = "x".repeat(200);
    const text = `${pad}\n${name}\n${"y".repeat(400)}`;
    const { fetchImpl, calls } = fakeAgw(
      () => "chunk {{PERSON:1}}",
      [{ original: name, placeholder: "{{PERSON:1}}", type: "PERSON" }],
    );
    const detector = createAgwDetector({
      ...baseOptions,
      fetchImpl,
      chunkChars: 300,
      overlapChars: 60,
    });
    const result = await detector.scan(input(item("big.ts", text)));
    if (result.status !== "ok") throw new Error("expected ok");
    // the file is split → several submit calls
    const submits = calls.filter((c) => c.endsWith("/anonymize"));
    expect(submits.length).toBeGreaterThan(1);
    const found = result.findings.filter((f) => f.kind === "person-name");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found[0]?.span?.startLine).toBe(2);
  });

  it("overlap duplicate AGW hits fuse to one finding", async () => {
    const original = "Jane Doe";
    const submittedTexts: string[] = [];
    let currentText = "";
    const fetchImpl = ((
      url: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) => {
      const urlText = urlOf(url);
      if (init?.method === "POST") {
        if (typeof init.body !== "string") {
          throw new TypeError("AGW submit body must be JSON text");
        }
        const body = JSON.parse(init.body) as { readonly text: string };
        currentText = body.text;
        submittedTexts.push(currentText);
        return Promise.resolve(
          jsonResponse(202, {
            status: "CREATED",
            threadId: "t1",
            taskId: "k1",
          }),
        );
      }
      if (urlText.includes("/mapping")) {
        return Promise.resolve(
          jsonResponse(200, {
            text: currentText.includes(original)
              ? [
                  {
                    original,
                    placeholder: "{{PERSON:1}}",
                    type: "PERSON",
                  },
                ]
              : [],
            file: null,
          }),
        );
      }
      return Promise.resolve(
        jsonResponse(200, {
          status: "COMPLETED",
          anonymizedText: currentText.replace(original, "{{PERSON:1}}"),
          detectedEntitiesSummary: [],
          scores: null,
        }),
      );
    }) as typeof fetch;
    const detector = createAgwDetector({
      ...baseOptions,
      fetchImpl,
      chunkChars: 18,
      overlapChars: 10,
    });

    const result = await detector.scan(
      input(item("seam.txt", "intro\nJane Doe\nsection\nfooter\n")),
    );

    if (result.status !== "ok") throw new Error("expected AGW result");
    expect(
      submittedTexts.filter((text) => text.includes(original)),
    ).toHaveLength(2);
    expect(result.findings).toHaveLength(2);
    const fused = fuseFindings(
      result.findings.map((finding) =>
        normalizeFinding(finding, {
          path: "seam.txt",
          detector: "agw",
          reveal: false,
        }),
      ),
    );
    expect(fused).toHaveLength(1);
    expect(fused[0]?.span).toEqual({ startLine: 2, endLine: 2 });
  });

  it("a name across a cut inside an over-limit line is found once", async () => {
    // Line 2 has 100 chars against a 40-char limit; the first segment ends
    // mid-name ("…Jane"), the overlap carries "Jane Doe" whole.
    const text = `intro\n${"x".repeat(36)}Jane Doe${"y".repeat(56)}\noutro`;
    const { fetchImpl, submitted } = namesAgw(["Jane Doe"], 40);
    const detector = createAgwDetector({
      ...baseOptions,
      fetchImpl,
      chunkChars: 40,
      overlapChars: 12,
    });

    const result = await detector.scan(input(item("min.js", text)));

    if (result.status !== "ok") throw new Error("expected AGW result");
    expect(submitted.some((chunk) => chunk.includes("Jane Doe"))).toBe(true);
    expect(result.findings).toHaveLength(2);
    const fused = fuseFindings(
      result.findings.map((finding) =>
        normalizeFinding(finding, {
          path: "min.js",
          detector: "agw",
          reveal: true,
        }),
      ),
    );
    expect(fused).toHaveLength(1);
    expect(fused[0]?.span).toEqual({ startLine: 2, endLine: 2 });
    expect(fused[0]?.excerpt).toBe("Jane Doe");
  });

  it("findings in and after an over-limit line keep their own line numbers", async () => {
    // "Jane Doe" sits only in the third segment of line 2; "Bob Smith" is
    // on line 3, after the over-limit line.
    const text = `intro\n${"x".repeat(74)}Jane Doe${"y".repeat(18)}\noutro Bob Smith`;
    const { fetchImpl, submitted } = namesAgw(["Jane Doe", "Bob Smith"], 40);
    const detector = createAgwDetector({
      ...baseOptions,
      fetchImpl,
      chunkChars: 40,
      overlapChars: 12,
    });

    const result = await detector.scan(input(item("min.js", text)));

    if (result.status !== "ok") throw new Error("expected AGW result");
    expect(submitted.findIndex((chunk) => chunk.includes("Jane Doe"))).toBe(3);
    const spanOf = (excerpt: string) =>
      result.findings.find((finding) => finding.excerpt === excerpt)?.span;
    expect(spanOf("Jane Doe")).toEqual({ startLine: 2, endLine: 2 });
    expect(spanOf("Bob Smith")).toEqual({ startLine: 3, endLine: 3 });
  });

  it("entity not found verbatim → file-level low finding", async () => {
    const { fetchImpl } = fakeAgw(
      () => "{{P:1}}",
      [
        {
          original: "Призрак Невидимый",
          placeholder: "{{P:1}}",
          type: "PERSON",
        },
      ],
    );
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan(input(item("a.ts", "nothing")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.span).toBeUndefined();
    expect(result.findings[0]?.confidence).toBe("low");
  });

  it("a later chunk failure keeps earlier findings", async () => {
    const { fetchImpl: inner } = namesAgw(["Jane Doe"], 10_000);
    let submits = 0;
    const fetchImpl = ((
      url: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) => {
      if (init?.method === "POST") {
        submits += 1;
        if (submits > 1) return Promise.resolve(jsonResponse(400, {}));
      }
      return inner(url, init);
    }) as typeof fetch;
    const detector = createAgwDetector({
      ...baseOptions,
      fetchImpl,
      chunkChars: 20,
      overlapChars: 4,
    });

    const result = await detector.scan(
      input(item("a.ts", `Jane Doe\n${"x".repeat(100)}`)),
    );

    expect(submits).toBe(2);
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.code).toBe("agw-submit-rejected");
    expect(result.findings?.map((finding) => finding.excerpt)).toContain(
      "Jane Doe",
    );
  });

  it("AGW error → DetectorResult.error with a code", async () => {
    const fetchImpl = (() =>
      Promise.resolve(jsonResponse(500, {}))) as typeof fetch;
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan(input(item("a.ts", "x")));
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.code).toBe("agw-server-error");
    }
  });

  it("empty file → skipped agw-empty-file without any HTTP call", async () => {
    const { fetchImpl, calls } = fakeAgw(() => "", []);
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan(input(item("empty.txt", "")));
    expect(result).toMatchObject({
      status: "skipped",
      reason: "agw-empty-file",
    });
    expect(calls).toEqual([]);
  });

  it("a non-AgwError inside the scan → agw-internal, not a transport code", async () => {
    // A signal that is not an AbortSignal breaks AbortSignal.any inside
    // the client — an internal-surface contract violation, not a wire
    // failure; it must not masquerade as agw-fetch-failed.
    const { fetchImpl } = fakeAgw(() => "", []);
    const detector = createAgwDetector({ ...baseOptions, fetchImpl });
    const result = await detector.scan({
      item: item("a.ts", "x"),
      signal: { aborted: false } as unknown as AbortSignal,
    });
    expect(result).toEqual({ status: "error", code: "agw-internal" });
  });

  it("a scan stop aborts in-flight HTTP — the deadline code maps it", async () => {
    const controller = new AbortController();
    // The fetch hangs forever; only the abort unwinds the request.
    const fetchImpl = ((
      _url: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as typeof fetch;
    const detector = createAgwDetector({
      ...baseOptions,
      deadlineMs: 60_000,
      fetchImpl,
    });
    const pending = detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ status: "error", code: "agw-deadline" });
  });
});
