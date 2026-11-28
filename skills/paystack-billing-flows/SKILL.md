---
name: paystack-billing-flows
description: >-
  Implement one-time payments, subscription checkout, plan changes, cancellation, and customer billing portals with better-auth-paystack. Use when choosing a billing flow or handling a checkout, scheduled change, or prorated response.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.0" # x-release-please-version
  purpose: >-
    Build Paystack transaction and subscription flows with better-auth-paystack. Use for initialize/verify transaction, create/upgrade/cancel/restore/list subscriptions, products/plans, billing portal links, webhooks, reconcilePaystackTransaction, chargeSubscriptionRenewal, syncPaystackProducts, and syncPaystackPlans.
---

# Paystack billing flows

- Use `transaction.initialize({ product, callbackURL })` for a fixed one-time purchase. Keep the price on the server. For variable prices, validate the server-side order and reconcile the paid amount and currency before fulfillment.
- Use `subscription.create` or `subscription.upgrade` with the configured `plan` name and, for organization billing, `referenceId`. A plan with a Paystack `planCode` uses provider-managed billing. Plans without it use local renewals, and `billingPattern: "local"` can force local billing.
- Check the Better Auth client error, then branch on `data.kind`. Open `checkout.url` for `checkout`. A `scheduled` result leaves the current plan in effect until the change takes effect. A `prorated` result reflects an applied change.
- After redirect, verify the reference and check the transaction against the stored order before granting anything. Link custom fulfillment to the verified reference and make it idempotent.
- Use `subscription.cancel({ subscriptionCode, atPeriodEnd })`, `subscription.restore({ subscriptionCode })`, and `subscription.billingPortal({ subscriptionCode })` for an existing subscription.

## Reserve plan operations on the server

Set `subscription.operationHooks` when the application maintains a durable reservation for plan changes. After the plugin validates the actor, reference, and intent, `before` can return `{ kind: "proceed", providerReference, context? }`, replay an authorized stored `{ kind: "replay", result }`, or return `{ kind: "block", message? }`. Reserve the reference before dispatch and keep replay results scoped to the authorized billing owner.

The `after` hook runs after the plugin persists the result. `onError` reports the `provider`, `persistence`, or `completion` phase. Keep uncertain reservations open and reconcile the provider reference before retrying a charge. The application owns reservation storage and concurrency. One-time checkout and scheduled renewals use their own paths.

See [client calls](../paystack-client-api/SKILL.md), [local subscriptions](../paystack-local-subscriptions/SKILL.md), and the [initialization route](https://github.com/alexasomba/better-auth-paystack/blob/main/src/routes.ts).
