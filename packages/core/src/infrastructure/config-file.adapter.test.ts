import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CONFIG_NAME, parseErrorOf } from "./config-file.adapter.fixture.js";
import type { ConfigFileDeps } from "./config-file.adapter.js";
import {
  ConfigFileError,
  parseConfigFile,
  readConfigFile,
} from "./config-file.adapter.js";

const readMissing = (): Promise<string> =>
  Promise.reject(
    Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }),
  );

const readOtherError = (): Promise<string> =>
  Promise.reject(
    Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }),
  );

const depsWith = (content: string): ConfigFileDeps => ({
  read: () => Promise.resolve(content),
});

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((error: unknown) => error);

describe("readConfigFile", () => {
  it("returns undefined when the file does not exist (defaults, not an error)", async () => {
    await expect(
      readConfigFile("/repo/code-scanner.config.json", { read: readMissing }),
    ).resolves.toBeUndefined();
  });

  it("propagates non-ENOENT read failures as ConfigFileError", async () => {
    const error = await errorOf(
      readConfigFile("/repo/code-scanner.config.json", {
        read: readOtherError,
      }),
    );
    expect(error).toBeInstanceOf(ConfigFileError);
    expect((error as ConfigFileError).key).toBe("code-scanner.config.json");
  });

  it("parses a valid full config", async () => {
    const config = await readConfigFile(
      "/repo/code-scanner.config.json",
      depsWith(
        JSON.stringify({
          schemaVersion: 1,
          streams: ["agw", "oss"],
          concurrency: { agw: 8, pi: 2, ossWorkers: 4, files: 16 },
          maxFileBytes: 2_097_152,
          cache: { enabled: false, dir: ".cache/corp" },
          domainsFile: "domains.txt",
          namesFile: "names.txt",
          piMaxFiles: 100,
          piMode: "triage",
          piTriageThreshold: 0.42,
          out: "report",
        }),
      ),
    );
    expect(config).toEqual({
      schemaVersion: 1,
      streams: ["agw", "oss"],
      concurrency: { agw: 8, pi: 2, ossWorkers: 4, files: 16 },
      maxFileBytes: 2_097_152,
      cache: { enabled: false, dir: ".cache/corp" },
      domainsFile: "domains.txt",
      namesFile: "names.txt",
      piMaxFiles: 100,
      piMode: "triage",
      piTriageThreshold: 0.42,
      out: "report",
    });
  });
});

describe("parseConfigFile — strict validation naming the key", () => {
  it("rejects an unknown top-level key (typo 'concurency')", () => {
    const error = parseErrorOf(JSON.stringify({ concurency: { pi: 2 } }));
    expect(error).toBeInstanceOf(ConfigFileError);
    expect((error as ConfigFileError).key).toBe("concurency");
  });

  it("rejects an unknown nested key", () => {
    const error = parseErrorOf(JSON.stringify({ concurrency: { pii: 2 } }));
    expect((error as ConfigFileError).key).toBe("concurrency.pii");
  });

  it("rejects out-of-range concurrency naming the key", () => {
    const error = parseErrorOf(JSON.stringify({ concurrency: { pi: 0 } }));
    expect((error as ConfigFileError).key).toBe("concurrency.pi");
    expect((error as ConfigFileError).message).toContain("1..128");

    const high = parseErrorOf(JSON.stringify({ concurrency: { files: 129 } }));
    expect((high as ConfigFileError).key).toBe("concurrency.files");
  });

  it("rejects non-positive maxFileBytes and piMaxFiles", () => {
    expect(
      (parseErrorOf(JSON.stringify({ maxFileBytes: 0 })) as ConfigFileError)
        .key,
    ).toBe("maxFileBytes");
    expect(
      (parseErrorOf(JSON.stringify({ piMaxFiles: -3 })) as ConfigFileError).key,
    ).toBe("piMaxFiles");
  });

  it("validates Pi mode and triage threshold", () => {
    expect(
      parseConfigFile(
        JSON.stringify({ piMode: "full", piTriageThreshold: 0 }),
        CONFIG_NAME,
      ),
    ).toMatchObject({ piMode: "full", piTriageThreshold: 0 });
    for (const value of ["selective", "", 1.1, -0.1, "0.3"]) {
      const config =
        typeof value === "string"
          ? { piMode: value }
          : { piTriageThreshold: value };
      expect(parseErrorOf(JSON.stringify(config))).toBeInstanceOf(
        ConfigFileError,
      );
    }
  });

  it("accepts a positive fioTaskTimeoutMs and rejects non-positive", () => {
    const parsed = parseConfigFile(
      JSON.stringify({ fioTaskTimeoutMs: 60_000 }),
      "code-scanner.config.json",
    );
    expect(parsed.fioTaskTimeoutMs).toBe(60_000);
    expect(
      (parseErrorOf(JSON.stringify({ fioTaskTimeoutMs: 0 })) as ConfigFileError)
        .key,
    ).toBe("fioTaskTimeoutMs");
    expect(
      (
        parseErrorOf(
          JSON.stringify({ fioTaskTimeoutMs: "30s" }),
        ) as ConfigFileError
      ).key,
    ).toBe("fioTaskTimeoutMs");
  });

  it("rejects wrong types naming the key", () => {
    const cases: readonly [string, string][] = [
      [JSON.stringify({ streams: "agw,oss" }), "streams"],
      [JSON.stringify({ streams: [42] }), "streams[0]"],
      [JSON.stringify({ maxFileBytes: "1M" }), "maxFileBytes"],
      [JSON.stringify({ cache: { enabled: "yes" } }), "cache.enabled"],
      [JSON.stringify({ cache: { dir: 5 } }), "cache.dir"],
      [JSON.stringify({ out: 3 }), "out"],
      [JSON.stringify({ judge: 17 }), "judge"],
      [JSON.stringify({ domainsFile: false }), "domainsFile"],
    ];
    for (const [json, key] of cases) {
      const error = parseErrorOf(json);
      expect(error, json).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key, json).toBe(key);
    }
  });

  it("accepts the pi batch keys and rejects bad values naming the key", () => {
    const parsed = parseConfigFile(
      JSON.stringify({
        piBatch: true,
        piBatchMaxFiles: 8,
        piBatchMaxInputTokens: 4000,
        piWindowTokens: 30_000,
      }),
      CONFIG_NAME,
    );
    expect(parsed).toMatchObject({
      piBatch: true,
      piBatchMaxFiles: 8,
      piBatchMaxInputTokens: 4000,
      piWindowTokens: 30_000,
    });
    const cases: readonly [string, string][] = [
      [JSON.stringify({ piBatch: "yes" }), "piBatch"],
      [JSON.stringify({ piWindowTokens: 0 }), "piWindowTokens"],
      [JSON.stringify({ piWindowTokens: "x" }), "piWindowTokens"],
      [JSON.stringify({ piBatchMaxFiles: 0 }), "piBatchMaxFiles"],
      [JSON.stringify({ piBatchMaxFiles: 65 }), "piBatchMaxFiles"],
      [JSON.stringify({ piBatchMaxFiles: 1.5 }), "piBatchMaxFiles"],
      [JSON.stringify({ piBatchMaxInputTokens: 0 }), "piBatchMaxInputTokens"],
      [
        JSON.stringify({ piBatchMaxInputTokens: "6k" }),
        "piBatchMaxInputTokens",
      ],
    ];
    for (const [json, key] of cases) {
      const error = parseErrorOf(json);
      expect(error, json).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key, json).toBe(key);
    }
  });

  it("accepts maskEdge 0, 1 and 2 and rejects anything else naming the key", () => {
    for (const value of [0, 1, 2]) {
      expect(
        parseConfigFile(JSON.stringify({ maskEdge: value }), CONFIG_NAME),
        String(value),
      ).toEqual({ maskEdge: value });
    }
    expect(parseConfigFile("{}", CONFIG_NAME)).not.toHaveProperty("maskEdge");
    for (const value of [-1, 3, 1.5, 0.1, "2", "", null, true, [], {}]) {
      const error = parseErrorOf(JSON.stringify({ maskEdge: value }));
      expect(error, JSON.stringify(value)).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key, JSON.stringify(value)).toBe(
        "maskEdge",
      );
    }
  });

  it("accepts piThinking levels and rejects others naming the key", () => {
    expect(
      parseConfigFile(JSON.stringify({ piThinking: "off" }), CONFIG_NAME),
    ).toMatchObject({ piThinking: "off" });
    for (const value of ["fast", "", 1, null]) {
      const error = parseErrorOf(JSON.stringify({ piThinking: value }));
      expect(error, String(value)).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key).toBe("piThinking");
    }
  });

  it("rejects malformed JSON and non-object roots", () => {
    expect(parseErrorOf("{oops")).toBeInstanceOf(ConfigFileError);
    expect(parseErrorOf("[1,2]")).toBeInstanceOf(ConfigFileError);
    expect(parseErrorOf('"str"')).toBeInstanceOf(ConfigFileError);
  });

  it("rejects an unsupported schemaVersion", () => {
    const error = parseErrorOf(JSON.stringify({ schemaVersion: 2 }));
    expect((error as ConfigFileError).key).toBe("schemaVersion");
    expect((error as ConfigFileError).message).toContain("1");
  });

  it("rejects the deferred judge config key", () => {
    const error = parseErrorOf(JSON.stringify({ judge: "jev" }));
    expect((error as ConfigFileError).key).toBe("judge");
    expect((error as ConfigFileError).message).toContain("known config key");
  });

  it("accepts a config without schemaVersion (unversioned = current)", () => {
    expect(parseConfigFile("{}", CONFIG_NAME)).toEqual({});
  });
});

describe("parseConfigFile — removed laya section", () => {
  it("keeps a legacy laya section as a bare presence marker", () => {
    expect(
      parseConfigFile(JSON.stringify({ laya: { url: "x" } }), CONFIG_NAME).laya,
    ).toEqual({ url: "x" });
  });
});

describe("readConfigFile on the real filesystem", () => {
  const withDir = async (
    body: (dir: string) => Promise<void>,
  ): Promise<void> => {
    const dir = await mkdtemp(join(tmpdir(), "cfg-"));
    try {
      await body(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const file = "code-scanner.config.json";

  it("reads a regular file", async () => {
    await withDir(async (dir) => {
      await writeFile(join(dir, file), '{"streams":["oss"]}');
      await expect(readConfigFile(join(dir, file))).resolves.toMatchObject({
        streams: ["oss"],
      });
    });
  });

  it("rejects a symlink without following it", async () => {
    await withDir(async (dir) => {
      await writeFile(join(dir, "real.json"), "{}");
      await symlink(join(dir, "real.json"), join(dir, file));
      await expect(readConfigFile(join(dir, file))).rejects.toBeInstanceOf(
        ConfigFileError,
      );
    });
  });

  it("rejects a FIFO instead of hanging", async () => {
    await withDir(async (dir) => {
      execFileSync("/usr/bin/mkfifo", [join(dir, file)]);
      await expect(readConfigFile(join(dir, file))).rejects.toBeInstanceOf(
        ConfigFileError,
      );
    });
  }, 2000);

  it("rejects an oversize file", async () => {
    await withDir(async (dir) => {
      await writeFile(join(dir, file), " ".repeat(1_048_577));
      await expect(readConfigFile(join(dir, file))).rejects.toBeInstanceOf(
        ConfigFileError,
      );
    });
  });

  it("does not echo file content in the error", async () => {
    await withDir(async (dir) => {
      await writeFile(join(dir, file), "SYNTHETIC-MARKER not json");
      const error = await errorOf(readConfigFile(join(dir, file)));
      expect(error).toBeInstanceOf(ConfigFileError);
      expect((error as Error).message).not.toContain("SYNTHETIC-MARKER");
    });
  });
});
