import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Unit tests for pure logic (no DOM). The `@/…` alias mirrors tsconfig so tests
// import modules exactly like app code does.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // GoodDollar's kits import lz-string in a way only a bundler accepts.
    server: { deps: { inline: [/@goodsdks/] } },
    include: ["src/**/*.test.ts"],
  },
});
