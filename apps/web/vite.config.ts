import { themeScript } from "@rudehn/ui/theme-script";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    // In the page itself, so that the first paint has the theme picked. The server allows it by its hash.
    {
      name: "theme-script",
      transformIndexHtml: () => [{ tag: "script", children: themeScript, injectTo: "head-prepend" }],
    },
    react(),
    tailwindcss(),
  ],
  // The content security policy allows no data: URLs for fonts or scripts, so nothing is inlined as one.
  build: {
    assetsInlineLimit: 0,
    // The libraries change far less often than the app, so a browser keeps them across updates.
    rolldownOptions: {
      // React's compiler runtime, which React Flow uses, opts itself out of the compiler with a directive that means
      // nothing once bundled.
      onLog(level, log, pass) {
        if (log.code === "MODULE_LEVEL_DIRECTIVE" && log.id?.includes("react-compiler-runtime")) return;
        pass(level, log);
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/, priority: 1 },
            // Needed by the editor alone, and large.
            { name: "canvas", test: /node_modules[\\/](@xyflow|d3-[a-z]+)[\\/]/, priority: 1 },
            { name: "vendor", test: /node_modules[\\/].*\.m?js$/ },
          ],
        },
      },
    },
  },
  server: { proxy: { "/api": "http://localhost:8080" } },
  test: {
    environment: "jsdom",
    // Not a speed limit: a test of 100 property rows takes over 2 seconds on an idle machine, and several times that
    // on a busy one.
    testTimeout: 20_000,
    setupFiles: ["./src/testSetup.ts"],
    unstubGlobals: true,
    restoreMocks: true,
    // Node's own localStorage, which warns without a file to keep it in, would hide the one jsdom provides.
    execArgv: ["--no-experimental-webstorage"],
  },
});
