import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only the TypeScript suites under src/: planning notes or prototypes
    // dropped elsewhere in the checkout must not be picked up as tests.
    include: ["src/**/*.test.ts"],
  },
});
