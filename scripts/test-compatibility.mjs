import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const versions = process.argv.slice(2);
if (versions.length === 0) throw new Error("Provide at least one Better Auth version.");

const root = fileURLToPath(new URL("../", import.meta.url));
const { name, packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), `${name}-compatibility-`));

try {
  execFileSync("pnpm", ["pack", "--pack-destination", work], { cwd: root, stdio: "inherit" });
  const tarball = readdirSync(work).find((file) => file.endsWith(".tgz"));
  if (!tarball) throw new Error("pnpm pack did not produce a tarball.");

  for (const version of versions) {
    console.log(`Testing ${name} with Better Auth ${version}`);
    const consumer = mkdtempSync(join(work, "consumer-"));
    writeFileSync(
      join(consumer, "package.json"),
      JSON.stringify({
        private: true,
        packageManager,
        dependencies: {
          [name]: `file:../${tarball}`,
          "better-auth": version,
          "@opentelemetry/api": "1.9.1",
          "@alexasomba/paystack-node": "1.12.1",
        },
      }),
    );
    copyFileSync(join(root, "scripts", "compatibility-smoke.mts"), join(consumer, "smoke.mts"));
    execFileSync(
      "pnpm",
      [
        "install",
        "--strict-peer-dependencies",
        "--config.auto-install-peers=false",
        "--ignore-scripts",
      ],
      { cwd: consumer, stdio: "inherit" },
    );
    execFileSync(
      join(root, "node_modules", ".bin", "tsc"),
      ["--strict", "--skipLibCheck", "--module", "NodeNext", "--target", "ES2022", "smoke.mts"],
      { cwd: consumer, stdio: "inherit" },
    );
    execFileSync(process.execPath, ["smoke.mjs"], { cwd: consumer, stdio: "inherit" });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
