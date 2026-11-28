---
name: paystack-testing-fixtures
description: >-
  Test or troubleshoot better-auth-paystack and its TanStack demo. Use for mock SDK results, Better Auth memory fixtures, webhook signatures, type checks, and focused test commands.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.0" # x-release-please-version
  purpose: >-
    Test better-auth-paystack changes. Use for choosing focused vp test commands, Better Auth test clients, in-memory adapters, mocked Paystack SDK responses, webhook signatures, TanStack example tests, integration tests, type-safety tests, and verification before landing changes.
---

# Paystack testing fixtures

- Reuse [the Better Auth memory adapter helper](https://github.com/alexasomba/better-auth-paystack/blob/main/test/helpers/memory-auth.ts) and [Paystack mock result builders](https://github.com/alexasomba/better-auth-paystack/blob/main/test/helpers/paystack-results.ts). Exercise client methods with a signed-in session and realistic SDK inputs and responses.
- Sign the exact webhook request body with HMAC SHA-512 and use the hex digest as `x-paystack-signature`. Cover duplicate events, retryable failures, and mismatched payment amounts or ownership in reconciliation tests.
- Run `vp test run test/paystack.test.ts` for route and plugin behavior, `vp test run test/payment-integrity.test.ts` for reconciliation and webhook races, and `vp test run test/typesafety.test.ts` for the client contract. Include the local subscription, seat billing, or schema migration suites when changing those paths.
- For the package, run `vp check`, `vp test run`, `vp pack`, `vp run lint:package`, and `vp run lint:types`. Use the [TanStack Start checks](../paystack-tanstack-start/SKILL.md) when changing demo behavior.

See the [CI workflows](https://github.com/alexasomba/better-auth-paystack/tree/main/.github/workflows) for packed-package Better Auth version checks.
