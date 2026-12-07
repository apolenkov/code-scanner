// Synthetic pi provider settings for tests: nothing here names a real service.

import type { PiProviderConfig } from "@codescan/core";

export const TEST_PI_PROVIDER: PiProviderConfig = {
  providerId: "test-provider",
  apiKeyEnv: "TEST_PI_API_KEY",
  modelId: "test/model-1",
};
