---
name: better-auth-paystack-setup
description: >-
  Set up better-auth-paystack. Use when installing the Paystack SDK, adding the Better Auth server or client plugin, configuring secrets, or making the first payment in a new app.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "3.5.6" # x-release-please-version
  purpose: >-
    Configure better-auth-paystack with Better Auth. Use when adding the paystack() server plugin, paystackClient() client plugin, schema overrides, products/plans, webhook verification, or canonical authClient.paystack/subscription/transaction actions.
---

# Set up Better Auth Paystack

1. Install `better-auth-paystack`, `better-auth` and `@alexasomba/paystack-node`. Use Node.js 22+, Better Auth `>=1.4.22 <2`, and the Paystack SDK `^1.12.0`.
2. On the server, create the SDK with `createPaystack({ secretKey })` and pass it as `paystackClient` to `paystack({ secretKey, paystackClient, ... })`. Load the key from `PAYSTACK_SECRET_KEY`. Use a persistent Better Auth adapter and mount the normal auth handler.
3. Generate and apply the schema for the configured adapter. If an older installation used the scoped package or legacy billing tables, use the [schema migration skill](../paystack-schema-migrations/SKILL.md).
4. Add `paystackClient()` from `better-auth-paystack/client` to your Better Auth browser client. Enable recurring billing on the server with `subscription.enabled` and `subscription.plans`.
5. Try a test-mode payment with an authenticated session and a server-priced product. Set the Paystack dashboard webhook to `/api/auth/paystack/webhook` under the default Better Auth base path.

See the [quick start](https://github.com/alexasomba/better-auth-paystack/blob/main/README.md) and [TanStack Start skill](../paystack-tanstack-start/SKILL.md).
