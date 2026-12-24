import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import type * as streamsModule from "../../ui/scan-input/streams.js";

// The built viewer is not a test input: without this the real-scan tests fail
// in a clean worktree where @codescan/viewer has not been built yet.
export const viewerTemplateMock = (): Record<string, unknown> => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
});

// These manager tests share a synthetic, already-resolved provider.
export const streamsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<typeof streamsModule>();
  return {
    ...mod,
    resolveUiInput: async (
      ...args: Parameters<typeof mod.resolveUiInput>
    ): Promise<Awaited<ReturnType<typeof mod.resolveUiInput>>> => {
      const input = await mod.resolveUiInput(...args);
      return {
        ...input,
        config: { ...input.config, piProvider: TEST_PI_PROVIDER },
      };
    },
  };
};
