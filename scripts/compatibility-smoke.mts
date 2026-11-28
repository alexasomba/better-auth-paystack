import { createPaystack } from "@alexasomba/paystack-node";
import { betterAuth } from "better-auth";
import { paystack } from "better-auth-paystack";
import { paystackClient } from "better-auth-paystack/client";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthClient } from "better-auth/client";
import { organizationClient } from "better-auth/client/plugins";
import { getAuthTables } from "better-auth/db";
import { organization } from "better-auth/plugins";

const secretKey = "sk_test_compatibility";
const sdk = createPaystack({
  secretKey,
  fetch: () => {
    throw new Error("This check must not contact Paystack");
  },
});

const baseURL = "http://localhost:3000";
const plugins = [
  organization(),
  paystack({
    secretKey,
    paystackClient: sdk,
    organization: { enabled: true },
    subscription: { enabled: true, plans: [{ name: "starter", amount: 50000 }] },
  }),
];
const auth = betterAuth({
  baseURL,
  secret: "compatibility-test-only-secret-with-enough-entropy",
  database: memoryAdapter(
    Object.fromEntries(
      Object.values(getAuthTables({ plugins })).map(({ modelName }) => [modelName, []]),
    ),
  ),
  emailAndPassword: { enabled: true },
  plugins,
});

let cookie = "";
const authClient = createAuthClient({
  baseURL,
  plugins: [organizationClient(), paystackClient({ subscription: true })],
  fetchOptions: {
    customFetchImpl: async (url, options) => {
      const headers = new Headers(options?.headers);
      headers.set("origin", baseURL);
      if (cookie) headers.set("cookie", cookie);
      const response = await auth.handler(new Request(url, { ...options, headers }));
      const sessionCookie = response.headers
        .getSetCookie()
        .find((value) => value.startsWith("better-auth.session_token="));
      if (sessionCookie) cookie = sessionCookie.split(";")[0] ?? "";
      return response;
    },
  },
});

const signUp = await authClient.signUp.email({
  name: "Compatibility test",
  email: "compat@example.test",
  password: "compatibility-test-password",
});
if (signUp.error || !cookie) {
  throw new Error(`Sign-up failed: ${JSON.stringify(signUp.error)}`);
}

const org = await authClient.organization.create({ name: "Compatibility", slug: "compatibility" });
if (org.error || !org.data) {
  throw new Error(`Organization creation failed: ${JSON.stringify(org.error)}`);
}

const catalog = await authClient.paystack.config();
if (
  catalog.error ||
  !Array.isArray(catalog.data.plans) ||
  catalog.data.plans[0]?.name !== "starter"
) {
  throw new Error(`Unexpected Paystack catalog: ${JSON.stringify(catalog)}`);
}

const subscriptions = await authClient.paystack.subscription.list({
  query: { referenceId: org.data.id },
});
if (subscriptions.error || subscriptions.data.subscriptions.length !== 0) {
  throw new Error(`Unexpected Paystack subscriptions: ${JSON.stringify(subscriptions)}`);
}
