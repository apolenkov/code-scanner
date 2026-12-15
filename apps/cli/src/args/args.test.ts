import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { CentralHistoryError } from "../central/lease.js";
import { UiApiError } from "../ui/add-stream/api.js";
import { ReportExportError } from "../ui/export/export-db.js";
import { outsideHome } from "../ui/fs/fs-path.js";
import { CLI_VERSION, parseCliArgs, USAGE } from "./args.js";
import { ArgsError } from "./args-error.js";
import { BaselineFileError } from "./baseline-file.js";

const scan = (args: readonly string[]) => parseCliArgs(["scan", ...args]);

describe("parseCliArgs — scan", () => {
  it("parses target + all flags (spec cli-contract)", () => {
    const parsed = scan([...splitArray0002()]);
    splitStep0018(parsed);
  });

  it("parses --baseline and --write-baseline beside the flag overrides", () => {
    expect(scan([".", "--baseline", "b.json", "--write-baseline=w.json"])).toEqual({
      ...splitObject0001(),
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

  it("parses --allow-check-errors and documents it", () => {
    expect(scan([".", "--allow-check-errors"])).toMatchObject({
      flags: { allowCheckErrors: true },
    });
    expect(scan(["."])).not.toHaveProperty("flags.allowCheckErrors");
    expect(USAGE).toContain("--allow-check-errors");
  });

  splitStep0027();
});

describe("parseCliArgs — serve", () => {
  caseStep0001();
  caseStep0002();
});

describe("parseCliArgs — numeric flags", () => {
  it("accepts only plain decimal digits", () => {
    ["0x10", "1e2", "10.0", " 10", "10 "].forEach((bad) => {
      {
        expect(() => parseCliArgs(["scan", "r", "--max-file-bytes", bad])).toThrow(
          /positive integer/,
        );
        expect(() => parseCliArgs(["scan", "r", "--concurrency", bad])).toThrow(
          /--concurrency must be in 1\.\.128/,
        );
      }
    });
    expect(parseCliArgs(["scan", "r", "--max-file-bytes", "10"])).toMatchObject({
      flags: { maxFileBytes: 10 },
    });
  });
});

describe("parseCliArgs — ui", () => {
  caseStep0003();
  caseStep0004();
  caseStep0005();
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
      await readFile(new URL("../../package.json", import.meta.url), "utf8"),
    ) as {
      version: string;
    };
    expect(CLI_VERSION).toBe(pkg.version);
  });
});

function caseStep0003(): void {
  it("accepts the same config path syntax as scan, only for the dashboard", () => {
    [["scan", "."], ["ui"]].forEach((command) => {
      {
        expect(parseCliArgs([...command, "--config=operator.json"])).toMatchObject({
          configPath: "operator.json",
        });
        expect(() => parseCliArgs([...command, "--config", " "])).toThrow(/must not be empty/);
      }
    });
    expect(() => parseCliArgs(["serve", "report", "--config", "operator.json"])).toThrow(
      /--config/,
    );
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
}

function caseStep0004(): void {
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
}

function caseStep0005(): void {
  it("rejects unknown flags and bad ports", () => {
    expect(() => parseCliArgs(["ui", "--streams", "agw"])).toThrow(ArgsError);
    // The dashboard takes the mask width from its trusted config only.
    expect(() => parseCliArgs(["ui", "--mask-edge", "1"])).toThrow(ArgsError);
    expect(() => parseCliArgs(["ui", "--port", "x"])).toThrow(/--port/);
    expect(() => parseCliArgs(["ui", "--port", "0"])).toThrow(
      /--port must be in 1\.\.65535, got 0/,
    );
    ["0x1F90", "1e3", "80.0", " 80", "+80", "-1"].forEach((bad) => {
      {
        expect(() => parseCliArgs(["ui", "--port", bad])).toThrow(/--port/);
      }
    });
    expect(() => parseCliArgs(["ui", "--port", "70000"])).toThrow(
      /--port must be in 1\.\.65535, got 70000/,
    );
  });
  it("ui --help yields the help command", () => {
    expect(parseCliArgs(["ui", "--help"])).toEqual({ command: "help" });
  });
}

function caseStep0001(): void {
  it("parses dir and default port", () => {
    expect(parseCliArgs(["serve", "report"])).toEqual({
      command: "serve",
      reportDir: "report",
      port: 8080,
    });
  });
  it("serve parses --port", () => {
    expect(parseCliArgs(["serve", "report", "--port", "9090"])).toMatchObject({
      port: 9090,
    });
  });
  it("parses --no-auth", () => {
    expect(parseCliArgs(["serve", "report", "--no-auth"])).toMatchObject({
      noAuth: true,
    });
  });
}

function caseStep0002(): void {
  it("serve rejects unknown flags and bad ports", () => {
    expect(() => parseCliArgs(["serve", "r", "--streams", "agw"])).toThrow(ArgsError);
    expect(() => parseCliArgs(["serve", "r", "--port", "x"])).toThrow(/--port/);
    expect(() => parseCliArgs(["serve", "r", "--port", "65536"])).toThrow(
      /--port must be in 1\.\.65535, got 65536/,
    );
    expect(parseCliArgs(["serve", "r", "--port", "65535"])).toMatchObject({
      port: 65_535,
    });
  });
}

function splitStep0001(parsed: import("./args.js").ParsedArgs): void {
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
      allowCheckErrors: true,
      failOnSkip: true,
    },
  });
}

function splitStep0002(parsed: import("./args.js").ParsedArgs): void {
  splitStep0001(parsed);
}

function splitStep0003(parsed: import("./args.js").ParsedArgs): void {
  splitStep0002(parsed);
}

function splitStep0004(parsed: import("./args.js").ParsedArgs): void {
  splitStep0003(parsed);
}

function splitStep0005(parsed: import("./args.js").ParsedArgs): void {
  splitStep0004(parsed);
}

function splitStep0006(parsed: import("./args.js").ParsedArgs): void {
  splitStep0005(parsed);
}

function splitStep0007(parsed: import("./args.js").ParsedArgs): void {
  splitStep0006(parsed);
}

function splitStep0008(parsed: import("./args.js").ParsedArgs): void {
  splitStep0007(parsed);
}

function splitStep0009(parsed: import("./args.js").ParsedArgs): void {
  splitStep0008(parsed);
}

function splitStep0010(parsed: import("./args.js").ParsedArgs): void {
  splitStep0009(parsed);
}

function splitStep0011(parsed: import("./args.js").ParsedArgs): void {
  splitStep0010(parsed);
}

function splitStep0012(parsed: import("./args.js").ParsedArgs): void {
  splitStep0011(parsed);
}

function splitStep0013(parsed: import("./args.js").ParsedArgs): void {
  splitStep0012(parsed);
}

function splitStep0014(parsed: import("./args.js").ParsedArgs): void {
  splitStep0013(parsed);
}

function splitStep0015(parsed: import("./args.js").ParsedArgs): void {
  splitStep0014(parsed);
}

function splitStep0016(parsed: import("./args.js").ParsedArgs): void {
  splitStep0015(parsed);
}

function splitStep0017(parsed: import("./args.js").ParsedArgs): void {
  splitStep0016(parsed);
}

function splitStep0018(parsed: import("./args.js").ParsedArgs): void {
  splitStep0017(parsed);
}

type SplitArray0001Type = readonly string[];
function splitArray0001(): SplitArray0001Type {
  return [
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
    "--allow-check-errors",
    "--fail-on-skip",
    "--config",
    "cfg.json",
  ];
}

type SplitArray0002Type = readonly string[];
function splitArray0002(): SplitArray0002Type {
  return [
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
    ...splitArray0001(),
  ];
}

type SplitObject0001Type = Pick<
  {
    command: string;
    target: string;
    flags: Record<string, never>;
    baselinePath: string;
    writeBaselinePath: string;
  },
  "command" | "target" | "flags" | "baselinePath" | "writeBaselinePath"
>;
function splitObject0001(): SplitObject0001Type {
  return {
    command: "scan",
    target: ".",
    flags: {},
    baselinePath: "b.json",
    writeBaselinePath: "w.json",
  };
}

function splitStep0019(): void {
  it("rejects concurrency outside 1..128 naming the flag", () => {
    expect(() => scan([".", "--concurrency", "0"])).toThrow(/--concurrency/);
    expect(() => scan([".", "--pi-concurrency", "129"])).toThrow(/--pi-concurrency/);
  });
  it.each([
    ["--pi-mode", "triage"],
    ["--pi-mode", "full"],
    ["--pi-triage-threshold", "0.3"],
  ])("rejects the removed %s flag with a pointer to ADR 0009", (flag, value) => {
    expect(() => scan([".", flag, value])).toThrow(`${flag} was removed (ADR 0009)`);
  });
  it("rejects the deferred --judge option", () => {
    expect(() => scan([".", "--judge", "jev"])).toThrow(/judge/);
  });
}

function splitStep0020(): void {
  it("rejects --mask-edge outside 0..2 naming the flag", () => {
    ["3", "-1", "1.5", "abc", "", "01x", "1e0", "10"].forEach((bad) => {
      {
        expect(() => scan([".", "--mask-edge", bad]), bad).toThrow(/--mask-edge/);
      }
    });
    expect(() => scan([".", "--mask-edge", "3"])).toThrow(/--mask-edge must be in 0\.\.2, got 3/);
    expect(() => scan([".", "--mask-edge"])).toThrow(/mask-edge/);
  });
  it("documents --mask-edge in the usage text", () => {
    expect(USAGE).toContain("--mask-edge <n>");
  });
  splitStep0019();
}

function splitStep0021(): void {
  it("rejects non-integer --max-file-bytes naming the flag", () => {
    expect(() => scan([".", "--max-file-bytes", "abc"])).toThrow(/--max-file-bytes/);
    expect(() => scan([".", "--max-file-bytes", "-5"])).toThrow(/--max-file-bytes/);
  });
  it("parses --mask-edge 0, 1 and 2", () => {
    [0, 1, 2].forEach((edge) => {
      {
        expect(scan([".", "--mask-edge", String(edge)])).toMatchObject({
          flags: { maskEdge: edge },
        });
      }
    });
    expect(scan(["."])).not.toHaveProperty("flags.maskEdge");
  });
  splitStep0020();
}

function splitStep0022(): void {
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
  splitStep0021();
}

function splitStep0023(): void {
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
  splitStep0022();
}

function splitStep0024(): void {
  it("rejects --pi-batch together with --no-pi-batch (usage error)", () => {
    [
      ["--pi-batch", "--no-pi-batch"],
      ["--no-pi-batch", "--pi-batch"],
    ].forEach((order) => {
      {
        expect(() => scan([".", ...order])).toThrow(ArgsError);
        expect(() => scan([".", ...order])).toThrow(/--pi-batch/);
        expect(() => scan([".", ...order])).toThrow(/--no-pi-batch/);
      }
    });
  });
  splitStep0023();
}

function splitStep0025(): void {
  it("documents the batch-mode flag pair in the usage text", () => {
    expect(USAGE).toContain("--pi-batch");
    expect(USAGE).toContain("--no-pi-batch");
    expect(USAGE).toMatch(/--pi-batch[^\n]*\n[^\n]*default/);
  });
  it("parses --no-pi-batch as the explicit opt-out", () => {
    const parsed = scan([".", "--no-pi-batch"]);
    expect(parsed).toMatchObject({ flags: { piBatch: false } });
  });
  splitStep0024();
}

function splitStep0026(): void {
  it("defaults: only target, no flag keys present", () => {
    const parsed = scan(["repo"]);
    expect(parsed).toEqual({
      command: "scan",
      target: "repo",
      flags: {},
    });
  });
  splitStep0025();
}

function splitStep0027(): void {
  it("parses --fail-on-skip as a scan-only flag and documents it", () => {
    expect(scan([".", "--fail-on-skip"])).toMatchObject({
      flags: { failOnSkip: true },
    });
    expect(scan(["."])).not.toHaveProperty("flags.failOnSkip");
    expect(USAGE).toContain("--fail-on-skip");
    expect(() => parseCliArgs(["ui", "--fail-on-skip"])).toThrow(ArgsError);
    expect(() => parseCliArgs(["serve", "r", "--fail-on-skip"])).toThrow(ArgsError);
  });
  splitStep0026();
}

const errorOf = (build: () => unknown): Error => {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
  throw new Error("expected the factory to throw");
};

const errorConstructorCases = (): readonly [string, string, () => Error][] => [
  ["ArgsError", "ArgsError", () => new ArgsError("bad flag")],
  ["BaselineFileError", "BaselineFileError", () => new BaselineFileError("bad baseline")],
  ["CentralHistoryError", "CentralHistoryError", () => new CentralHistoryError("unavailable")],
  ["UiApiError", "UiApiError", () => new UiApiError("not-found", "missing")],
  [
    "ReportExportError",
    "ReportExportError",
    () => new ReportExportError("scan-not-found", "missing"),
  ],
  ["UiFsError", "UiApiError", () => errorOf(outsideHome)],
];

const errorConstructorNameTest = (): void => {
  it("keeps constructor.name equal to the error type name", () => {
    errorConstructorCases().forEach(([constructorName, name, make]) => {
      const error = make();
      expect(error.constructor.name).toBe(constructorName);
      expect(String(error)).toContain(name);
    });
  });
};

const errorInstanceTest = (): void => {
  it("keeps instanceof, message and cause", () => {
    const cause = new Error("inner");
    const error = new BaselineFileError("bad baseline", { cause });
    expect(error).toBeInstanceOf(BaselineFileError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("BaselineFileError");
    expect(error.message).toBe("bad baseline");
    expect(error.cause).toBe(cause);
  });
};

describe("defineErrorType error constructors", () => {
  errorConstructorNameTest();
  errorInstanceTest();
});
