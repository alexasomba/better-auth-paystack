import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createRegistry } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const plugin = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const creator = JSON.parse(readFileSync(join(root, "packages/create/package.json"), "utf8"));
const supported = creator.starterTemplates;
const demos = process.argv.length > 2 ? process.argv.slice(2) : supported;
assert.ok(
  demos.every((demo) => supported.includes(demo)),
  `Available demos: ${supported.join(", ")}`,
);
const work = mkdtempSync(join(tmpdir(), `${plugin.name}-starters-`));
const env = {
  ...process.env,
  CI: "true",
  BETTER_AUTH_TELEMETRY: "0",
  NEXT_TELEMETRY_DISABLED: "1",
  WRANGLER_SEND_METRICS: "false",
};

function run(command, args, cwd = root) {
  execFileSync(command, args, { cwd, env, stdio: "inherit", timeout: 240_000 });
}

async function availablePort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function endpoint(origin, path, { body, cookie } = {}) {
  const headers = { origin };
  if (body) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const response = await fetch(new URL(path, origin), {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  return { response, data };
}

async function checkRuntime(demo, cwd, origin, port) {
  const args =
    demo === "hono"
      ? ["run", "dev", "--ip", "127.0.0.1", "--port", String(port)]
      : demo === "nextjs"
        ? ["run", "start", "--hostname", "127.0.0.1", "--port", String(port)]
        : ["run", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"];
  const server = spawn("pnpm", args, {
    cwd,
    env,
    detached: process.platform !== "win32",
    stdio: "inherit",
  });
  const closed = once(server, "exit");
  try {
    let health;
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && server.exitCode === null) {
      try {
        health = await endpoint(origin, "/api/auth/ok");
        if (health.response.ok) break;
      } catch {
        // The framework or Worker may still be starting.
      }
      await delay(250);
    }
    assert.equal(health?.response.status, 200, `${demo} auth health`);
    const { response, data } = await endpoint(origin, "/api/auth/paystack/config");
    assert.equal(response.status, 200, `${demo} Paystack catalog endpoint`);
    assert.ok(Array.isArray(data.plans) && data.plans.length > 0, `${demo} Paystack plans`);
    assert.ok(
      Array.isArray(data.products) && data.products.length > 0,
      `${demo} Paystack products`,
    );

    const signUp = await endpoint(origin, "/api/auth/sign-up/email", {
      body: {
        name: "Starter Buyer",
        email: "buyer@example.test",
        password: "test-password-starter",
      },
    });
    assert.equal(signUp.response.status, 200, `${demo} account creation`);
    const cookie = signUp.response.headers
      .getSetCookie()
      .find((value) => value.startsWith("better-auth.session_token="))
      ?.split(";")[0];
    assert.ok(cookie, `${demo} session cookie`);
    const session = await endpoint(origin, "/api/auth/get-session", { cookie });
    assert.equal(session.data.user?.email, "buyer@example.test");

    const transactions = await endpoint(origin, "/api/auth/paystack/list-transactions", { cookie });
    assert.equal(transactions.response.status, 200);
    assert.deepEqual(transactions.data.transactions, []);
    if (demo !== "tanstack") {
      const missing = await endpoint(origin, "/api/billing", {
        cookie,
        body: { action: "charge-renewal", subscriptionId: "starter-fixture-missing" },
      });
      assert.equal(missing.response.status, demo === "hono" ? 404 : 400);
      assert.equal(missing.data.error, "Subscription not found.");
    }
    console.log(`${demo}: runtime sign-up, session, and packaged payment routes passed.`);
  } finally {
    if (server.exitCode === null && server.signalCode === null && server.pid) {
      if (process.platform === "win32") server.kill();
      else process.kill(-server.pid, "SIGTERM");
      await Promise.race([closed, delay(5_000, undefined, { ref: false })]);
    }
  }
}

async function createViaNpm(tarball, destinations) {
  const packed = readFileSync(tarball);
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
  );
  const registry = createRegistry((request, response) => {
    if (request.url === "/creator.tgz") {
      response.setHeader("content-type", "application/octet-stream");
      response.end(packed);
    } else if (request.url === `/${manifest.name}`) {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          name: manifest.name,
          "dist-tags": { latest: manifest.version },
          versions: {
            [manifest.version]: {
              ...manifest,
              dist: {
                tarball: `${registryUrl}/creator.tgz`,
                integrity: `sha512-${createHash("sha512").update(packed).digest("base64")}`,
              },
            },
          },
        }),
      );
    } else {
      response.writeHead(404).end();
    }
  });
  registry.listen(0, "127.0.0.1");
  await once(registry, "listening");
  const registryUrl = `http://127.0.0.1:${registry.address().port}`;
  try {
    for (const [demo, destination] of destinations) {
      const npm = spawn(
        "npm",
        [
          "--yes",
          "--registry",
          registryUrl,
          "--cache",
          join(work, "npm-cache"),
          "create",
          `${plugin.name}@latest`,
          destination,
          ...(demo === "tanstack" ? [] : ["--", "--template", demo]),
        ],
        { cwd: work, env, stdio: "inherit" },
      );
      const [code] = await once(npm, "exit");
      assert.equal(code, 0, `npm create ${plugin.name} ${demo}`);
    }
  } finally {
    await new Promise((resolve) => registry.close(resolve));
  }
}

try {
  run("pnpm", ["exec", "vp", "pack"]);
  const archives = join(work, "archives");
  mkdirSync(archives);
  run("pnpm", ["pack", "--pack-destination", archives]);
  const tarball = join(archives, `${plugin.name}-${plugin.version}.tgz`);

  const templates = join(work, "templates");
  mkdirSync(templates);
  for (const demo of supported) {
    const folder = `${demo}-starter`;
    const cwd = join(templates, folder);
    run(process.execPath, [
      join(root, "scripts", "export-starter.mjs"),
      demo,
      cwd,
      "--tarball",
      tarball,
    ]);
    run("pnpm", ["install", "--lockfile-only", "--strict-peer-dependencies"], cwd);
    run("tar", ["-czf", join(archives, `${folder}.tar.gz`), "-C", templates, folder]);
  }
  run("pnpm", ["creator:pack", archives, archives]);
  const destinations = demos.map((demo) => [demo, join(work, demo)]);
  await createViaNpm(join(archives, `${creator.name}-${plugin.version}.tgz`), destinations);
  for (const [demo, cwd] of destinations) {
    run("pnpm", ["install", "--frozen-lockfile", "--strict-peer-dependencies"], cwd);
    const installed = realpathSync(join(cwd, "node_modules", plugin.name));
    assert.ok(installed.startsWith(`${realpathSync(cwd)}${sep}node_modules${sep}`), installed);
    const packed = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
    assert.equal(packed.version, plugin.version);

    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    const localEnv =
      [
        `BETTER_AUTH_URL=${origin}`,
        `VITE_BETTER_AUTH_URL=${origin}`,
        "BETTER_AUTH_SECRET=local-test-secret-for-standalone-verification",
        "PAYSTACK_SECRET_KEY=sk_test_standalone_fixture",
      ].join("\n") + "\n";
    const envFile = demo === "nextjs" ? ".env.local" : ".dev.vars";
    writeFileSync(join(cwd, envFile), localEnv, { mode: 0o600 });

    run("pnpm", ["run", "typecheck"], cwd);
    const starter = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    if (starter.scripts.test) run("pnpm", ["run", "test"], cwd);
    run("pnpm", ["run", "build"], cwd);
    if (starter.scripts["wrangler:dry-run"]) run("pnpm", ["run", "wrangler:dry-run"], cwd);
    await checkRuntime(demo, cwd, origin, port);
    if (demo === "nextjs") {
      run("pnpm", ["exec", "opennextjs-cloudflare", "build"], cwd);
      run("pnpm", ["exec", "wrangler", "deploy", "--dry-run"], cwd);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
