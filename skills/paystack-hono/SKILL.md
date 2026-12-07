---
name: paystack-hono
description: >-
  Integrate Paystack payments with Better Auth in Hono. Use for the Cloudflare Workers API starter, auth routing, checkout verification, and signed webhook delivery.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.2" # x-release-please-version
  purpose: Mount Better Auth and Paystack in a Hono Worker and check payment routes.
---

# Paystack payments in Hono with Better Auth

1. For a new Worker, run `npm create better-auth-paystack@latest my-worker -- --template hono`. Follow the generated README. In an existing app, use the [plugin setup](../better-auth-paystack-setup/SKILL.md) with a database adapter supported by the Worker runtime.
2. Copy `.dev.vars.example` to `.dev.vars` for local Wrangler development. Use `c.env` for `BETTER_AUTH_SECRET`, `PAYSTACK_SECRET_KEY`, and the configured public `BETTER_AUTH_URL`. Store payment data in a persistent adapter and apply the plugin schema before production use.
3. Mount `app.all("/api/auth/*", ...)` and return `auth.handler(c.req.raw)` from the matching route. Keep the request body unread as it passes to Better Auth, including for `POST /api/auth/paystack/webhook`. Apply any JSON parsing to the app's own routes and configure webhook signatures through the [webhooks skill](../paystack-webhooks-events/SKILL.md).
4. Use a signed-in client for checkout and verification. When an app route calls `auth.api.verifyTransaction`, forward the incoming request headers to carry the session. Keep catalog sync and renewal jobs in trusted server code. Match the verified reference, amount, currency, and owner to the stored order before fulfillment.
5. Run `pnpm typecheck`, `pnpm test`, and `pnpm build` for types, route tests, and a Wrangler dry run. In `pnpm dev`, check `GET /health`, Better Auth sign-in, and a test-mode checkout.

[Hono starter](https://github.com/alexasomba/better-auth-paystack/tree/main/examples/hono) · [Better Auth Hono integration](https://better-auth.com/docs/integrations/hono)
