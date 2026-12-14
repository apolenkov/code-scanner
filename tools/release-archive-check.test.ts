// Tests for release archive content and tar header checks.
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { checkTarHeaders, forbiddenEntries } from "./release-archive-check.js";
import { tarArchive, tarHeader } from "./release-tar.fixture.js";

const COMMIT_TIME = 1_700_000_000;

const paxRecord = (key: string, value: string): Buffer => {
  const payload = ` ${key}=${value}\n`;
  const fit = (length: number): Buffer => {
    const text = `${String(length)}${payload}`;
    const actual = Buffer.byteLength(text);
    return actual === length ? Buffer.from(text) : fit(actual);
  };
  return fit(Buffer.byteLength(payload) + 1);
};

const archiveWithBody = (header: Buffer, body: Buffer): Buffer =>
  tarArchive([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);

/** A gzip stream whose header claims a build time and an archive file name. */
const stampedGzip = (tar: Buffer): Buffer => {
  const neutral = gzipSync(tar);
  const header = Buffer.from(neutral.subarray(0, 10));
  header.writeUInt32LE(COMMIT_TIME, 4);
  header.writeUInt8(header.readUInt8(3) | 0x08, 3);
  return Buffer.concat([header, Buffer.from("archive.tar\0"), neutral.subarray(10)]);
};

describe("forbiddenEntries", () => {
  const forbidden = [
    "code-scanner-1.2.3/.env",
    "code-scanner-1.2.3/.env.local",
    "code-scanner-1.2.3/.git/config",
    "code-scanner-1.2.3/.worktrees/x/a.js",
    "code-scanner-1.2.3/code-scanner-report-2026/summary.json",
    "code-scanner-1.2.3/history.db",
    "code-scanner-1.2.3/x/pi-profile/auth.json",
    "code-scanner-1.2.3/x/pi-profile/models-store.json",
    "code-scanner-1.2.3/sessions/a.jsonl",
  ];
  const allowed = [
    "code-scanner-1.2.3/bin/code-scanner",
    "code-scanner-1.2.3/dist/apps/cli/src/report-paths.js",
    "code-scanner-1.2.3/dist/apps/cli/src/run-report-pi.js",
    "code-scanner-1.2.3/x/pi-profile/models.json",
    "code-scanner-1.2.3/.gitignore",
    // pnpm names virtual-store dirs after the build path
    "code-scanner-1.2.3/node_modules/.pnpm/@codescan+core@file++++a+.worktrees+release+packages+core_x/node_modules/@codescan/core/dist/index.js",
  ];
  it("flags secrets, VCS data, databases, reports and sessions", () => {
    expect(forbiddenEntries(forbidden)).toEqual(forbidden);
  });
  it("lets ordinary files and pnpm build-path directory names through", () => {
    expect(forbiddenEntries(allowed)).toEqual([]);
  });
});

describe("checkTarHeaders", () => {
  it("accepts neutral owner and group fields", () => {
    expect(checkTarHeaders(tarArchive([tarHeader()]))).toEqual([]);
  });

  it.each([
    [{ uid: 1000 }, /uid is not 0/],
    [{ gid: 1000 }, /gid is not 0/],
    [{ uname: "builder" }, /uname is builder/],
    [{ gname: "staff" }, /gname is staff/],
  ] as const)("rejects %o in a header", (overrides, expected) => {
    expect(checkTarHeaders(tarArchive([tarHeader(overrides)])).join("\n")).toMatch(expected);
  });

  it("rejects a pax extended header with an xattr record", () => {
    const body = paxRecord("SCHILY.xattr.user.test", "1");
    const archive = archiveWithBody(tarHeader({ typeflag: "x", size: body.length }), body);
    expect(checkTarHeaders(archive).join("\n")).toMatch(/xattr/);
  });

  it("rejects pax records that change the owner", () => {
    const body = paxRecord("uid", "1000");
    const archive = archiveWithBody(tarHeader({ typeflag: "x", size: body.length }), body);
    expect(checkTarHeaders(archive).join("\n")).toMatch(/pax record uid/);
  });
});

describe("checkTarHeaders dates", () => {
  it("rejects an entry whose mtime differs from the first entry", () => {
    const archive = tarArchive([
      tarHeader({ mtime: COMMIT_TIME }),
      tarHeader({ mtime: COMMIT_TIME + 1 }),
    ]);
    expect(checkTarHeaders(archive).join("\n")).toMatch(/mtime/);
  });

  it.each(["atime", "ctime"] as const)("rejects a pax %s record", (key) => {
    const body = paxRecord(key, String(COMMIT_TIME));
    const archive = archiveWithBody(
      tarHeader({ typeflag: "x", size: body.length, mtime: COMMIT_TIME }),
      body,
    );
    expect(checkTarHeaders(archive).join("\n")).toMatch(new RegExp(`pax record ${key}`));
  });

  it("rejects a pax mtime that differs from the first entry", () => {
    const body = paxRecord("mtime", String(COMMIT_TIME + 1));
    const archive = tarArchive([
      tarHeader({ mtime: COMMIT_TIME }),
      tarHeader({ typeflag: "x", size: body.length, mtime: COMMIT_TIME }),
      body,
      Buffer.alloc((512 - (body.length % 512)) % 512),
    ]);
    expect(checkTarHeaders(archive).join("\n")).toMatch(/pax record mtime/);
  });
});

describe("checkTarHeaders pax and gzip", () => {
  it("rejects a first entry whose pax date differs from the later entries", () => {
    const body = paxRecord("mtime", String(COMMIT_TIME + 1));
    const archive = tarArchive([
      tarHeader({
        typeflag: "x",
        size: body.length,
        mtime: COMMIT_TIME + 1,
      }),
      body,
      Buffer.alloc((512 - (body.length % 512)) % 512),
      tarHeader({ mtime: COMMIT_TIME }),
      tarHeader({ mtime: COMMIT_TIME }),
    ]);
    expect(checkTarHeaders(archive).join("\n")).toMatch(/mtime differs/);
  });

  it("rejects a gzip header with a build time or a file name", () => {
    const problems = checkTarHeaders(
      stampedGzip(Buffer.concat([tarHeader({ mtime: COMMIT_TIME }), Buffer.alloc(1024)])),
    ).join("\n");
    expect(problems).toMatch(/gzip header holds a time/);
    expect(problems).toMatch(/gzip header has a file name/);
  });
});
