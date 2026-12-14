// Vitest setup that blocks non-loopback network calls during tests.
// Setup file for every vitest project (openspec external-check-adapters D6):
// a test that calls the global fetch against a non-loopback host fails
// instead of reaching the network. Tests that need an answer inject
// `fetchImpl` or serve from a loopback server.

const LOOPBACK = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

const originalFetch = globalThis.fetch.bind(globalThis);

const requestUrl = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
};

const hostOf = (input: Parameters<typeof fetch>[0]): string => {
  return URL.parse(requestUrl(input))?.hostname ?? "";
};

// Opt-in live canaries (`pnpm test:live`) talk to the real service.
if (process.env.LIVE !== "1") {
  const guardedFetch: typeof fetch = (input, init) => {
    const host = hostOf(input);
    if (!LOOPBACK.has(host)) {
      return Promise.reject(
        new Error(
          `test blocked a network call to non-loopback host "${host}": inject fetchImpl instead`,
        ),
      );
    }
    return originalFetch(input, init);
  };
  globalThis.fetch = guardedFetch;
}
