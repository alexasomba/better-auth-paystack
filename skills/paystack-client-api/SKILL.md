---
name: paystack-client-api
description: >-
  Call or type the better-auth-paystack browser client. Use for transaction.initialize, verify and list, subscription actions, catalog methods, fetch errors, and the PaystackInitializeResult union.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.0" # x-release-please-version
  purpose: >-
    Modify or use the better-auth-paystack browser client API. Use for paystackClient(), authClient.paystack, authClient.transaction, authClient.subscription, initializeTransaction, verifyTransaction, listTransactions, listSubscriptions, listProducts, listPlans, subscription billingPortal/manageLink, cancel/restore methods, BetterFetch throw option return types, and legacy disable/enable aliases.
---

# Paystack client calls

Register `paystackClient()` from `better-auth-paystack/client`. Call these methods on the Better Auth client:

| Method                                                               | Input or purpose                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `transaction.initialize`                                             | `{ product, callbackURL }` for a fixed purchase                           |
| `transaction.verify`                                                 | `{ reference }` from the checkout callback                                |
| `transaction.list` and `subscription.list`                           | Optional `{ query: { referenceId } }` for organization scope              |
| `subscription.create` and `subscription.upgrade`                     | `{ plan, callbackURL }`, optionally with `referenceId` or seat `quantity` |
| `subscription.cancel`                                                | `{ subscriptionCode, atPeriodEnd? }`                                      |
| `subscription.restore` and `subscription.billingPortal`              | `{ subscriptionCode }`                                                    |
| `paystack.config`, `paystack.listProducts`, and `paystack.listPlans` | Public-facing catalog and plugin configuration                            |

Read the Better Auth `{ data, error }` result, or use the supported fetch option `{ throw: true }` for rejection. For initialization, check `data.kind` before reading `url`, `reference`, or `accessCode`. The `scheduled` and `prorated` variants provide no checkout URL.

Use provider checkout redirects, or pass a checkout's `accessCode` to the optional `@alexasomba/paystack-inline` SDK. A checkout callback still needs transaction verification. Paystack server credentials and trusted operations belong in server modules.

See [client method definitions](https://github.com/alexasomba/better-auth-paystack/blob/main/src/client.ts) and [billing flows](../paystack-billing-flows/SKILL.md).
