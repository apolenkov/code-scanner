// NO_PROXY/no_proxy → internal-domain suffixes (spec cli-contract-config
// "Internal domain sources"): the system proxy-bypass list is the
// original intent of "internal hosts". Only domain-shaped values are
// taken — after normalizing `*.`/`.` prefixes — while ports, the bare
// wildcard `*`, IP addresses and localhost are dropped.

/** IPv4 literal — never a domain suffix. */
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Valid domain suffix: ≥2 labels, alnum+hyphen, no edge hyphens. */
const DOMAIN_SUFFIX_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

const HOST_PORT_PATTERN = /^(?<host>[^:]+):\d+$/;

/** Loopback names that never identify an internal domain. */
const LOCAL_NAMES = new Set(["localhost", "localhost.localdomain"]);

/**
 * One no_proxy entry → a domain suffix, or undefined when the entry is
 * not domain-shaped. Order of normalization: lowercase/trim → strip a
 * `*.` or leading `.` prefix → strip a `:port` suffix → reject wildcards,
 * IPs, localhost and single-label names.
 */
const stripWildcard = (value: string): string => {
  if (value.startsWith("*.")) return value.slice(2);
  if (value.startsWith(".")) return value.slice(1);
  return value;
};

const normalizeEntry = (raw: string): string | undefined => {
  const lowered = raw.trim().toLowerCase();
  if (lowered === "" || lowered === "*") {
    return undefined;
  }
  const withoutWildcard = stripWildcard(lowered);
  const hostMatch = HOST_PORT_PATTERN.exec(withoutWildcard);
  const host = (hostMatch?.groups?.host ?? withoutWildcard).replace(/\.$/, "");
  if (
    host === "" ||
    host.includes(":") || // IPv6 literal
    IPV4_PATTERN.test(host) ||
    LOCAL_NAMES.has(host) ||
    !DOMAIN_SUFFIX_PATTERN.test(host)
  ) {
    return undefined;
  }
  return host;
};

/** Parses a `no_proxy`-style comma-separated value into domain suffixes
 * (deduped). Only domain-shaped entries survive normalization. */
export const domainsFromNoProxy = (value: string | undefined): readonly string[] => {
  if (value === undefined) {
    return [];
  }
  const domains = value
    .split(",")
    .map(normalizeEntry)
    .filter((domain): domain is string => domain !== undefined);
  return [...new Set(domains)];
};

/** Domain suffixes from `NO_PROXY` ∪ `no_proxy` of the given env map. */
export const internalDomainsFromEnv = (env: {
  readonly NO_PROXY?: string;
  readonly no_proxy?: string;
}): readonly string[] => [
  ...new Set([...domainsFromNoProxy(env.NO_PROXY), ...domainsFromNoProxy(env.no_proxy)]),
];
