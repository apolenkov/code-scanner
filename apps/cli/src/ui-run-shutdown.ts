import type { LocalJob } from "./ui-job.js";

interface ShutdownDeps {
  readonly jobs: ReadonlyMap<string, LocalJob>;
  readonly now: () => number;
  readonly lifecycle: { closed: boolean };
}

const SHUTDOWN_WAIT_MS = 30_000;
const SHUTDOWN_POLL_MS = 50;
/** The same window expressed in polls: a frozen injected clock must not
 * spin the wait forever, so the loop is bounded by clock and by count. */
const SHUTDOWN_MAX_POLLS = Math.ceil(SHUTDOWN_WAIT_MS / SHUTDOWN_POLL_MS);

export const createShutdown =
  (deps: ShutdownDeps): (() => Promise<void>) =>
  async () => {
    deps.lifecycle.closed = true;
    for (const job of deps.jobs.values()) job.controller.abort();
    // ponytail: polling the job map; subscribe to per-job completion if the
    // 50 ms granularity ever matters.
    const until = deps.now() + SHUTDOWN_WAIT_MS;
    const waitForJobs = async (polls: number): Promise<void> => {
      if (
        deps.jobs.size === 0 ||
        polls >= SHUTDOWN_MAX_POLLS ||
        deps.now() >= until
      ) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, SHUTDOWN_POLL_MS));
      await waitForJobs(polls + 1);
    };
    await waitForJobs(0);
    if (deps.jobs.size > 0) {
      throw new Error(
        `ui shutdown timed out with ${deps.jobs.size} scan(s) still running; ` +
          "their leases may still be held",
      );
    }
  };
