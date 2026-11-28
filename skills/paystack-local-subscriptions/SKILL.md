---
name: paystack-local-subscriptions
description: >-
  Manage local subscriptions in better-auth-paystack. Use for saved payment authorizations, server renewal jobs, seat changes, mid-cycle proration, pending plans, and local-versus-Paystack-managed billing.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.0" # x-release-please-version
  purpose: >-
    Implement, debug, or test local-managed subscription behavior in better-auth-paystack. Use for local plans without planCode, saved authorization renewal, chargeSubscriptionRenewal, seat billing, prorateAndCharge, pendingPlan, LOC_ subscription codes, trial transitions, schedule-at-period-end upgrades, and Paystack-managed vs local-managed behavior.
---

# Paystack local subscriptions

Use a plan without `planCode` for recurring billing controlled by your app. Configure amount, currency, and interval server-side. Verification or webhook reconciliation stores any reusable authorization in the encrypted payment-credential record.

- Schedule renewals in trusted server code with `chargeSubscriptionRenewal(ctx, options, { subscriptionId })`. Pass the local database subscription ID and the server's configured Paystack options. Coordinate workers so the same subscription period is not charged concurrently. A saved reusable authorization is required.
- To change an active local subscription mid-cycle, request `prorateAndCharge: true` on upgrade. The plugin can charge a saved authorization or return a checkout. Amounts below the Paystack minimum can be handled by scheduling the change for period end.
- Preserve `pendingPlan` and the current period when showing scheduled changes. Apply entitlements once the verified subscription state reflects the new plan.
- Inspect the stored transaction and subscription state before retrying failed renewals. Track job retries against a stable subscription-and-period key.

See [renewal operations](https://github.com/alexasomba/better-auth-paystack/blob/main/src/operations.ts), [lifecycle helpers](https://github.com/alexasomba/better-auth-paystack/blob/main/src/subscription-lifecycle.ts), and [seat billing tests](https://github.com/alexasomba/better-auth-paystack/blob/main/test/seat_billing.test.ts).
