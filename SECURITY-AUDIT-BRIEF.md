# Independent security audit brief

Review the npm libraries and bundled TanStack Start, Next.js, and Hono templates
for Better Auth Paystack, Flutterwave, and Solana Payments. Start from the
provider-recognition review branches and record the exact reviewed SHA for each
repository before commencing. The baselines are Paystack 6af2559, Flutterwave
e1e7527, and Solana Payments 83823a0. Include the locked provider SDKs and npm
publish workflows. Assess any dependency outside the review as a trust assumption.

| Plugin          | Review focus                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Paystack        | Both webhook formats, key rotation, replay, provider reconciliation, amount and currency checks, and subscription state transitions       |
| Flutterwave     | HMAC and legacy webhook routing, verified transaction identity, amounts, currency, retries, and subscription handling                     |
| Solana Payments | SDK mint and recipient checks, transfer reference, RPC trust, finalized transaction status, failed transactions, and signature uniqueness |
| All three       | User and organization authorization, concurrent and retried fulfillment, database constraints, secret handling, and package provenance    |

Use synthetic credentials and offline fixtures. Run `vp pack`, `vp test run`,
`vp -C examples/tanstack test run`, `vp -C examples/tanstack build`, and the
repository's packed starter checks. Include a database-backed concurrency check
with migrations applied. Record what was tested and the supported adapter and
runtime assumptions.

Deliver severity-rated findings privately with affected versions, impact,
remediation guidance, and evidence. Retest remediations on pinned SHAs. Supply
a publishable summary after the maintainers and reviewer agree on disclosure.
Use GitHub private vulnerability reporting once enabled, or agree on a private
channel with maintainers before transmitting any findings.

This brief is pending commissioning. Provider review should follow remediation
and retesting. Maintainers must obtain written approval before using any
provider endorsement claims.
