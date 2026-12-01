import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // e2e/ runs against a production build with node --test (npm run test:e2e).
    exclude: ["**/node_modules/**", "e2e/**"],
  },
});
