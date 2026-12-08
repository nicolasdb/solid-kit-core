import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Browser code: localStorage, history and window.location come from jsdom.
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "http://localhost:3000/" } },
    include: ["src/**/*.test.ts"],
  },
});
