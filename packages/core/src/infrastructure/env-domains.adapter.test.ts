import { describe, expect, it } from "vitest";

import {
  domainsFromNoProxy,
  internalDomainsFromEnv,
} from "./env-domains.adapter.js";

describe("domainsFromNoProxy", () => {
  it("keeps domain suffixes, drops IP:port and localhost (spec scenario)", () => {
    expect(
      domainsFromNoProxy("localhost,.corp.northwind.example,192.0.2.17:8080"),
    ).toEqual(["corp.northwind.example"]);
  });

  it("normalizes '*.', '.' prefixes and drops the port", () => {
    expect(
      domainsFromNoProxy(
        "*.contoso.example,.fabrikam.example,internal.northwind.example:443",
      ),
    ).toEqual([
      "contoso.example",
      "fabrikam.example",
      "internal.northwind.example",
    ]);
  });

  it("drops bare wildcard, IPs, localhost and single-label hostnames", () => {
    expect(
      domainsFromNoProxy(
        "*,localhost,127.0.0.1,192.0.2.17,[::1],intranet,no-dot",
      ),
    ).toEqual([]);
  });

  it("lowercases, trims and dedupes entries", () => {
    expect(
      domainsFromNoProxy(" CORP.Example.com , corp.example.com,.example.com "),
    ).toEqual(["corp.example.com", "example.com"]);
  });

  it("tolerates empty and undefined input", () => {
    expect(domainsFromNoProxy(undefined)).toEqual([]);
    expect(domainsFromNoProxy("")).toEqual([]);
    expect(domainsFromNoProxy(" , , ")).toEqual([]);
  });

  it("drops entries with non-domain characters", () => {
    expect(
      domainsFromNoProxy("foo_bar.com,ok-domain.ru,with space.com"),
    ).toEqual(["ok-domain.ru"]);
  });
});

describe("internalDomainsFromEnv", () => {
  it("merges NO_PROXY and no_proxy", () => {
    expect(
      internalDomainsFromEnv({
        NO_PROXY: ".a.example.com",
        no_proxy: "b.example.com",
      }),
    ).toEqual(["a.example.com", "b.example.com"]);
  });

  it("returns [] when neither variable is set", () => {
    expect(internalDomainsFromEnv({})).toEqual([]);
  });
});
