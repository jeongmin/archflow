// readme-pictures: writes the pictures of README.md and README.ko.md (docs/assets/readme/) from
// their sources: three pictures, each in English and Korean, each light and dark.
// Run: npm run docs:pictures               (overwrites the committed pictures)
//      npm run docs:pictures -- --check    (writes to a temporary directory and compares)
// --check is meaningful on macOS only: the text in a PNG depends on the fonts of the machine
// (macOS uses a system font), so it is not part of CI or of npm run verify.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pictureDir = "docs/assets/readme";

// The first drafts have crossing lines on purpose, so they live next to their pictures and not in
// examples/, which the layout benchmark scans.
const pictures = [
  { name: "shop", en: "examples/shop.en.arch.yaml", ko: "examples/shop.arch.yaml" },
  {
    name: "shop-first-draft",
    en: `${pictureDir}/shop-first-draft.en.arch.yaml`,
    ko: `${pictureDir}/shop-first-draft.arch.yaml`,
  },
  { name: "shop-view-payment", en: "examples/shop.en.arch.yaml", ko: "examples/shop.arch.yaml", view: "payment" },
];

const jobs = pictures.flatMap(({ name, en, ko, view }) =>
  [{ suffix: ".en", source: en }, { suffix: "", source: ko }].flatMap(({ suffix, source }) =>
    ["light", "dark"].map((theme) => ({
      source,
      file: `${name}${theme === "dark" ? "-dark" : ""}${suffix}.png`,
      flags: [...(view ? ["--view", view] : []), ...(theme === "dark" ? ["--theme", "dark"] : [])],
    })),
  ),
);

const args = process.argv.slice(2);
if (args.some((a) => a !== "--check")) {
  console.error("usage: node tooling/readme-pictures.mjs [--check]");
  process.exit(2);
}
const checking = args.includes("--check");
const outDir = checking ? mkdtempSync(join(tmpdir(), "archflow-pictures-")) : join(root, pictureDir);

let different = 0;
for (const { source, file, flags } of jobs) {
  const out = join(outDir, file);
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "packages/cli/src/cli.ts", "export", source, "--png", out, "--no-motion", ...flags],
    { cwd: root, encoding: "utf8" },
  );
  if (r.status !== 0) {
    console.error(`export of ${file} from ${source} failed\n${r.error?.message ?? r.stdout + r.stderr}`);
    process.exit(1);
  }
  if (!checking) {
    console.log(`wrote ${pictureDir}/${file}`);
    continue;
  }
  const committed = join(root, pictureDir, file);
  const same = existsSync(committed) && readFileSync(committed).equals(readFileSync(out));
  if (!same) different++;
  console.log(`${same ? "same     " : "DIFFERENT"}  ${pictureDir}/${file}`);
}

if (checking) {
  if (different) {
    console.error(`\n${different} of ${jobs.length} pictures differ; the new ones are in ${outDir}`);
    process.exit(1);
  }
  rmSync(outDir, { recursive: true, force: true });
  console.log(`\nall ${jobs.length} pictures are up to date`);
}
