[English](README.md) · [Español](README.es-ES.md) · [Français](README.fr-FR.md)

# Better Auth Paystack

Accept one-time payments and manage user or organization subscriptions with Paystack and Better Auth. Paystack can manage fixed recurring plans, or your app can manage renewals, seat billing, and proration.

## Install

```sh
pnpm add better-auth better-auth-paystack @alexasomba/paystack-node
```

Requires Node.js 22+, Better Auth `>=1.4.22 <2`, and `@alexasomba/paystack-node` `^1.12.1`.

See the [API and compatibility policy](COMPATIBILITY.md).

## Configure Better Auth

In your server-side auth configuration, keep `PAYSTACK_SECRET_KEY` alongside your Better Auth server environment variables. Register the plugin with your database adapter and mount the Better Auth handler in your framework.

```ts
import { createPaystack } from "@alexasomba/paystack-node";
import { betterAuth } from "better-auth";
import { paystack } from "better-auth-paystack";

const secretKey = process.env.PAYSTACK_SECRET_KEY!;

export const auth = betterAuth({
  plugins: [
    paystack({
      secretKey,
      paystackClient: createPaystack({ secretKey }),
      products: {
        products: [{ name: "credits_50", price: 200_000, currency: "NGN" }],
      },
    }),
  ],
});
```

Generate and apply the schema for your configured adapter before accepting payments. See the [Better Auth CLI guide](https://www.better-auth.com/docs/concepts/cli). If you are upgrading from the scoped package or moving legacy billing records, follow the [schema migration guide](skills/paystack-schema-migrations/SKILL.md).

```ts
import { paystackClient } from "better-auth-paystack/client";
import { createAuthClient } from "better-auth/client";

export const authClient = createAuthClient({ plugins: [paystackClient()] });
```

## Take a payment

Call this from a signed-in browser session. The server resolves the product's price in currency minor units.

```ts
const { data, error } = await authClient.transaction.initialize({
  product: "credits_50",
  callbackURL: new URL("/billing/return", window.location.origin).href,
});

if (error) {
  throw new Error(error.message ?? "Could not start Paystack checkout");
}
if (data?.kind === "checkout") {
  window.location.assign(data.url);
}
```

On return, call `authClient.transaction.verify({ reference })` with the Paystack reference. Grant the purchase server-side after confirming the successful payment matches the stored order, amount, currency, and owner. Make fulfillment idempotent by reference.

For variable-price purchases such as invoices, calculate the expected amount from a server-owned order. If you pass an ad-hoc `amount` to checkout, reconcile the payment with that order before fulfilling it. Checkout amounts use currency minor units, so `200_000` kobo is ₦2,000.

## Subscriptions and organization billing

Pass this server-side configuration as the `subscription` option to `paystack()`.

```ts
const subscription = {
  enabled: true,
  plans: [
    { name: "pro", planCode: "PLN_your_paystack_plan" },
    { name: "starter", amount: 500_000, currency: "NGN", interval: "monthly" },
  ],
};
```

Paystack manages recurring charges for `pro` using the linked plan. For `starter`, schedule `chargeSubscriptionRenewal` in your server jobs and pass the local subscription ID. Local renewals require a reusable payment authorization. Set `subscription.allowedPaymentChannels` to `["card"]` to limit subscription checkout to cards. [Paystack subscriptions](https://paystack.com/docs/payments/subscriptions/) · [Local renewal jobs](skills/paystack-local-subscriptions/SKILL.md)

Start checkout with the configured plan name.

```ts
const { data, error } = await authClient.subscription.create({
  plan: "starter",
  callbackURL: new URL("/billing/return", window.location.origin).href,
});

if (error) {
  throw new Error(error.message ?? "Could not start subscription checkout");
}
if (data?.kind === "checkout") {
  window.location.assign(data.url);
}
```

- For plan changes, call `subscription.upgrade({ plan, scheduleAtPeriodEnd: true })` to defer the change, or use `prorateAndCharge: true` for an immediate prorated change on an eligible local subscription. Handle `scheduled`, `prorated`, and `checkout` results. A `checkout` result still requires payment verification after the redirect.
- To cancel at the end of the current billing period, call `subscription.cancel({ subscriptionCode, atPeriodEnd: true })`.
- For team billing, register Better Auth's organization plugin, enable Paystack's `organization.enabled`, and pass the organization ID as `referenceId` when starting or changing the subscription. Owners and admins can manage billing by default. Configure `organization.billingRoles` for custom billing roles. [Organization billing](skills/paystack-organization-billing/SKILL.md)

See the guides for [products, trials, seat pricing, and limits](skills/paystack-catalog-limits/SKILL.md) and the [client API](skills/paystack-client-api/SKILL.md).

## Webhooks and payment recovery

Register `https://your-domain.example/api/auth/paystack/webhook` in Paystack for the default Better Auth base path. For timestamped `paystack-signature` deliveries, set `webhook.signingKeys` to a map of Paystack key IDs to their signing secrets. Deliveries containing only the legacy `x-paystack-signature` use `PAYSTACK_SECRET_KEY`. [Paystack webhooks](https://paystack.com/docs/payments/webhooks/) · [Plugin webhook configuration](skills/paystack-webhooks-events/SKILL.md)

- **Signature rejected.** Check that the webhook and keys belong to the same Paystack integration. Pass the original body to the auth handler and preserve its bytes through any proxy.
- **Checkout or verification denied.** Check the signed-in session and confirm that the callback URL uses the Better Auth server's origin. For organization billing, check the organization ID and the caller's billing permissions.
- **Customer paid but access is still pending.** Check webhook delivery, then use `reconcilePaystackTransaction` from trusted server code to recover by reference. Make app-level fulfillment and lifecycle callbacks idempotent because payment processing can be retried. [Reconciliation and lifecycle callbacks](skills/paystack-webhooks-events/SKILL.md)

## Run the TanStack demo with Docker

With Docker Compose 2.24 or later, run `docker compose up --build` from the repository root and open [http://localhost:3000](http://localhost:3000). Set `DEMO_PORT` in your shell to use another host port.

The demo uses in-memory data. Restarting the container clears local accounts and demo billing records. To configure sandbox checkout, add the required values to the ignored root `.env.docker` file. Use `PAYSTACK_SECRET_KEY` with a Paystack test key for checkout. The container generates a local auth secret at startup when `BETTER_AUTH_SECRET` is unset.

Run `docker compose down` to stop the demo. See [Contributing](CONTRIBUTING.md) for issue reports, local checks, and release notes.

## Standalone starters

Scaffold a project with npm. TanStack Start is the default.

```sh
npm create better-auth-paystack@latest my-app
npm create better-auth-paystack@latest my-next-app -- --template nextjs
npm create better-auth-paystack@latest my-worker -- --template hono
```

Set the environment variables from the generated README, then run `pnpm install --frozen-lockfile` and `pnpm dev`.

You can also download the TanStack Start, Next.js, and Hono starter archives. Each includes a lockfile and an environment template. Follow the generated README after extracting the archive. [GitHub Releases](https://github.com/alexasomba/better-auth-paystack/releases)

From a repository checkout, export a starter with the released package or with a local tarball built by `vp pack` followed by `pnpm pack`.

```sh
pnpm starter:export tanstack /tmp/paystack-starter
pnpm starter:export tanstack /tmp/paystack-local --tarball /path/to/better-auth-paystack.tgz
```

Use `nextjs` or `hono` as the demo name to export either of those starters.

## Demos and agent guides

Each demo includes framework-specific setup instructions. [TanStack Start](examples/tanstack/README.md) · [Next.js](examples/nextjs/README.md) · [Hono](examples/hono/README.md)

### Paystack integration skills

- [Install and configure Paystack payments](skills/better-auth-paystack-setup/SKILL.md)
- [Implement checkout and subscription billing](skills/paystack-billing-flows/SKILL.md)
- [Configure products, plans, trials, and seat limits](skills/paystack-catalog-limits/SKILL.md)
- [Call the Paystack browser client API](skills/paystack-client-api/SKILL.md)
- [Run recurring payment and renewal jobs](skills/paystack-local-subscriptions/SKILL.md)
- [Set up organization billing and team subscriptions](skills/paystack-organization-billing/SKILL.md)
- [Generate or migrate the Paystack database schema](skills/paystack-schema-migrations/SKILL.md)
- [Integrate Paystack in TanStack Start](skills/paystack-tanstack-start/SKILL.md)
- [Integrate Paystack in Next.js App Router](skills/paystack-nextjs/SKILL.md)
- [Integrate Paystack in Hono and Cloudflare Workers](skills/paystack-hono/SKILL.md)
- [Test Paystack payments and webhooks](skills/paystack-testing-fixtures/SKILL.md)
- [Verify webhook signatures and reconcile payments](skills/paystack-webhooks-events/SKILL.md)

The npm package includes these skills. With pnpm 12.11 or later, run `pnpm approve` after installing the package to review and approve its skills. Use TanStack Intent to list and load them from your project.

```sh
pnpm dlx @tanstack/intent list
pnpm dlx @tanstack/intent load better-auth-paystack#better-auth-paystack-setup
```

## Develop

From the repository root, run `vp install`, `vp check`, `vp test`, and `vp pack`. See the [testing guide](skills/paystack-testing-fixtures/SKILL.md) for the demo and package checks.

[MIT license](LICENSE)
