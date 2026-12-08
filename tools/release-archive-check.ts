// What a release archive may contain (spec cli-contract): no private paths,
// no tar header that names the account or group of the build machine, and no
// build time or home folder in the entry names, dates or gzip header.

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

/** A home folder in the build path that pnpm encodes into a directory name:
 * a whole segment `Users`, `home` or `root` at any depth. A folder that only
 * contains such a word does not count. */
const HOME_BUILD_DIR = /@file\+(?:.*\+)?(?:Users|home|root)\+/;

/** Only directories below `.pnpm/` carry a build path: a file name, or the
 * same text elsewhere, is not one. */
const hasHomeBuildDir = (entry: string): boolean => {
  const folders = entry.split("/").slice(0, -1);
  const store = folders.indexOf(".pnpm");
  return (
    store !== -1 &&
    folders.slice(store + 1).some((folder) => HOME_BUILD_DIR.test(folder))
  );
};

/** Archive entries that embed a build path below a home directory. */
export const homePathEntries = (entries: readonly string[]): string[] =>
  entries.filter((entry) => hasHomeBuildDir(entry));

const BLOCK = 512;
/** [start, end) of the ustar header fields that are read here. */
const UID_AT = 108;
const GID_AT = 116;
const SIZE_AT = 124;
const SIZE_END = 136;
const MTIME_AT = 136;
const MTIME_END = 148;
const TYPE_AT = 156;
const TYPE_END = 157;
const UNAME_AT = 265;
const GNAME_AT = 297;
const GNAME_END = 329;
const FIELD = {
  uid: [UID_AT, GID_AT],
  gid: [GID_AT, SIZE_AT],
  size: [SIZE_AT, SIZE_END],
  mtime: [MTIME_AT, MTIME_END],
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
const PAX_TIME_KEYS: ReadonlySet<string> = new Set(["atime", "ctime"]);
/** Extended-header entries: pax x/g and GNU long name/link. */
const METADATA_TYPES: ReadonlySet<string> = new Set(["x", "g", "L", "K"]);
const GZIP_HEADER = 10;
const GZIP_FLAGS_AT = 3;
const GZIP_MTIME_AT = 4;
const GZIP_FNAME = 0x08;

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
  [...body.matchAll(PAX_RECORD)].flatMap(([, key = "", value = ""]) => {
    if (key.includes(".xattr.") || PAX_TIME_KEYS.has(key))
      return [`pax record ${key}`];
    return PAX_OWNER_KEYS.has(key) && value !== "0" && value !== ""
      ? [`pax record ${key}`]
      : [];
  });

/** The dates one header block claims: a real entry's own field, or the pax
 * mtime record that overrides the field of the entry after it. */
const claimedDates = (
  type: string,
  mtime: number,
  body: string,
): readonly (readonly [string, number])[] =>
  METADATA_TYPES.has(type)
    ? [...body.matchAll(PAX_RECORD)].flatMap(([, key, value = ""]) =>
        key === "mtime" ? [["pax record mtime", Number(value)] as const] : [],
      )
    : [["mtime", mtime] as const];

const dateProblems = (
  claimed: readonly (readonly [string, number])[],
  first: number | undefined,
): string[] =>
  claimed
    .filter(([, date]) => date !== first)
    .map(([what]) => `${what} differs from the first date`);

const gzipProblems = (archive: Buffer): string[] => {
  if (archive.length < GZIP_HEADER) return [];
  return [
    ...(archive.readUInt32LE(GZIP_MTIME_AT) === 0
      ? []
      : ["gzip header holds a time"]),
    ...((archive.readUInt8(GZIP_FLAGS_AT) & GZIP_FNAME) === 0
      ? []
      : ["gzip header has a file name"]),
  ];
};

const paxBody = (
  type: string,
  tar: Buffer,
  offset: number,
  size: number,
): string =>
  type === "x" || type === "g"
    ? tar.toString("utf8", offset + BLOCK, offset + BLOCK + size)
    : "";

/** Problems of a gzipped tar; an empty list means the headers are neutral. */
export const checkTarHeaders = (archive: Buffer): string[] => {
  const tar = gunzipSync(archive);
  const problems: string[] = gzipProblems(archive);
  let firstDate: number | undefined;
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(field(header, FIELD.size));
    if (Number.isNaN(size)) return [...problems, "unreadable entry size"];
    const type = field(header, FIELD.typeflag);
    const body = paxBody(type, tar, offset, size);
    const mtime = octal(field(header, FIELD.mtime));
    const claimed = claimedDates(type, mtime, body);
    firstDate ??= claimed[0]?.[1];
    problems.push(
      ...[
        ...ownerProblems(header),
        ...paxProblems(body),
        ...dateProblems(claimed, firstDate),
      ].map((problem) => `entry at byte ${String(offset)}: ${problem}`),
    );
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return problems;
};
