import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ConfigFileDeps } from "./config-file.adapter.js";
import {
  ConfigFileError,
  parseConfigFile,
  readConfigFile,
} from "./config-file.adapter.js";

const CONFIG_NAME = "code-scanner.config.json";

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

const parseErrorOf = (json: string): unknown => {
  try {
    parseConfigFile(json, CONFIG_NAME);
    return undefined;
  } catch (error) {
    return error;
  }
};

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

  it("accepts the piGate keys and rejects bad values naming the key", () => {
    const parsed = parseConfigFile(
      JSON.stringify({
        piGate: {
          url: "http://127.0.0.1:8009",
          model: "kev-latest",
          threshold: 0.2,
          timeoutMs: 30_000,
        },
      }),
      CONFIG_NAME,
    );
    expect(parsed).toMatchObject({
      piGate: {
        url: "http://127.0.0.1:8009",
        model: "kev-latest",
        threshold: 0.2,
        timeoutMs: 30_000,
      },
    });
    const cases: readonly [string, string][] = [
      [JSON.stringify({ piGate: 3 }), "piGate"],
      [JSON.stringify({ piGate: { url: 3 } }), "piGate.url"],
      [JSON.stringify({ piGate: { url: "" } }), "piGate.url"],
      // Userinfo, query and fragment would land in scans.request_json.
      [
        JSON.stringify({ piGate: { url: "http://u:p@127.0.0.1:8009/v1" } }),
        "piGate.url",
      ],
      [
        JSON.stringify({ piGate: { url: "http://127.0.0.1:8009/v1?t=1" } }),
        "piGate.url",
      ],
      [
        JSON.stringify({ piGate: { url: "http://127.0.0.1:8009/v1#frag" } }),
        "piGate.url",
      ],
      [JSON.stringify({ piGate: { threshold: 1.5 } }), "piGate.threshold"],
      [JSON.stringify({ piGate: { threshold: "0.2" } }), "piGate.threshold"],
      [JSON.stringify({ piGate: { timeoutMs: 0 } }), "piGate.timeoutMs"],
      [JSON.stringify({ piGate: { token: "secret" } }), "piGate.token"],
    ];
    for (const [json, key] of cases) {
      const error = parseErrorOf(json);
      expect(error, json).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key, json).toBe(key);
    }
  });

  it("accepts the piGate pin pair and rejects a partial or unsafe pin", () => {
    const parsed = parseConfigFile(
      JSON.stringify({
        piGate: {
          url: "http://127.0.0.1:8009",
          modelRevision: "rev-abc123",
          routeFingerprint: "route-abc123",
        },
      }),
      CONFIG_NAME,
    );
    expect(parsed.piGate).toMatchObject({
      modelRevision: "rev-abc123",
      routeFingerprint: "route-abc123",
    });
    // Both identity fields pin one deployment — a half-pin would attest
    // nothing and must not parse (same fail-closed rule as the `pi` pin).
    const cases: readonly [string, string][] = [
      [
        JSON.stringify({ piGate: { modelRevision: "rev-1" } }),
        "piGate.routeFingerprint",
      ],
      [
        JSON.stringify({ piGate: { routeFingerprint: "route-1" } }),
        "piGate.modelRevision",
      ],
      [
        JSON.stringify({ piGate: { modelRevision: "bad pin" } }),
        "piGate.modelRevision",
      ],
      [
        JSON.stringify({ piGate: { routeFingerprint: 3 } }),
        "piGate.routeFingerprint",
      ],
    ];
    for (const [json, key] of cases) {
      const error = parseErrorOf(json);
      expect(error, json).toBeInstanceOf(ConfigFileError);
      expect((error as ConfigFileError).key, json).toBe(key);
    }
  });

  it("accepts piGate: false as the explicit opt-out", () => {
    expect(
      parseConfigFile(JSON.stringify({ piGate: false }), CONFIG_NAME).piGate,
    ).toBe(false);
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

describe("parseConfigFile — customDetectors", () => {
  const commandEntry = {
    id: "mytool",
    kind: "command",
    command: "corp-lint",
    args: ["--strict"],
  };
  const httpEntry = {
    id: "extcheck",
    kind: "http",
    endpoint: "https://extcheck.example/check",
    headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
    kindMap: { PERSON: "person-name", "*": "agw-entity" },
    concurrency: 8,
    timeoutMs: 30_000,
  };

  it("accepts valid command and http entries", () => {
    const config = parseConfigFile(
      JSON.stringify({ customDetectors: [commandEntry, httpEntry] }),
      CONFIG_NAME,
    );
    expect(config.customDetectors).toEqual([
      {
        id: "mytool",
        kind: "command",
        command: "corp-lint",
        args: ["--strict"],
      },
      httpEntry,
    ]);
  });

  it("rejects an entry with an unknown key", () => {
    const error = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ ...commandEntry, apiKey: "sk-plaintext" }],
      }),
    );
    expect((error as ConfigFileError).key).toBe("customDetectors[0].apiKey");
  });

  it("rejects a duplicate id and an id reserved by a first-party stream", () => {
    const dup = parseErrorOf(
      JSON.stringify({ customDetectors: [commandEntry, commandEntry] }),
    );
    expect((dup as ConfigFileError).key).toBe("customDetectors[1].id");

    const reserved = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ id: "agw", kind: "command", command: "x" }],
      }),
    );
    expect((reserved as ConfigFileError).key).toBe("customDetectors[0].id");
  });

  it("rejects a custom id reserved for the removed laya stream", () => {
    const legacyId = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ id: "laya", kind: "command", command: "x" }],
      }),
    );
    expect((legacyId as ConfigFileError).key).toBe("customDetectors[0].id");
    expect((legacyId as ConfigFileError).message).toContain("reserved");
  });

  it("rejects a custom id reserved for historic Jev scan metadata", () => {
    const legacyId = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ id: "jev", kind: "command", command: "x" }],
      }),
    );
    expect(legacyId).toBeInstanceOf(ConfigFileError);
    expect((legacyId as ConfigFileError).key).toBe("customDetectors[0].id");
    expect((legacyId as ConfigFileError).message).toContain(
      "reserved by a first-party stream",
    );
  });

  it("rejects an http entry without endpoint / a command entry without command", () => {
    expect(
      (
        parseErrorOf(
          JSON.stringify({
            customDetectors: [{ id: "z", kind: "http" }],
          }),
        ) as ConfigFileError
      ).key,
    ).toBe("customDetectors[0].endpoint");
    expect(
      (
        parseErrorOf(
          JSON.stringify({
            customDetectors: [{ id: "z", kind: "command" }],
          }),
        ) as ConfigFileError
      ).key,
    ).toBe("customDetectors[0].command");
  });

  it("rejects kind values outside command|http", () => {
    const error = parseErrorOf(
      JSON.stringify({ customDetectors: [{ id: "z", kind: "grpc" }] }),
    );
    expect((error as ConfigFileError).key).toBe("customDetectors[0].kind");
  });

  it("rejects kindMap values that are not FindingKinds", () => {
    const error = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ ...httpEntry, kindMap: { PERSON: "not-a-kind" } }],
      }),
    );
    expect((error as ConfigFileError).key).toBe("customDetectors[0].kindMap");
  });

  it("rejects headersEnv values that are not env-var names", () => {
    const error = parseErrorOf(
      JSON.stringify({
        customDetectors: [
          { ...httpEntry, headersEnv: { "X-Key": "not an env name!!" } },
        ],
      }),
    );
    expect((error as ConfigFileError).key).toBe(
      "customDetectors[0].headersEnv",
    );
  });

  it.each(["CODESCAN_BASELINE_KEY", "codescan_ui_token", "CODE_SCANNER_X"])(
    "rejects headersEnv that references the tool's own variable %s",
    (name) => {
      const error = parseErrorOf(
        JSON.stringify({
          customDetectors: [{ ...httpEntry, headersEnv: { "X-Key": name } }],
        }),
      );
      expect((error as ConfigFileError).key).toBe(
        "customDetectors[0].headersEnv",
      );
      expect((error as Error).message).toContain(
        `headersEnv must not reference ${name}`,
      );
    },
  );

  it("rejects out-of-range entry concurrency/timeoutMs", () => {
    const conc = parseErrorOf(
      JSON.stringify({ customDetectors: [{ ...httpEntry, concurrency: 0 }] }),
    );
    expect((conc as ConfigFileError).key).toBe(
      "customDetectors[0].concurrency",
    );
    const timeout = parseErrorOf(
      JSON.stringify({ customDetectors: [{ ...httpEntry, timeoutMs: -1 }] }),
    );
    expect((timeout as ConfigFileError).key).toBe(
      "customDetectors[0].timeoutMs",
    );
  });
});

describe("parseConfigFile — removed laya section", () => {
  it("keeps a legacy laya section as a bare presence marker", () => {
    expect(
      parseConfigFile(JSON.stringify({ laya: { url: "x" } }), CONFIG_NAME).laya,
    ).toEqual({ url: "x" });
  });
});

describe("parseConfigFile — pi deployment pins", () => {
  it("accepts the pinned identity pair", () => {
    expect(
      parseConfigFile(
        JSON.stringify({
          pi: {
            modelRevision:
              "d261518e5a539ad0bdc748dd6088fa634c996b294b2988be64d04bbdef663db0",
            routeFingerprint:
              "relay:2b8d43224677ecbf9404a392c13044b2d68e495c6920cbf73ccc1d942eeec8b7",
          },
        }),
        CONFIG_NAME,
      ).pi,
    ).toEqual({
      modelRevision:
        "d261518e5a539ad0bdc748dd6088fa634c996b294b2988be64d04bbdef663db0",
      routeFingerprint:
        "relay:2b8d43224677ecbf9404a392c13044b2d68e495c6920cbf73ccc1d942eeec8b7",
    });
  });

  it("accepts pinFromEndpoint alone, only as the literal true", () => {
    expect(
      parseConfigFile(
        JSON.stringify({ pi: { pinFromEndpoint: true } }),
        CONFIG_NAME,
      ).pi,
    ).toEqual({ pinFromEndpoint: true });
    for (const bad of [false, "true", 1, null]) {
      expect(
        (
          parseErrorOf(
            JSON.stringify({ pi: { pinFromEndpoint: bad } }),
          ) as ConfigFileError
        ).key,
      ).toBe("pi.pinFromEndpoint");
    }
  });

  it("refuses pinFromEndpoint mixed with manual pins, naming both keys", () => {
    for (const manual of ["modelRevision", "routeFingerprint"]) {
      const error = parseErrorOf(
        JSON.stringify({ pi: { pinFromEndpoint: true, [manual]: "rev-1" } }),
      ) as ConfigFileError;
      expect(error.key).toBe("pi.pinFromEndpoint");
      expect(error.message).toContain(manual);
    }
  });

  it("reads the pi provider fields, with or without pins", () => {
    const provider = {
      providerId: "prov-1",
      apiKeyEnv: "SOME_PI_KEY",
      modelId: "vendor/model-2",
    };
    const only = parseConfigFile(JSON.stringify({ pi: provider }), CONFIG_NAME);
    expect(only.piProvider).toEqual(provider);
    expect(only.pi).toBeUndefined();
    const both = parseConfigFile(
      JSON.stringify({ pi: { ...provider, pinFromEndpoint: true } }),
      CONFIG_NAME,
    );
    expect(both.piProvider).toEqual(provider);
    expect(both.pi).toEqual({ pinFromEndpoint: true });
    const partial = parseConfigFile(
      JSON.stringify({ pi: { providerId: "prov-1" } }),
      CONFIG_NAME,
    );
    expect(partial.piProvider).toEqual({ providerId: "prov-1" });
    expect(parseConfigFile("{}", CONFIG_NAME).piProvider).toBeUndefined();
  });

  it("rejects an apiKeyEnv that is not an upper-case name or is an operator variable", () => {
    for (const bad of [
      "path",
      "1KEY",
      "A-B",
      "",
      "PATH",
      "HOME",
      "NODE_OPTIONS",
      "CODE_SCANNER_PI_GATE_TOKEN",
      "HTTPS_PROXY",
      42,
    ]) {
      expect(
        (
          parseErrorOf(
            JSON.stringify({ pi: { apiKeyEnv: bad } }),
          ) as ConfigFileError
        ).key,
      ).toBe("pi.apiKeyEnv");
    }
  });

  it("rejects unsafe provider and model ids", () => {
    for (const [key, bad] of [
      ["providerId", "a b"],
      ["providerId", ""],
      ["providerId", '"x'],
      ["modelId", "m\nx"],
      ["modelId", "-lead"],
      // Longer ids would overflow the 128-char detector version.
      ["modelId", "m".repeat(101)],
    ]) {
      expect(
        (
          parseErrorOf(
            JSON.stringify({ pi: { [key ?? ""]: bad } }),
          ) as ConfigFileError
        ).key,
      ).toBe(`pi.${key ?? ""}`);
    }
  });

  it("requires both identity fields together", () => {
    expect(
      (
        parseErrorOf(
          JSON.stringify({ pi: { modelRevision: "rev-1" } }),
        ) as ConfigFileError
      ).key,
    ).toBe("pi.routeFingerprint");
    expect(
      (
        parseErrorOf(
          JSON.stringify({ pi: { routeFingerprint: "route-1" } }),
        ) as ConfigFileError
      ).key,
    ).toBe("pi.modelRevision");
  });

  it("rejects unsafe pin values and unknown keys naming the key", () => {
    const planted = ["pass", "word=INJECTION"].join("");
    expect(
      (
        parseErrorOf(
          JSON.stringify({ pi: { modelRevision: planted } }),
        ) as ConfigFileError
      ).key,
    ).toBe("pi.modelRevision");
    expect(
      (
        parseErrorOf(
          JSON.stringify({
            pi: { modelRevision: "rev-1", routeFingerprint: "r-1", extra: 1 },
          }),
        ) as ConfigFileError
      ).key,
    ).toBe("pi.extra");
    expect(
      (parseErrorOf(JSON.stringify({ pi: 4 })) as ConfigFileError).key,
    ).toBe("pi");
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
