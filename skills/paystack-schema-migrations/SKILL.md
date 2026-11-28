---
name: paystack-schema-migrations
description: >-
  Generate or migrate the Better Auth schema for better-auth-paystack. Use for the old scoped package, legacy subscription or customer records, encrypted credentials, provider-owned tables, and migratePaystackSubscriptionSchema.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "3.5.6" # x-release-please-version
  purpose: >-
    Modify or review better-auth-paystack database schema behavior. Use for paystackProduct, paystackPlan, paystackTransaction, subscription, user.paystackCustomerCode, organization.paystackCustomerCode/email, Better Auth schema overrides, mergeSchema behavior, migrations, indexes, unique fields, and backward-compatible table or field changes.
---

# Paystack schema and migration

Generate and apply the Better Auth schema using the app's configured database adapter and plugin options. See the [Better Auth CLI guide](https://www.better-auth.com/docs/concepts/cli).

The default provider models are `paystackCustomer`, `paystackPaymentCredential`, `paystackTransaction`, `paystackProduct`, `paystackPlan`, and `paystackWebhookEvent`. Enabling subscriptions adds `paystackSubscription`. Enabling organization billing also adds an optional `organization.email` field. Customer associations live in `paystackCustomer` and credential ciphertext lives in `paystackPaymentCredential`. Review the [schema](https://github.com/alexasomba/better-auth-paystack/blob/main/src/schema.ts) for model or field mappings.

For an existing installation with legacy billing data:

1. Back up the data. Replace `@alexasomba/better-auth-paystack` and its `/client` imports with the unscoped package if needed.
2. Apply an additive schema migration. Keep the old subscription records and customer code columns available for the copy.
3. Run `migratePaystackSubscriptionSchema(ctx, options)` from a trusted server job with the configured Paystack options and a Better Auth endpoint context.
4. Review the migrated, skipped, and failed counts. Retry partial failures and verify checkout, verification, and renewals against the new records before retiring the legacy schema.

Configure a stable server-only `credentialEncryptionKey`, typically loaded from `PAYSTACK_CREDENTIAL_ENCRYPTION_KEY`. The API secret is a compatibility fallback. Preserve access to the original encryption key until credential rotation or re-encryption is complete.

See the [migration implementation](https://github.com/alexasomba/better-auth-paystack/blob/main/src/migrations.ts) and [migration tests](https://github.com/alexasomba/better-auth-paystack/blob/main/test/schema-migration.test.ts).
