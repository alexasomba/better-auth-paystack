import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Enable calling `getCloudflareContext()` in `next dev`.
 * See https://opennext.js.org/cloudflare/bindings#local-access-to-bindings.
 */
import * as OpenNextCloudflare from "@opennextjs/cloudflare";

OpenNextCloudflare.initOpenNextCloudflareForDev?.();

/** @type {import("next").NextConfig} */
const nextConfig = {
  // OpenNext expects the standalone bundle to use the project's lockfile root.
  outputFileTracingRoot: fileURLToPath(
    existsSync(new URL("./pnpm-lock.yaml", import.meta.url))
      ? new URL("./", import.meta.url)
      : new URL("../../", import.meta.url),
  ),
  // The example runs `vp run typecheck` separately; Next's checker over the
  // generated route types can exceed the recursion limit with Better Auth's
  // deeply inferred client types.
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
