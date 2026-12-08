// What a release archive may contain (spec cli-contract): no private paths,
// and no tar header that names the account or group of the build machine.

import { gunzipSync } from "node:zlib";

/** tar options for creating the archive; bsdtar and GNU tar both take them. */
export const RELEASE_TAR_FLAGS = [
  "--owner=0",
  "--group=0",
  "--numeric-owner",
  "--no-xattrs",
] as const;

/** Paths that must never ship: secrets, VCS data, local state, reports. */
const FORBIDDEN: readonly RegExp[] = [
  /(^|\/)\.env(\.|\/|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.worktrees(\/|$)/,
  /code-scanner-report-/,
  /\.db(-wal|-shm)?$/,
  /pi-profile\/(auth|models-store)\.json$/,
  /(^|\/)sessions(\/|$)/,
];

/** Archive entries that match a forbidden path. */
export const forbiddenEntries = (entries: readonly string[]): string[] =>
  entries.filter((entry) => FORBIDDEN.some((re) => re.test(entry)));

const BLOCK = 512;
/** [start, end) of the ustar header fields that are read here. */
const UID_AT = 108;
const GID_AT = 116;
const SIZE_AT = 124;
const SIZE_END = 136;
const TYPE_AT = 156;
const TYPE_END = 157;
const UNAME_AT = 265;
const GNAME_AT = 297;
const GNAME_END = 329;
const FIELD = {
  uid: [UID_AT, GID_AT],
  gid: [GID_AT, SIZE_AT],
  size: [SIZE_AT, SIZE_END],
  typeflag: [TYPE_AT, TYPE_END],
  uname: [UNAME_AT, GNAME_AT],
  gname: [GNAME_AT, GNAME_END],
} as const;
const OCTAL = 8;
/** A pax record is "<length> <key>=<value>\n". */
const PAX_RECORD = /^\d+ ([^=\n]+)=(.*)$/gm;
const PAX_OWNER_KEYS: ReadonlySet<string> = new Set([
  "uid",
  "gid",
  "uname",
  "gname",
]);

const field = (header: Buffer, [start, end]: readonly [number, number]) => {
  const raw = header.toString("utf8", start, end);
  const nul = raw.indexOf("\0");
  return (nul === -1 ? raw : raw.slice(0, nul)).trim();
};

/** NaN for anything but octal text: base-256 only encodes large values. */
const octal = (value: string): number =>
  /^[0-7]*$/.test(value) ? Number.parseInt(value || "0", OCTAL) : Number.NaN;

const ownerProblems = (header: Buffer): string[] => [
  ...(["uid", "gid"] as const)
    .filter((name) => octal(field(header, FIELD[name])) !== 0)
    .map((name) => `${name} is not 0`),
  ...(["uname", "gname"] as const)
    .filter((name) => field(header, FIELD[name]) !== "")
    .map((name) => `${name} is ${field(header, FIELD[name])}`),
];

const paxProblems = (body: string): string[] =>
  [...body.matchAll(PAX_RECORD)].flatMap(([, key = "", value = ""]) =>
    key.includes(".xattr.") ||
    (PAX_OWNER_KEYS.has(key) && value !== "0" && value !== "")
      ? [`pax record ${key}`]
      : [],
  );

/** Problems of a gzipped tar; an empty list means the headers are neutral. */
export const checkTarHeaders = (archive: Buffer): string[] => {
  const tar = gunzipSync(archive);
  const problems: string[] = [];
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(field(header, FIELD.size));
    if (Number.isNaN(size)) return [...problems, "unreadable entry size"];
    const type = field(header, FIELD.typeflag);
    const body =
      type === "x" || type === "g"
        ? tar.toString("utf8", offset + BLOCK, offset + BLOCK + size)
        : "";
    problems.push(
      ...[...ownerProblems(header), ...paxProblems(body)].map(
        (problem) => `entry at byte ${String(offset)}: ${problem}`,
      ),
    );
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return problems;
};
