import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const ROOT = join(import.meta.dirname, "../..");
const FILE = "licenses.txt";

/**
 * Writes the licenses of everything the build contains next to it. Minifying removes the notices that most
 * of these licenses ask to keep with a copy, and a published editor is a copy.
 */
export function licenses(): Plugin {
  return {
    name: "archflow-licenses",
    apply: "build",
    transformIndexHtml: () => [{ tag: "link", attrs: { rel: "license", href: `./${FILE}` }, injectTo: "head" }],
    generateBundle() {
      const dirs = new Set<string>();
      for (const id of this.getModuleIds()) {
        const dir = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id.replaceAll("\\", "/"))?.[1];
        if (dir !== undefined) dirs.add(dir);
      }
      const packages = [...dirs].map(packageLicense).sort((a, b) => a.title.localeCompare(b.title));
      const own = [
        { title: "Archflow", text: readFileSync(join(ROOT, "LICENSE"), "utf8") },
        { title: "Icons", text: readFileSync(join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8") },
        { title: "AWS Architecture Icons", text: readFileSync(join(ROOT, "packages/icons/assets/aws/LICENSE"), "utf8") },
      ];
      const source = [...own, ...packages]
        .map(({ title, text }) => `${"=".repeat(80)}\n${title}\n${"=".repeat(80)}\n\n${text.trim()}\n`)
        .join("\n");
      this.emitFile({ type: "asset", fileName: FILE, source });
    },
  };
}

function packageLicense(dir: string): { title: string; text: string } {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f) && existsSync(join(dir, f)));
  const from = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  // The source address is part of what EPL-2.0 (elkjs) asks for.
  const title = `${pkg.name} ${pkg.version} (${pkg.license})${from ? `\n${from}` : ""}`;
  // A package without the text would be published without its notice: stop the build instead.
  if (file === undefined) throw new Error(`${pkg.name} has no license file: add its text to apps/studio/licenses.ts`);
  return { title, text: readFileSync(join(dir, file), "utf8") };
}
