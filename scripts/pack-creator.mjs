import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [archiveDirectory, outputDirectory, ...extra] = process.argv.slice(2);
if (!archiveDirectory || !outputDirectory || extra.length > 0) {
  throw new Error("Usage: pnpm creator:pack <starter-archive-directory> <output-directory>");
}

const root = fileURLToPath(new URL("../", import.meta.url));
const source = join(root, "packages/create");
const destination = resolve(outputDirectory);
const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const plugin = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
manifest.version = plugin.version;
delete manifest.private;

const work = mkdtempSync(join(tmpdir(), "better-auth-creator-"));
try {
  mkdirSync(join(work, "bin"));
  mkdirSync(join(work, "templates"));
  copyFileSync(join(source, "bin/create.mjs"), join(work, "bin/create.mjs"));
  copyFileSync(join(source, "README.md"), join(work, "README.md"));
  if (existsSync(join(root, "LICENSE"))) copyFileSync(join(root, "LICENSE"), join(work, "LICENSE"));
  for (const template of manifest.starterTemplates) {
    const name = `${template}-starter.tar.gz`;
    copyFileSync(resolve(archiveDirectory, name), join(work, "templates", name));
  }
  writeFileSync(join(work, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  mkdirSync(destination, { recursive: true });
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", destination], {
    cwd: work,
    stdio: "inherit",
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}
