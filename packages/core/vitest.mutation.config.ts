import { mutationConfig } from "../../vitest.base.config.ts";

// Tests of other files that touch the mutated modules are left out.
export default mutationConfig([
  "src/application/**/{fusion,masking}*.test.ts",
  "src/application/**/{fusion,masking}*/**/*.test.ts",
]);
