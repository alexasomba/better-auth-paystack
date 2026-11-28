---
name: paystack-organization-billing
description: >-
  Configure Paystack organization billing in Better Auth. Use for team subscriptions, billing roles, reference authorization, seat limits, and organization entitlements.
license: MIT
metadata:
  library: better-auth-paystack
  library_version: "4.0.1" # x-release-please-version
  purpose: >-
    Configure organization billing in better-auth-paystack. Use for organization.enabled, Better Auth organization plugin setup, owner/admin default billing authorization, organization.billingRoles, subscription.authorizeReference, organization Paystack customers, seats, invitations, members, and team limits.
---

# Paystack organization billing and team subscriptions in Better Auth

Bill a team through its Better Auth organization ID and enforce billing permissions and subscription limits on the server.

1. Install the Better Auth organization plugin alongside `paystack({ organization: { enabled: true }, ... })`.
2. Pass the selected organization ID as `referenceId` on checkout and use the same scope on list requests. The default billing roles are `owner` and `admin`. Configure `organization.billingRoles` for an additional role.
3. When using `subscription.authorizeReference`, verify the authenticated user, membership, and permitted action for the supplied reference. This callback controls reference access when provided. Check app-specific permissions again on protected application mutations.
4. Read active and trialing plan access using `getOrganizationEntitlements`. Enforce resource limits server-side. For local seat billing, derive the seat count from authorized membership and choose a plan configured for local seats.
5. Confirm access with tests for an authorized billing manager, a regular member, and a user in another organization. Exercise the same checks when verifying or managing an existing subscription.

See [organization integration tests](https://github.com/alexasomba/better-auth-paystack/blob/main/test/plancode-and-org.integration.test.ts), [catalog and limits](../paystack-catalog-limits/SKILL.md), and [local billing](../paystack-local-subscriptions/SKILL.md).
