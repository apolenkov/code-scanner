import { EventEmitter } from "node:events";

import type { DetectorInput, FileItem } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { CustomSpawnFn } from "./command.adapter.js";
import { createCustomDetector } from "./custom.detector.js";
import type { CustomCommandConfig, CustomHttpConfig } from "./custom-config.js";
import type { CustomFetch } from "./http.adapter.js";

const item = (text: string, path = "src/a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

class FakeChild extends EventEmitter {
  readonly stdin = {
    write: () => undefined,
    end: () => undefined,
    on: (_event: "error", _cb: (error: Error) => void) => undefined,
  };
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  kill(): boolean {
    return true;
  }
  respond(stdout: string, code = 0): void {
    queueMicrotask(() => {
      this.stdout.emit("data", Buffer.from(stdout));
      this.emit("close", code, null);
    });
  }
}

const spawnResponding =
  (stdout: string, code = 0): CustomSpawnFn =>
  () => {
    const child = new FakeChild();
    child.respond(stdout, code);
    return child;
  };

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

const fetchResponding =
  (status: number, body: unknown): CustomFetch =>
  () =>
    Promise.resolve(jsonResponse(status, body));

const commandDetector = (
  stdout: string,
  configOver: Partial<CustomCommandConfig> = {},
) =>
  createCustomDetector(
    {
      id: "mytool",
      kind: "command",
      command: "corp-lint",
      args: [],
      ...configOver,
    },
    {
      spawnImpl: spawnResponding(stdout),
      envImpl: { PATH: "/bin" },
      cwd: "/cfg",
    },
  );

const httpDetector = (
  response: { status: number; body: unknown },
  configOver: Partial<CustomHttpConfig> = {},
) =>
  createCustomDetector(
    {
      id: "extcheck",
      kind: "http",
      endpoint: "https://extcheck.example/check",
      headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
      kindMap: { PERSON: "person-name", "*": "agw-entity" },
      ...configOver,
    },
    {
      fetchImpl: fetchResponding(response.status, response.body),
      envImpl: { EXTCHECK_API_KEY: "secret" },
      cwd: "/cfg",
    },
  );

describe("custom command detector", () => {
  it("JSONL verdicts → findings with verified spans", async () => {
    const stdout = [
      JSON.stringify({
        kind: "person-name",
        excerpt: "Иван Петров",
        line: 2,
        confidence: "high",
      }),
      JSON.stringify({ kind: "internal-domain", excerpt: "northwind.example" }),
    ].join("\n");
    const detector = commandDetector(stdout);
    const result = await detector.scan(
      input(
        item("const x = 1;\n// Автор: Иван Петров\nhost northwind.example\n"),
      ),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]).toMatchObject({
      kind: "person-name",
      excerpt: "Иван Петров",
      span: { startLine: 2, endLine: 2 },
      confidence: "high",
    });
    // line-less excerpt → whole-file verbatim search
    expect(result.findings[1]).toMatchObject({
      kind: "internal-domain",
      span: { startLine: 3, endLine: 3 },
      confidence: "medium",
    });
    expect(result.findings[0]?.detectorVersion).toContain("mytool");
  });

  it("line drift ±1 is corrected to the real line", async () => {
    const stdout = JSON.stringify({
      kind: "person-name",
      excerpt: "Иван",
      line: 1,
    });
    const detector = commandDetector(stdout);
    const result = await detector.scan(input(item("a\nb Иван c\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.span).toEqual({ startLine: 2, endLine: 2 });
  });

  it("excerpt absent from the file → dropped + custom-excerpt-dropped, file ok", async () => {
    const stdout = [
      JSON.stringify({ kind: "person-name", excerpt: "Нет Такого", line: 1 }),
      JSON.stringify({ kind: "internal-domain", excerpt: "northwind.example" }),
    ].join("\n");
    const detector = commandDetector(stdout);
    const result = await detector.scan(input(item("host northwind.example\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.kind).toBe("internal-domain");
    expect(result.diagnostics?.[0]?.code).toBe("custom-excerpt-dropped");
  });

  it("excerpt on a wrong far-away line → dropped (hallucination guard)", async () => {
    const stdout = JSON.stringify({
      kind: "internal-domain",
      excerpt: "northwind.example",
      line: 40,
    });
    const detector = commandDetector(stdout);
    const result = await detector.scan(input(item("northwind.example\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(0);
    expect(result.diagnostics?.[0]?.code).toBe("custom-excerpt-dropped");
  });

  it("invalid JSONL lines → custom-line-invalid diagnostic, valid kept", async () => {
    const stdout = [
      "garbage{",
      JSON.stringify({ kind: "internal-domain", excerpt: "northwind.example" }),
    ].join("\n");
    const detector = commandDetector(stdout);
    const result = await detector.scan(input(item("northwind.example\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.diagnostics?.map((d) => d.code)).toContain(
      "custom-line-invalid",
    );
  });

  it("non-zero exit → error custom-exit, never throws", async () => {
    const detector = createCustomDetector(
      { id: "mytool", kind: "command", command: "corp-lint", args: [] },
      { spawnImpl: spawnResponding("", 2), envImpl: {}, cwd: "/cfg" },
    );
    const result = await detector.scan(input(item("x")));
    expect(result).toMatchObject({ status: "error", code: "custom-exit" });
  });

  it("spawns the command child in the configured cwd", async () => {
    const seen: string[] = [];
    const spawnImpl: CustomSpawnFn = (_command, _args, options) => {
      seen.push(options.cwd);
      return spawnResponding("")(_command, _args, options);
    };
    const detector = createCustomDetector(
      { id: "mytool", kind: "command", command: "corp-lint", args: [] },
      { spawnImpl, envImpl: {}, cwd: "/etc/codescan" },
    );
    await detector.scan(input(item("x")));
    expect(seen).toEqual(["/etc/codescan"]);
  });

  it("real spawn round-trip: node -e stub reads stdin → JSONL", async () => {
    const script = [
      "let d='';",
      "process.stdin.on('data',(c)=>{d+=c});",
      "process.stdin.on('end',()=>{",
      "const i=d.indexOf('NEEDLE');",
      "if(i>=0){",
      String.raw`const line=d.slice(0,i).split('\n').length;`,
      String.raw`process.stdout.write(JSON.stringify({kind:'internal-domain',excerpt:'NEEDLE',line})+'\n');`,
      "}});",
    ].join("");
    const detector = createCustomDetector(
      {
        id: "nodetool",
        kind: "command",
        command: process.execPath,
        args: ["-e", script],
        timeoutMs: 10_000,
      },
      { envImpl: { PATH: "/bin", HOME: "/tmp" }, cwd: process.cwd() },
    );
    const result = await detector.scan(
      input(item("first\nhas NEEDLE here\nthird\n")),
    );
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: "internal-domain",
        excerpt: "NEEDLE",
        span: { startLine: 2, endLine: 2 },
      }),
    ]);
  });
});

describe("custom http detector", () => {
  it("entities → findings: kindMap maps type, positions recovered verbatim", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "PERSON", original: "Иван Петров" }] },
    });
    const result = await detector.scan(input(item("Автор Иван Петров\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]).toMatchObject({
      kind: "person-name",
      excerpt: "Иван Петров",
      span: { startLine: 1, endLine: 1 },
      confidence: "medium",
    });
  });

  it("kindMap * fallback for unlisted types", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "EMAIL", original: "a@b.ru" }] },
    });
    const result = await detector.scan(input(item("mail a@b.ru\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.kind).toBe("agw-entity");
  });

  it("type with no key and no * → dropped + custom-kind-unmapped", async () => {
    const detector = httpDetector(
      {
        status: 200,
        body: {
          entities: [
            { type: "EMAIL", original: "a@b.ru" },
            { type: "PERSON", original: "Иван" },
          ],
        },
      },
      { kindMap: { PERSON: "person-name" } },
    );
    const result = await detector.scan(input(item("Иван mail a@b.ru\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.kind).toBe("person-name");
    expect(result.diagnostics?.[0]?.code).toBe("custom-kind-unmapped");
  });

  it("an Object.prototype key in entity.type is not a kindMap hit", async () => {
    // "toString" resolves on every object through the prototype chain —
    // treated as a mapping it would produce a garbage (function) kind or
    // skip the own-key fallback. Own keys only.
    const detector = httpDetector(
      {
        status: 200,
        body: { entities: [{ type: "toString", original: "Иван" }] },
      },
      { kindMap: { PERSON: "person-name" } },
    );
    const result = await detector.scan(input(item("Иван\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(0);
    expect(result.diagnostics?.map((d) => d.code)).toContain(
      "custom-kind-unmapped",
    );
  });

  it("an own kindMap key wins even when it shadows Object.prototype", async () => {
    // A literal `constructor:` property never gets index-signature
    // contextual typing — fromEntries keeps the FindingKind literal.
    const kindMap: CustomHttpConfig["kindMap"] = Object.fromEntries([
      ["constructor", "person-name"],
    ]);
    const detector = httpDetector(
      {
        status: 200,
        body: { entities: [{ type: "constructor", original: "Иван" }] },
      },
      { kindMap },
    );
    const result = await detector.scan(input(item("Иван\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.kind).toBe("person-name");
  });

  it("'*' remains an own-key fallback — prototype keys do not bypass it", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "hasOwnProperty", original: "Иван" }] },
    });
    const result = await detector.scan(input(item("Иван\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.kind).toBe("agw-entity");
  });

  it("verbatim miss → normalized whitespace match → low confidence", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "PERSON", original: "Иван  Петров" }] },
    });
    const result = await detector.scan(input(item("Автор Иван Петров\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.confidence).toBe("low");
    expect(result.findings[0]?.span).toEqual({ startLine: 1, endLine: 1 });
  });

  it("total miss → file-level finding, confidence low, never dropped", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "PERSON", original: "Призрак" }] },
    });
    const result = await detector.scan(input(item("nothing here\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.span).toBeUndefined();
    expect(result.findings[0]?.confidence).toBe("low");
  });

  it("service-provided start/end is trusted only when it matches original", async () => {
    const detector = httpDetector({
      status: 200,
      body: {
        entities: [
          { type: "PERSON", original: "Иван", start: 6, end: 10 },
          { type: "PERSON", original: "Петров", start: 0, end: 2 },
        ],
      },
    });
    const result = await detector.scan(input(item("Автор Иван Петров\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    // "Автор " is 6 chars → Иван at 6..10 — verified, span line 1.
    expect(result.findings[0]?.span).toEqual({ startLine: 1, endLine: 1 });
    // Wrong offsets for Петров → falls back to verbatim search — still found.
    expect(result.findings[1]?.span).toEqual({ startLine: 1, endLine: 1 });
  });

  it.each([
    { label: "missing positions", first: {}, lines: [1, 2] },
    {
      label: "verified first occurrence",
      first: { start: 0, end: 4 },
      lines: [1, 2],
    },
    {
      label: "verified second occurrence",
      first: { start: 7, end: 11 },
      lines: [2, 1],
    },
  ])(
    "duplicate originals reserve distinct occurrences: $label",
    async ({ first, lines }) => {
      const detector = httpDetector({
        status: 200,
        body: {
          entities: [
            { type: "PERSON", original: "Иван", ...first },
            { type: "PERSON", original: "Иван" },
          ],
        },
      });
      const result = await detector.scan(input(item("Иван x\nИван y\n")));
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.findings).toHaveLength(2);
      expect(result.findings.map((finding) => finding.span?.startLine)).toEqual(
        lines,
      );
    },
  );

  it("http failure → error result with stable code, never throws", async () => {
    const detector = httpDetector({ status: 500, body: {} });
    const result = await detector.scan(input(item("x")));
    expect(result).toMatchObject({
      status: "error",
      code: "custom-http-failed",
    });
  });

  it("malformed wire body → custom-response-malformed", async () => {
    const detector = httpDetector({ status: 200, body: { nope: true } });
    const result = await detector.scan(input(item("x")));
    expect(result).toMatchObject({
      status: "error",
      code: "custom-response-malformed",
    });
  });

  it("malformed entity entries → custom-entity-invalid diagnostic", async () => {
    const detector = httpDetector({
      status: 200,
      body: { entities: [{ type: "PERSON", original: "Иван" }, { bad: 1 }] },
    });
    const result = await detector.scan(input(item("Иван\n")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.diagnostics?.map((d) => d.code)).toContain(
      "custom-entity-invalid",
    );
  });

  it("sends path+text body and resolved secret header", async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = ((
      _u: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) => {
      if (init !== undefined) calls.push(init);
      return Promise.resolve(jsonResponse(200, { entities: [] }));
    }) as CustomFetch;
    const detector = createCustomDetector(
      {
        id: "extcheck",
        kind: "http",
        endpoint: "https://extcheck.example/check",
        headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
        kindMap: {},
      },
      { fetchImpl, envImpl: { EXTCHECK_API_KEY: "sk-live" }, cwd: "/cfg" },
    );
    await detector.scan(input(item("body text", "f.ts")));
    const headers = calls[0]?.headers as Record<string, string>;
    expect(headers["X-Api-Key"]).toBe("sk-live");
    const body = calls[0]?.body;
    expect(JSON.parse(typeof body === "string" ? body : "")).toEqual({
      path: "f.ts",
      text: "body text",
    });
  });
});
