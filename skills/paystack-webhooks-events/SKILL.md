---
name: paystack-webhooks-events
description: >-
  Configure or troubleshoot Paystack webhooks in Better Auth. Use for timestamped and legacy signatures, event retries, and transaction or subscription reconciliation.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.2" # x-release-please-version
  purpose: >-
    Implement, debug, or test better-auth-paystack webhook handling. Use for Paystack webhook signatures, secretKey verification, trusted IP checks, charge.success, reconcilePaystackTransaction, subscription.create, subscription.disable, subscription.enable, product quantity updates, subscription status changes, metadata parsing, and event hooks.
---

# Verify Paystack webhook signatures and reconcile payments

Register the Better Auth Paystack webhook, verify the signed request body, and reconcile successful charges against the stored order.

- Register `/api/auth/paystack/webhook` under the mounted auth base path in the Paystack dashboard. Preserve the exact request body through any proxy. Set `webhook.signingKeys` to map key IDs to signing secrets for timestamped `paystack-signature` deliveries. Deliveries with only the legacy `x-paystack-signature` use the Paystack API secret.
- Let the plugin reconcile transaction and subscription state. Use `onEvent` or subscription lifecycle callbacks for app-specific side effects. Make them idempotent using a transaction reference or durable event/business key. Test duplicate, concurrent, and retried deliveries.
- Complete a paid order only after verifying its reference, amount, currency, and owner. Keep the product/order binding in server-owned data. A browser return URL or provider event notification alone is insufficient.
- Use `reconcilePaystackTransaction(ctx, options, { reference })` from trusted server code for recovery. It verifies the reference with the provider and reports reconciliation status. Authorize any application endpoint that invokes the helper.
- For signature failures, check which Paystack integration sent the event and whether the application read the same bytes Paystack signed. Enable webhook IP validation only when the deployment can reliably identify the sender.

## Lifecycle delivery

Subscription callbacks include `onSubscriptionComplete`, `onSubscriptionCreated`, `onSubscriptionUpdate`, and `onSubscriptionCancel`. Use `onCustomerCreate` to react to provider customer creation and `freeTrial.onTrialStart`, `onTrialEnd`, and `onTrialExpired` for trial transitions.

Keep the unique `paystackWebhookEvent.eventId` constraint when customizing the schema. A failed delivery returns HTTP 503 for retry, and a stuck processing claim expires after five minutes. Transaction reconciliation checkpoints lifecycle callbacks across transports. A callback can run again if a worker stopped after an external side effect and before its checkpoint.

See [webhook routes](https://github.com/alexasomba/better-auth-paystack/blob/main/src/routes.ts), [reconciliation](https://github.com/alexasomba/better-auth-paystack/blob/main/src/reconciliation.ts), and [payment integrity tests](https://github.com/alexasomba/better-auth-paystack/blob/main/test/payment-integrity.test.ts).
