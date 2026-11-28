import { betterAuth, type BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { getAuthTables } from "better-auth/db";

export function createMemoryAuth<O extends BetterAuthOptions>(
  options: O,
): ReturnType<typeof betterAuth<O>> {
  const data = Object.fromEntries(
    Object.values(getAuthTables(options)).map(({ modelName }): [string, unknown[]] => [
      modelName,
      [],
    ]),
  );
  return betterAuth<O>({ ...options, database: memoryAdapter(data) });
}
