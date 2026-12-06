import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { ArgsError, CLI_VERSION, parseCliArgs, USAGE } from "./args.js";

const scan = (args: readonly string[]) => parseCliArgs(["scan", ...args]);

describe("parseCliArgs — scan", () => {
  it("parses target + all flags (spec cli-contract)", () => {
    const parsed = scan([
      ".",
      "--out",
      "r",
      "--streams",
      "agw,pi,oss",
      "--domains-file",
      "d.txt",
      "--names-file",
      "n.txt",
      "--max-file-bytes",
      "4096",
      "--concurrency",
      "8",
      "--pi-concurrency",
      "2",
      "--pi-max-files",
      "50",
      "--pi-batch",
      "--agw-concurrency",
      "6",
      "--no-cache",
      "--reveal",
      "--no-fail",
      "--config",
      "cfg.json",
    ]);
    expect(parsed).toEqual({
      command: "scan",
      target: ".",
      configPath: "cfg.json",
      flags: {
        streams: ["agw", "pi", "oss"],
        out: "r",
        domainsFile: "d.txt",
        namesFile: "n.txt",
        maxFileBytes: 4096,
        concurrency: 8,
        piConcurrency: 2,
        piMaxFiles: 50,
        piBatch: true,
        agwConcurrency: 6,
        noCache: true,
        reveal: true,
        noFail: true,
      },
    });
  });

  it("parses the classifier-gate flags (spec pi-classifier-gate)", () => {
    const parsed = scan([
      ".",
      "--pi-gate-url",
      "http://127.0.0.1:8009",
      "--pi-gate-threshold",
      "0.35",
      "--pi-gate-model",
      "kev-4b",
    ]);
    expect(parsed).toMatchObject({
      flags: {
        piGateUrl: "http://127.0.0.1:8009",
        piGateThreshold: 0.35,
        piGateModel: "kev-4b",
      },
    });
  });

  it("accepts a gate with whitespace around selected stream names", () => {
    expect(
      scan([
        ".",
        "--streams",
        "oss, pi ",
        "--pi-gate-url",
        "http://127.0.0.1:8009",
      ]),
    ).toMatchObject({ flags: { streams: ["oss", "pi"] } });
  });

  it("never echoes credentials or query of a rejected gate address", () => {
    for (const url of [
      "http://user:secret@gate.example/v1?token=T",
      "http://user:secret@[::1?token=T",
    ]) {
      const message = (() => {
        try {
          scan([".", "--pi-gate-url", url]);
          return "";
        } catch (error) {
          return (error as Error).message;
        }
      })();
      expect(message).not.toBe("");
      expect(message).not.toContain("secret");
      expect(message).not.toContain("token=T");
    }
  });

  it("rejects a gate address with userinfo, query or fragment without echoing it", () => {
    for (const url of [
      "http://user:secret@127.0.0.1:8009/v1",
      "http://127.0.0.1:8009/v1?token=T",
      "https://gate.example/v1#secret",
      "https://gate.example/v1?",
      "http://@127.0.0.1:8009/v1",
    ]) {
      const message = (() => {
        try {
          scan([".", "--pi-gate-url", url]);
          return "";
        } catch (error) {
          return (error as Error).message;
        }
      })();
      expect(message, url).toMatch(/userinfo, query or fragment/);
      expect(message).not.toContain("secret");
      expect(message).not.toContain("token=T");
    }
    expect(
      scan([".", "--pi-gate-url", "http://127.0.0.1:8009/v1"]),
    ).toMatchObject({ flags: { piGateUrl: "http://127.0.0.1:8009/v1" } });
  });

  it("rejects an unusable gate address or a gate without pi", () => {
    expect(() =>
      scan([".", "--pi-gate-url", "http://gate.example/v1"]),
    ).toThrow(/outside loopback must use https/);
    expect(() => scan([".", "--pi-gate-url", "not a url"])).toThrow(
      /not a valid URL/,
    );
    expect(() => scan([".", "--pi-gate-threshold", "0.5"])).toThrow(
      /need --pi-gate-url/,
    );
    expect(() =>
      scan([
        ".",
        "--pi-gate-threshold",
        "1.5",
        "--pi-gate-url",
        "http://127.0.0.1:8009",
      ]),
    ).toThrow(/--pi-gate-threshold must be in 0\.\.1/);
    expect(() =>
      scan([
        ".",
        "--streams",
        "agw,oss",
        "--pi-gate-url",
        "http://127.0.0.1:8009",
      ]),
    ).toThrow(/requires the pi stream/);
    // A remote https endpoint is allowed — the egress warning covers it.
    expect(
      scan([".", "--pi-gate-url", "https://gate.example/v1"]),
    ).toMatchObject({ flags: { piGateUrl: "https://gate.example/v1" } });
  });

  it("parses --no-pi-gate as the explicit opt-out", () => {
    const parsed = scan([".", "--no-pi-gate"]);
    expect(parsed).toMatchObject({ flags: { noPiGate: true } });
    expect(USAGE).toContain("--no-pi-gate");
  });

  it("rejects --no-pi-gate together with an enabling flag (usage error)", () => {
    expect(() =>
      scan([".", "--no-pi-gate", "--pi-gate-url", "http://127.0.0.1:8009"]),
    ).toThrow(/--no-pi-gate.*--pi-gate-url|--pi-gate-url.*--no-pi-gate/);
  });

  it("parses --baseline and --write-baseline beside the flag overrides", () => {
    expect(
      scan([".", "--baseline", "b.json", "--write-baseline=w.json"]),
    ).toEqual({
      command: "scan",
      target: ".",
      flags: {},
      baselinePath: "b.json",
      writeBaselinePath: "w.json",
    });
    expect(USAGE).toContain("--baseline <file>");
    expect(USAGE).toContain("--write-baseline <file>");
  });

  it.each(["--baseline", "--write-baseline"])(
    "rejects an empty %s value naming the flag",
    (flag) => {
      expect(() => scan([".", flag, " "])).toThrow(new RegExp(flag));
      expect(() => scan([".", flag])).toThrow(ArgsError);
    },
  );

  it("defaults: only target, no flag keys present", () => {
    const parsed = scan(["repo"]);
    expect(parsed).toEqual({
      command: "scan",
      target: "repo",
      flags: {},
    });
  });

  it("documents the batch-mode flag pair in the usage text", () => {
    expect(USAGE).toContain("--pi-batch");
    expect(USAGE).toContain("--no-pi-batch");
    expect(USAGE).toMatch(/--pi-batch[^\n]*\n[^\n]*default/);
  });

  it("parses --no-pi-batch as the explicit opt-out", () => {
    const parsed = scan([".", "--no-pi-batch"]);
    expect(parsed).toMatchObject({ flags: { piBatch: false } });
  });

  it("rejects --pi-batch together with --no-pi-batch (usage error)", () => {
    for (const order of [
      ["--pi-batch", "--no-pi-batch"],
      ["--no-pi-batch", "--pi-batch"],
    ]) {
      expect(() => scan([".", ...order])).toThrow(ArgsError);
      expect(() => scan([".", ...order])).toThrow(/--pi-batch/);
      expect(() => scan([".", ...order])).toThrow(/--no-pi-batch/);
    }
  });

  it("splits --streams on commas and trims", () => {
    const parsed = scan([".", "--streams", " agw , oss "]);
    expect(parsed).toMatchObject({ flags: { streams: ["agw", "oss"] } });
  });

  it("supports --flag=value form", () => {
    const parsed = scan([".", "--streams=oss"]);
    expect(parsed).toMatchObject({
      flags: { streams: ["oss"] },
    });
  });

  it("rejects an unknown flag naming it (usage error)", () => {
    expect(() => scan([".", "--bogus"])).toThrow(ArgsError);
    expect(() => scan([".", "--bogus"])).toThrow(/bogus/);
  });

  it("rejects extra positionals", () => {
    expect(() => scan(["a", "b"])).toThrow(/positional/);
  });

  it("rejects a missing positional", () => {
    expect(() => scan([])).toThrow(/positional/);
  });

  it("rejects non-integer --max-file-bytes naming the flag", () => {
    expect(() => scan([".", "--max-file-bytes", "abc"])).toThrow(
      /--max-file-bytes/,
    );
    expect(() => scan([".", "--max-file-bytes", "-5"])).toThrow(
      /--max-file-bytes/,
    );
  });

  it("parses --mask-edge 0, 1 and 2", () => {
    for (const edge of [0, 1, 2]) {
      expect(scan([".", "--mask-edge", String(edge)])).toMatchObject({
        flags: { maskEdge: edge },
      });
    }
    expect(scan(["."])).not.toHaveProperty("flags.maskEdge");
  });

  it("rejects --mask-edge outside 0..2 naming the flag", () => {
    for (const bad of ["3", "-1", "1.5", "abc", "", "01x", "1e0", "10"]) {
      expect(() => scan([".", "--mask-edge", bad]), bad).toThrow(/--mask-edge/);
    }
    expect(() => scan([".", "--mask-edge", "3"])).toThrow(
      /--mask-edge must be in 0\.\.2, got 3/,
    );
    expect(() => scan([".", "--mask-edge"])).toThrow(/mask-edge/);
  });

  it("documents --mask-edge in the usage text", () => {
    expect(USAGE).toContain("--mask-edge <n>");
  });

  it("rejects concurrency outside 1..128 naming the flag", () => {
    expect(() => scan([".", "--concurrency", "0"])).toThrow(/--concurrency/);
    expect(() => scan([".", "--pi-concurrency", "129"])).toThrow(
      /--pi-concurrency/,
    );
  });

  it.each([
    ["--pi-mode", "triage"],
    ["--pi-mode", "full"],
    ["--pi-triage-threshold", "0.3"],
  ])(
    "rejects the removed %s flag with a pointer to ADR 0009",
    (flag, value) => {
      expect(() => scan([".", flag, value])).toThrow(
        `${flag} was removed (ADR 0009)`,
      );
    },
  );

  it("rejects the deferred --judge option", () => {
    expect(() => scan([".", "--judge", "jev"])).toThrow(/judge/);
  });
});

describe("parseCliArgs — serve", () => {
  it("parses dir and default port", () => {
    expect(parseCliArgs(["serve", "report"])).toEqual({
      command: "serve",
      reportDir: "report",
      port: 8080,
    });
  });

  it("parses --port", () => {
    expect(parseCliArgs(["serve", "report", "--port", "9090"])).toMatchObject({
      port: 9090,
    });
  });

  it("parses --no-auth", () => {
    expect(parseCliArgs(["serve", "report", "--no-auth"])).toMatchObject({
      noAuth: true,
    });
  });

  it("rejects unknown flags and bad ports", () => {
    expect(() => parseCliArgs(["serve", "r", "--streams", "agw"])).toThrow(
      ArgsError,
    );
    expect(() => parseCliArgs(["serve", "r", "--port", "x"])).toThrow(/--port/);
    expect(() => parseCliArgs(["serve", "r", "--port", "65536"])).toThrow(
      /--port must be in 1\.\.65535, got 65536/,
    );
    expect(parseCliArgs(["serve", "r", "--port", "65535"])).toMatchObject({
      port: 65_535,
    });
  });
});

describe("parseCliArgs — numeric flags", () => {
  it("accepts only plain decimal digits", () => {
    for (const bad of ["0x10", "1e2", "10.0", " 10", "10 "]) {
      expect(() =>
        parseCliArgs(["scan", "r", "--max-file-bytes", bad]),
      ).toThrow(/positive integer/);
      expect(() => parseCliArgs(["scan", "r", "--concurrency", bad])).toThrow(
        /--concurrency must be in 1\.\.128/,
      );
    }
    expect(parseCliArgs(["scan", "r", "--max-file-bytes", "10"])).toMatchObject(
      { flags: { maxFileBytes: 10 } },
    );
  });
});

describe("parseCliArgs — ui", () => {
  it("accepts the same config path syntax as scan, only for the dashboard", () => {
    for (const command of [["scan", "."], ["ui"]]) {
      expect(
        parseCliArgs([...command, "--config=operator.json"]),
      ).toMatchObject({
        configPath: "operator.json",
      });
      expect(() => parseCliArgs([...command, "--config", " "])).toThrow(
        /must not be empty/,
      );
    }
    expect(() =>
      parseCliArgs(["serve", "report", "--config", "operator.json"]),
    ).toThrow(/--config/);
  });

  it("parses bare ui with the default port", () => {
    expect(parseCliArgs(["ui"])).toEqual({ command: "ui", port: 7070 });
  });

  it("parses --port", () => {
    expect(parseCliArgs(["ui", "--port", "9091"])).toEqual({
      command: "ui",
      port: 9091,
    });
  });

  it("parses --no-auth as an explicit opt-out", () => {
    expect(parseCliArgs(["ui", "--no-auth"])).toEqual({
      command: "ui",
      port: 7070,
      noAuth: true,
    });
  });

  it("takes no positional arguments", () => {
    expect(() => parseCliArgs(["ui", "extra"])).toThrow(/positional/);
  });

  it("rejects unknown flags and bad ports", () => {
    expect(() => parseCliArgs(["ui", "--streams", "agw"])).toThrow(ArgsError);
    // The dashboard takes the mask width from its trusted config only.
    expect(() => parseCliArgs(["ui", "--mask-edge", "1"])).toThrow(ArgsError);
    expect(() => parseCliArgs(["ui", "--port", "x"])).toThrow(/--port/);
    expect(() => parseCliArgs(["ui", "--port", "0"])).toThrow(
      /--port must be in 1\.\.65535, got 0/,
    );
    for (const bad of ["0x1F90", "1e3", "80.0", " 80", "+80", "-1"]) {
      expect(() => parseCliArgs(["ui", "--port", bad])).toThrow(/--port/);
    }
    expect(() => parseCliArgs(["ui", "--port", "70000"])).toThrow(
      /--port must be in 1\.\.65535, got 70000/,
    );
  });

  it("ui --help yields the help command", () => {
    expect(parseCliArgs(["ui", "--help"])).toEqual({ command: "help" });
  });
});

describe("parseCliArgs — top level", () => {
  it("--help and bare `help` yield the help command", () => {
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["scan", ".", "--help"])).toEqual({
      command: "help",
    });
  });

  it("--version yields the version command", () => {
    expect(parseCliArgs(["--version"])).toEqual({ command: "version" });
  });

  it("no command is a usage error", () => {
    expect(() => parseCliArgs([])).toThrow(ArgsError);
  });

  it("unknown command is a usage error naming it", () => {
    expect(() => parseCliArgs(["frobnicate"])).toThrow(/frobnicate/);
  });
});

describe("CLI_VERSION", () => {
  it("matches the package version", async () => {
    // The literal is copied from package.json: a release that bumps one
    // without the other would report the wrong --version.
    const pkg = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(CLI_VERSION).toBe(pkg.version);
  });
});
