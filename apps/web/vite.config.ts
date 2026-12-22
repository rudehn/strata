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
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/, priority: 1 },
            { name: "vendor", test: /node_modules[\\/].*\.m?js$/ },
          ],
        },
      },
    },
  },
  server: { proxy: { "/api": "http://localhost:8080" } },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/testSetup.ts"],
    unstubGlobals: true,
    restoreMocks: true,
    // Node's own localStorage, which warns without a file to keep it in, would hide the one jsdom provides.
    execArgv: ["--no-experimental-webstorage"],
  },
});
