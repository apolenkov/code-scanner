// Test-contour ignore set — the single list of "this file is test
// scaffolding, not production coupling" globs. Shared by every policy
// module that exempts the contour (boundaries, immutability) so the two
// exemptions cannot drift into different file sets.

// Test contour is exempt from the zone machinery: test files wire fixtures
// and adapters together and are not production coupling. Specifier-level
// bans configured on top stay in force for tests — a domain test still has
// no business spawning a process.
export const TEST_CONTOUR_IGNORES = [
  "**/*.test.{ts,tsx}",
  "**/*.spec.{ts,tsx}",
  "**/__tests__/**",
  "**/test-utils/**",
  "**/__fixtures__/**",
  "**/fixture/**",
  "**/fixtures/**",
  "**/*-harness.{ts,tsx}",
  "**/*.fixture.{ts,tsx}",
  "**/*.fixtures.{ts,tsx}",
  "**/*-fixture.{ts,tsx}",
  "**/*-test-fixture.{ts,tsx}",
] as const;
