// Writes one file with the notices of the libraries in what is built: their names, versions, licenses and texts. Vite's
// own `build.license` is not used: it looks at the page's bundle alone, not the worker's, which holds the layout engine,
// and not at what only a style sheet asks for, as the fonts are.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Plugin, Rolldown } from "vite";

const LICENSE_FILE = /^(licen[cs]e|copying|notice|ofl)/i;

/** The folder of the library that a module is part of, the innermost where one is inside another. */
const libraryOf = (module: string) => /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(module)?.[0];

/** The folder of a library by its name, as it is looked for from a file that asks for it. */
function findLibrary(name: string, from: string): string | undefined {
  for (let folder = dirname(from); folder !== dirname(folder); folder = dirname(folder)) {
    const library = join(folder, "node_modules", name);
    if (existsSync(join(library, "package.json"))) return library;
  }
}

function notice(library: string): { title: string; text: string } {
  const { name, version, license = "no license named", repository } = JSON.parse(
    readFileSync(join(library, "package.json"), "utf8"),
  ) as { name: string; version: string; license?: string; repository?: string | { url: string } };
  const title = `${name} - ${version} (${license})`;
  // Where the source is to be had, which some licenses ask to be said.
  const source = typeof repository === "string" ? repository : repository?.url;
  const texts = readdirSync(library, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => readFileSync(join(library, entry.name), "utf8").trim())
    .sort();
  return { title, text: [`## ${title}`, ...(source ? [`Source: ${source}`] : []), ...texts].join("\n\n") };
}

/**
 * @param file The name of the file in what is built.
 * @param expected A library that must be in it, so that the build fails if the worker's are no longer looked at.
 * @returns the plugin of the page's build, and what makes that of each worker's.
 */
export function notices({ file, expected }: { file: string; expected: string }): { page: Plugin; worker: () => Plugin } {
  // A worker is built in the middle of the page's build, so all are here by the time that writes the file.
  const libraries = new Set<string>();
  const add = (library: string | undefined) => library && libraries.add(library);
  const addBundled = (bundle: Rolldown.OutputBundle) => {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === "chunk") chunk.moduleIds.forEach((id) => add(libraryOf(id)));
    }
  };
  return {
    worker: () => ({ name: "notices-of-a-worker", generateBundle: (_, bundle) => addBundled(bundle) }),
    page: {
      name: "notices",
      apply: "build",
      // Before the styles are put together, after which what they imported can no longer be told, so this is to stand
      // ahead of whatever does that.
      enforce: "pre",
      transform(code, id) {
        if (!/\.css($|\?)/.test(id)) return;
        for (const [, name] of code.matchAll(/@import\s+["']((?:@[^/"']+\/)?[^./"'@][^/"']*)/g)) {
          add(findLibrary(name!, id));
        }
      },
      generateBundle(_, bundle) {
        addBundled(bundle);
        const all = [...libraries].map(notice).sort((a, b) => a.title.localeCompare(b.title, "en"));
        if (!all.some(({ title }) => title.startsWith(`${expected} - `))) {
          this.error(`${expected} is missing from ${file}`);
        }
        const head = "# Licenses\n\nThe files of this app that a browser is sent hold these libraries:";
        // A line between them, as some texts have headings of their own.
        const source = [head, ...new Set(all.map(({ text }) => text))].join("\n\n----\n\n");
        this.emitFile({ type: "asset", fileName: file, source: `${source}\n` });
      },
    },
  };
}
