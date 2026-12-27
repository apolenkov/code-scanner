import { describe, expect, it } from "vitest";

import { CONFIG_NAME, parseErrorOf } from "./config-file.adapter.fixture.js";
import { ConfigFileError, parseConfigFile } from "./config-file.adapter.js";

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

describe("parseConfigFile — customDetectors", () => {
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
});

describe("parseConfigFile — customDetectors (part 2)", () => {
  it("rejects a duplicate id and an id reserved by a first-party stream", () => {
    const dup = parseErrorOf(JSON.stringify({ customDetectors: [commandEntry, commandEntry] }));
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
});

describe("parseConfigFile — customDetectors (part 3)", () => {
  it("rejects a custom id reserved for historic Jev scan metadata", () => {
    const legacyId = parseErrorOf(
      JSON.stringify({
        customDetectors: [{ id: "jev", kind: "command", command: "x" }],
      }),
    );
    expect(legacyId).toBeInstanceOf(ConfigFileError);
    expect((legacyId as ConfigFileError).key).toBe("customDetectors[0].id");
    expect((legacyId as ConfigFileError).message).toContain("reserved by a first-party stream");
  });
});

describe("parseConfigFile — customDetectors (part 4)", () => {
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
    const error = parseErrorOf(JSON.stringify({ customDetectors: [{ id: "z", kind: "grpc" }] }));
    expect((error as ConfigFileError).key).toBe("customDetectors[0].kind");
  });
});

describe("parseConfigFile — customDetectors (part 5)", () => {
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
        customDetectors: [{ ...httpEntry, headersEnv: { "X-Key": "not an env name!!" } }],
      }),
    );
    expect((error as ConfigFileError).key).toBe("customDetectors[0].headersEnv");
  });
});

describe("parseConfigFile — customDetectors (part 6)", () => {
  it.each(["CODESCAN_BASELINE_KEY", "codescan_ui_token", "CODE_SCANNER_X"])(
    "rejects headersEnv that references the tool's own variable %s",
    (name) => {
      const error = parseErrorOf(
        JSON.stringify({
          customDetectors: [{ ...httpEntry, headersEnv: { "X-Key": name } }],
        }),
      );
      expect((error as ConfigFileError).key).toBe("customDetectors[0].headersEnv");
      expect((error as Error).message).toContain(`headersEnv must not reference ${name}`);
    },
  );
  it("rejects out-of-range entry concurrency/timeoutMs", () => {
    const conc = parseErrorOf(
      JSON.stringify({ customDetectors: [{ ...httpEntry, concurrency: 0 }] }),
    );
    expect((conc as ConfigFileError).key).toBe("customDetectors[0].concurrency");
    const timeout = parseErrorOf(
      JSON.stringify({ customDetectors: [{ ...httpEntry, timeoutMs: -1 }] }),
    );
    expect((timeout as ConfigFileError).key).toBe("customDetectors[0].timeoutMs");
  });
});

describe("parseConfigFile — pi deployment pins", () => {
  it("accepts the pinned identity pair", () => {
    expect(
      parseConfigFile(
        JSON.stringify({
          pi: {
            modelRevision: "d261518e5a539ad0bdc748dd6088fa634c996b294b2988be64d04bbdef663db0",
            routeFingerprint:
              "relay:2b8d43224677ecbf9404a392c13044b2d68e495c6920cbf73ccc1d942eeec8b7",
          },
        }),
        CONFIG_NAME,
      ).pi,
    ).toEqual({
      modelRevision: "d261518e5a539ad0bdc748dd6088fa634c996b294b2988be64d04bbdef663db0",
      routeFingerprint: "relay:2b8d43224677ecbf9404a392c13044b2d68e495c6920cbf73ccc1d942eeec8b7",
    });
  });
  it("accepts pinFromEndpoint alone, only as the literal true", () => {
    expect(
      parseConfigFile(JSON.stringify({ pi: { pinFromEndpoint: true } }), CONFIG_NAME).pi,
    ).toEqual({ pinFromEndpoint: true });
    [false, "true", 1, null].forEach((bad) => {
      expect(
        (parseErrorOf(JSON.stringify({ pi: { pinFromEndpoint: bad } })) as ConfigFileError).key,
      ).toBe("pi.pinFromEndpoint");
    });
  });
});

describe("parseConfigFile — pi deployment pins (part 2)", () => {
  it("refuses pinFromEndpoint mixed with manual pins, naming both keys", () => {
    ["modelRevision", "routeFingerprint"].forEach((manual) => {
      const error = parseErrorOf(
        JSON.stringify({ pi: { pinFromEndpoint: true, [manual]: "rev-1" } }),
      ) as ConfigFileError;
      expect(error.key).toBe("pi.pinFromEndpoint");
      expect(error.message).toContain(manual);
    });
  });
});

describe("parseConfigFile — pi deployment pins (part 3)", () => {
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
    const partial = parseConfigFile(JSON.stringify({ pi: { providerId: "prov-1" } }), CONFIG_NAME);
    expect(partial.piProvider).toEqual({ providerId: "prov-1" });
    expect(parseConfigFile("{}", CONFIG_NAME).piProvider).toBeUndefined();
  });
});

describe("parseConfigFile — pi deployment pins (part 4)", () => {
  it("rejects an apiKeyEnv that is not an upper-case name or is an operator variable", () => {
    [
      "path",
      "1KEY",
      "A-B",
      "",
      "PATH",
      "HOME",
      "NODE_OPTIONS",
      "CODE_SCANNER_RETRY_ATTEMPTS",
      "HTTPS_PROXY",
      42,
    ].forEach((bad) => {
      expect(
        (parseErrorOf(JSON.stringify({ pi: { apiKeyEnv: bad } })) as ConfigFileError).key,
      ).toBe("pi.apiKeyEnv");
    });
  });
});

describe("Pi model address", () => {
  it("accepts a trusted loopback model URL and rejects unsafe or placeholder addresses", () => {
    const baseUrl = "http://127.0.0.1:8080/v1";
    expect(parseConfigFile(JSON.stringify({ pi: { baseUrl } }), CONFIG_NAME).piProvider).toEqual({
      baseUrl,
    });
    [
      "https://llm.example.com/v1",
      "http://localhost/v1",
      "https://user@host/v1",
      "https://host/v1?key=x",
      "https://host/v1#fragment",
      "file:///tmp",
      "",
    ].forEach((address) => {
      expect(parseErrorOf(JSON.stringify({ pi: { baseUrl: address } }))).toMatchObject({
        key: "pi.baseUrl",
      });
    });
  });
});

describe("parseConfigFile — pi deployment pins (part 5)", () => {
  it("rejects unsafe provider and model ids", () => {
    [
      ["providerId", "a b"],
      ["providerId", ""],
      ["providerId", '"x'],
      ["modelId", "m\nx"],
      ["modelId", "-lead"],
      // Longer ids would overflow the 128-char detector version.
      ["modelId", "m".repeat(101)],
    ].forEach(([key, bad]) => {
      expect(
        (parseErrorOf(JSON.stringify({ pi: { [key ?? ""]: bad } })) as ConfigFileError).key,
      ).toBe(`pi.${key ?? ""}`);
    });
  });
  it("requires both identity fields together", () => {
    expect(
      (parseErrorOf(JSON.stringify({ pi: { modelRevision: "rev-1" } })) as ConfigFileError).key,
    ).toBe("pi.routeFingerprint");
    expect(
      (parseErrorOf(JSON.stringify({ pi: { routeFingerprint: "route-1" } })) as ConfigFileError)
        .key,
    ).toBe("pi.modelRevision");
  });
});

describe("parseConfigFile — pi deployment pins (part 6)", () => {
  it("rejects unsafe pin values and unknown keys naming the key", () => {
    const planted = ["pass", "word=INJECTION"].join("");
    expect(
      (parseErrorOf(JSON.stringify({ pi: { modelRevision: planted } })) as ConfigFileError).key,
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
    expect((parseErrorOf(JSON.stringify({ pi: 4 })) as ConfigFileError).key).toBe("pi");
  });
});
