// Git discovery stores undecodable names under a reserved key. Decode
// one UTF-8 character at a time so a bad byte cannot hide a valid folder.
const decodeCharacter = (encoded: string): string => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded.replaceAll("%", "\\x");
  }
};

export const displayPath = (path: string): string => {
  const hex = /^\.git\/\[bytes:([a-fA-F\d]+)\]$/u.exec(path)?.[1];
  if (hex === undefined || hex.length % 2 !== 0) return path;
  const bytes = hex.toUpperCase().replaceAll(/../gu, "%$&");
  return bytes.replaceAll(
    /%F.(?:%[89AB].){3}|%E.(?:%[89AB].){2}|%[CD].%[89AB].|%../gu,
    decodeCharacter,
  );
};
