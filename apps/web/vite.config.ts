import { themeScript } from "@rudehn/ui/theme-script";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import { notices } from "./notices.ts";

// The libraries in what is shipped, those of the worker too, whose licenses ask for their notices to go with them.
const licenses = notices({ file: "licenses.txt", expected: "elkjs" });

// The chat's own code and what only it uses: nothing of it is to be downloaded before the chat is opened.
const CHAT_ONLY = /[\\/]src[\\/]chat[\\/]|node_modules[\\/](ai|@ai-sdk|react-markdown|remark-[a-z-]+|micromark[a-z-]*|mdast-[a-z-]+)[\\/]/;

// What is fetched only once it is asked for. ELK, the layout engine, is large, and only its worker is to hold it.
const LATER = [
  { what: "The chat's code", test: CHAT_ONLY },
  { what: "ELK", test: /node_modules[\\/]elkjs[\\/]/ },
];

/** Fails the build if any of that would be downloaded with the page. */
function fetchedLater(): Plugin {
  return {
    name: "fetched-later",
    apply: "build",
    generateBundle(_, bundle) {
      const chunks = new Map(Object.values(bundle).flatMap((each) => (each.type === "chunk" ? [[each.fileName, each]] : [])));
      // What the page itself fetches: the entry, and all that is imported from it without being asked for.
      const fetched = [...chunks.values()].filter(({ isEntry }) => isEntry);
      for (const chunk of fetched) {
        for (const name of chunk.imports) {
          const next = chunks.get(name);
          if (next && !fetched.includes(next)) fetched.push(next);
        }
      }
      for (const { what, test } of LATER) {
        const found = fetched.flatMap(({ moduleIds }) => moduleIds.filter((id) => test.test(id)));
        if (found.length > 0) this.error(`${what} would be downloaded with the page:\n${found.join("\n")}`);
      }
    },
  };
}

export default defineConfig({
  plugins: [
    // In the page itself, so that the first paint has the theme picked. The server allows it by its hash.
    {
      name: "theme-script",
      transformIndexHtml: () => [{ tag: "script", children: themeScript, injectTo: "head-prepend" }],
    },
    react(),
    // Ahead of Tailwind, which puts what a style sheet imports into it.
    licenses.page,
    tailwindcss(),
    fetchedLater(),
  ],
  // As the worker is started: a module.
  worker: { format: "es", plugins: () => [licenses.worker()] },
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
            // Only what the page starts with: what is fetched later, as the chat is, brings its own.
            // With the library that noEval.ts sets up goes that setting up: what makes a schema imports this chunk, so
            // runs after it, where an import written first in main.tsx does not say the order of chunks.
            { name: "vendor", test: /node_modules[\\/].*\.m?js$|[\\/]lib[\\/]noEval\.ts$/, tags: ["$initial"] },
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
