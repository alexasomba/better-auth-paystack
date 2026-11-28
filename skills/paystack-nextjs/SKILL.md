---
name: paystack-nextjs
description: >-
  Integrate Paystack checkout and subscriptions with Better Auth in Next.js App Router. Use for auth route handlers, payment callbacks, webhooks, and the OpenNext starter.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.1" # x-release-please-version
  purpose: Mount Better Auth and Paystack in Next.js and verify checkout from the App Router.
---

# Paystack payments in Next.js with Better Auth

1. For a new app, run `npm create better-auth-paystack@latest my-app -- --template nextjs`. Follow the generated README. In an existing app, follow [plugin setup](../better-auth-paystack-setup/SKILL.md) and add Paystack to the server auth configuration.
2. Keep `BETTER_AUTH_SECRET` and `PAYSTACK_SECRET_KEY` in server environment variables. The starter reads `.env.local` for local Next.js development. Match `BETTER_AUTH_URL` to the app origin. Replace the demo's in-memory adapter with a persistent database and apply the plugin schema before accepting payments.
3. Export `GET` and `POST` from `app/api/auth/[...all]/route.ts` with `toNextJsHandler(auth)` from `better-auth/next-js`. The catch-all also receives `POST /api/auth/paystack/webhook`. Preserve the original request body for signature verification. Configure timestamped signing keys using the [webhooks skill](../paystack-webhooks-events/SKILL.md).
4. In client components, register `paystackClient()` from `better-auth-paystack/client`. Open `data.url` for a `checkout` result. Use a callback URL on the Better Auth origin and verify the returned reference server-side against the stored order before fulfilling it. See [one-time and subscription checkout](../paystack-billing-flows/SKILL.md).
5. Run `pnpm typecheck` and `pnpm build`. With a Paystack test key, check sign-in, checkout initialization, callback verification, and the signature-checked webhook. Use `pnpm preview` to check the Cloudflare runtime when targeting the starter's OpenNext deployment.

[Next.js starter](https://github.com/alexasomba/better-auth-paystack/tree/main/examples/nextjs) · [Better Auth Next.js integration](https://better-auth.com/docs/integrations/next)
