import { EventEmitter } from "node:events";

import { describe, expect, it } from "vitest";

import type { CustomSpawnFn } from "./command.adapter.js";
import { createCustomDetector } from "./custom.detector.js";
import type { CustomCommandConfig, CustomHttpConfig } from "./custom-config.js";
import {
  CUSTOM_ADAPTER_VERSION,
  customDetectorVersion,
  requiredEnvVars,
} from "./custom-config.js";

// The strict `customDetectors` schema is validated upstream by core's
// parseCustomDetectors (config-file.adapter.test.ts covers rejection
// cases); the detector receives an already-validated config. These tests
// build literals — no second validator lives here.

const httpConfig: CustomHttpConfig = {
  id: "extcheck",
  kind: "http",
  endpoint: "https://extcheck.example/check",
  headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
  kindMap: { PERSON: "person-name", "*": "agw-entity" },
};

const commandConfig: CustomCommandConfig = {
  id: "mytool",
  kind: "command",
  command: "corp-lint",
  args: ["--json"],
};

describe("requiredEnvVars", () => {
  it("lists the env var names referenced by headersEnv, sorted", () => {
    const config: CustomHttpConfig = {
      ...httpConfig,
      headersEnv: { "X-B": "B_KEY", "X-A": "A_KEY" },
    };
    expect(requiredEnvVars(config)).toEqual(["A_KEY", "B_KEY"]);
  });

  it("is empty when headersEnv is absent", () => {
    expect(requiredEnvVars(commandConfig)).toEqual([]);
  });
});

describe("customDetectorVersion", () => {
  it("embeds adapter version, id and a config hash", () => {
    const version = customDetectorVersion(httpConfig);
    expect(version.startsWith(`${CUSTOM_ADAPTER_VERSION}:extcheck:`)).toBe(
      true,
    );
  });

  it("hashes material in code-unit key order, not the host collation", () => {
    // Golden captured with UTF-16 code-unit order ("z" U+007A before "ä"
    // U+00E4); a localeCompare sort under the default en collation would
    // order "ä" first and move the version hash with the host locale.
    expect(
      customDetectorVersion({
        ...httpConfig,
        headersEnv: { "\u00E4": "A_KEY", z: "Z_KEY" },
      }),
    ).toBe(`${CUSTOM_ADAPTER_VERSION}:extcheck:6481cd1be3d8de19`);
  });

  it("changes when wire-relevant config changes", () => {
    const a = customDetectorVersion(httpConfig);
    const b = customDetectorVersion({
      ...httpConfig,
      kindMap: { PERSON: "agw-entity" },
    });
    const c = customDetectorVersion({ ...httpConfig, timeoutMs: 5000 });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it("is stable for equivalent config regardless of key order", () => {
    const reordered: CustomHttpConfig = {
      kindMap: { PERSON: "person-name", "*": "agw-entity" },
      endpoint: "https://extcheck.example/check",
      kind: "http",
      headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
      id: "extcheck",
    };
    expect(customDetectorVersion(httpConfig)).toBe(
      customDetectorVersion(reordered),
    );
  });
});

describe("createCustomDetector — env resolution", () => {
  it("throws custom-missing-env naming the env var and detector id", () => {
    expect(() =>
      createCustomDetector(httpConfig, { envImpl: {}, cwd: "/cfg" }),
    ).toThrow(/EXTCHECK_API_KEY/);
    expect(() =>
      createCustomDetector(httpConfig, { envImpl: {}, cwd: "/cfg" }),
    ).toThrow(/extcheck/);
  });

  it("constructs when the referenced env vars exist", () => {
    const detector = createCustomDetector(httpConfig, {
      envImpl: { EXTCHECK_API_KEY: "secret" },
      cwd: "/cfg",
    });
    expect(detector.id).toBe("extcheck");
    expect(detector.version).toContain("extcheck");
  });

  it("command detector passes headersEnv values through to the child env", async () => {
    const config: CustomCommandConfig = {
      ...commandConfig,
      headersEnv: { "X-Key": "TOOL_KEY" },
    };
    // The assertion rides the real seam: the child env the detector hands to
    // spawn must carry the resolved secret and nothing outside the allowlist.
    const envs: Record<string, string>[] = [];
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
    }
    const spawnImpl: CustomSpawnFn = (_command, _args, options) => {
      envs.push(options.env);
      const child = new FakeChild();
      queueMicrotask(() => child.emit("close", 0, null));
      return child;
    };
    const detector = createCustomDetector(config, {
      envImpl: {
        TOOL_KEY: "v",
        PATH: "/bin",
        AWS_SECRET_ACCESS_KEY: "leak-me-not",
      },
      cwd: "/cfg",
      spawnImpl,
    });
    await detector.scan({
      item: {
        path: "src/a.ts",
        absPath: "/repo/src/a.ts",
        sha256: "x".repeat(64),
        sizeBytes: 1,
        text: "x",
      },
      signal: new AbortController().signal,
    });
    expect(detector.id).toBe("mytool");
    expect(envs).toEqual([{ PATH: "/bin", TOOL_KEY: "v" }]);
  });
});
