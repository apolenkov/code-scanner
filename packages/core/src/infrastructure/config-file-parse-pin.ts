// Deployment-pin identifier syntax, shared by the `pi` and `piGate`
// sections of code-scanner.config.json. Pin tokens are identifiers only;
// the syntax does not attest the release.

export const SAFE_PIN = /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,127}$/;
