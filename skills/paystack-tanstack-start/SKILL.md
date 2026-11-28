---
name: paystack-tanstack-start
description: >-
  Integrate Paystack payments with Better Auth in TanStack Start. Use for the auth catch-all route, server-function cookies, the standalone starter, and Cloudflare Workers builds.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.1" # x-release-please-version
  purpose: >-
    Integrate better-auth-paystack in TanStack Start. Use for Better Auth API routes, tanstackStartCookies(), server functions, getRequestHeaders(), authClient Paystack actions, admin billing server functions, and Cloudflare Workers deployment.
---

# Paystack payments with Better Auth in TanStack Start

Set up checkout and payment verification in a TanStack Start app with server-side Paystack credentials and a mounted Better Auth handler.

- Keep the Paystack SDK and secrets in server auth modules. Mount `auth.handler(request)` on both GET and POST in the `/api/auth/$` file route. Add `tanstackStartCookies()` from `better-auth/tanstack-start` last when using Better Auth APIs from Start server functions.
- Configure the browser with `better-auth/react` and `paystackClient()`. Use the mounted auth path for checkout and verification. Protect any server functions that grant access or manage billing with a session and an ownership check.
- Use a persistent adapter for production. The repository demo's in-memory adapter is suitable for local development.
- For repository development, find framework guidance with `pnpm exec intent list` at the root and load the installed Start or Router skill with `pnpm exec intent load <package>#<skill>`.

From the repository root:

```sh
vp install
vp pack
vp -C examples/tanstack test run
vp -C examples/tanstack build
vp -C examples/tanstack run wrangler:dry-run
```

See the [demo guide](https://github.com/alexasomba/better-auth-paystack/blob/main/examples/tanstack/README.md) and [Paystack setup](../better-auth-paystack-setup/SKILL.md).
