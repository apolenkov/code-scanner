// Demo health endpoint handler — no secrets, no personal data.

export interface HealthStatus {
  readonly status: "ok";
  readonly uptimeSeconds: number;
}

export const healthHandler = (): HealthStatus => ({
  status: "ok",
  uptimeSeconds: Math.floor(process.uptime()),
});
