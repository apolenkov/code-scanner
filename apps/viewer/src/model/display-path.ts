// Git discovery stores undecodable names under a reserved key. Decode
// one UTF-8 character at a time so a bad byte cannot hide a valid folder.
const decodeCharacter = (encoded: string): string => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded.replaceAll("%", "\\x");
  }
};

const pathBytes = (path: string): string | undefined => {
  const hex = /^\.git\/\[bytes:([a-fA-F\d]+)\]$/u.exec(path)?.[1];
  return hex === undefined || hex.length % 2 !== 0
    ? undefined
    : hex.toUpperCase().replaceAll(/../gu, "%$&");
};

export const displayPath = (path: string): string => {
  const bytes = pathBytes(path);
  if (bytes === undefined) return path;
  return bytes.replaceAll(
    /%F.(?:%[89AB].){3}|%E.(?:%[89AB].){2}|%[CD].%[89AB].|%../gu,
    decodeCharacter,
  );
};

export const directoryOptionLabel = (key: string): string => {
  const label = displayPath(key);
  return label === key ? key : `${label} (invalid UTF-8)`;
};

// A valid byte prefix uses the ordinary Git path. An invalid prefix keeps
// the same reserved byte identity as git discovery, not its display label.
const keyForBytes = (encoded: string): string => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return `.git/[bytes:${encoded.replaceAll("%", "").toLowerCase()}]`;
  }
};

const prefixesOf = (parts: readonly string[], separator: string): readonly string[] =>
  parts.map((_, index) => parts.slice(0, index + 1).join(separator));

/** Canonical prefix keys, including the original full file key. */
export const pathPrefixes = (path: string): readonly string[] => {
  const bytes = pathBytes(path);
  if (bytes === undefined) return prefixesOf(path.split("/").filter(Boolean), "/");
  const prefixes = prefixesOf(bytes.split("%2F"), "%2F");
  return [...prefixes.slice(0, -1).map(keyForBytes), path];
};
