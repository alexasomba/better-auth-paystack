---
name: paystack-catalog-limits
description: >-
  Configure the Paystack billing catalog in Better Auth. Use for products, plan codes, free trials, seat pricing, catalog sync, and resource entitlements.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.2" # x-release-please-version
  purpose: >-
    Configure products, Paystack-native plans, local-managed plans, free trials, seat billing, resource limits, and catalog sync in better-auth-paystack. Use when tasks mention planCode, freeTrial, trial eligibility, seatAmount, seatPlanCode, limits, products, syncPaystackProducts, or syncPaystackPlans.
---

# Paystack products, plans, trials, and seat limits in Better Auth

Define what customers can buy, how recurring plans are priced, and which features or limits a subscription grants.

- Define one-time items under `products.products` and recurring plans under `subscription.plans`. Use unique names and integer amounts in the currency's minor units. Set `price` for products and `amount` for local plans. Set a Paystack `planCode` for provider-managed plans. Set amount, currency, and interval for local plans.
- Use `seatAmount` for local per-seat pricing. Set explicit `limits` and `features` on plans. A reference can have one active or trialing subscription per normalized group. Plans without a group share the default group.
- A trial can involve a one-time tokenization charge. Show its amount and currency before checkout and send `confirmTrialTokenizationCharge: true` only after the customer agrees. Set `freeTrial.tokenizationCharge` if the configured currency lacks a default. Require verified email where your billing policy calls for it.
- Call `getOrganizationEntitlements(ctx, organizationId, options)` on the server. Active and trialing plans are combined by the maximum numeric limit per key and the union of features. Authorize access independently and enforce limits in the protected server mutation.
- Run `syncPaystackProducts(ctx, options)` or `syncPaystackPlans(ctx, options)` from trusted server code to import provider catalog records.

A trial stays incomplete until Paystack confirms the tokenization charge. Historical trial use affects future eligibility. If your offer includes a refund for the tokenization charge, arrange it through your own refund workflow.

See the [configuration types](https://github.com/alexasomba/better-auth-paystack/blob/main/src/types.ts) and [limits implementation](https://github.com/alexasomba/better-auth-paystack/blob/main/src/limits.ts).
