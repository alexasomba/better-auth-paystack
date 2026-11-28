#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { name, starterTemplates } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const initializer = name.slice("create-".length);

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      template: { type: "string", short: "t", default: "tanstack" },
    },
  });
  const usage = `npm create ${initializer}@latest <directory> [-- --template ${starterTemplates.join("|")}]`;
  if (values.help) {
    console.log(`${usage}\n\nDefault template: tanstack`);
    return;
  }
  if (positionals.length !== 1 || positionals[0].trim() === "") throw new Error(usage);

  const template = values.template;
  if (!starterTemplates.includes(template)) {
    throw new Error(`Unknown template "${template}". Choose ${starterTemplates.join(", ")}.`);
  }
  const archive = fileURLToPath(
    new URL(`../templates/${template}-starter.tar.gz`, import.meta.url),
  );
  const destination = resolve(positionals[0]);
  if (!existsSync(archive)) throw new Error(`Missing bundled ${template} starter.`);
  mkdirSync(destination);
  try {
    execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", destination], {
      stdio: "inherit",
    });
    if (
      !existsSync(join(destination, "package.json")) ||
      !existsSync(join(destination, "pnpm-lock.yaml"))
    ) {
      throw new Error(`Incomplete ${template} starter archive.`);
    }
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
  console.log(
    `Created ${template} starter in ${destination}.\n` +
      "Configure the environment as described in README.md, then run:\n" +
      `  cd ${JSON.stringify(destination)}\n` +
      "  pnpm install --frozen-lockfile\n" +
      "  pnpm dev",
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
