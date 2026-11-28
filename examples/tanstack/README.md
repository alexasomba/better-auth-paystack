[English](README.md) · [Español](README.es-ES.md) · [Français](README.fr-FR.md)

# Better Auth Paystack - TanStack Start Example

A complete example demonstrating the `better-auth-paystack` plugin with TanStack Start, deployed on Cloudflare Workers.

[**Live Demo**](https://better-auth-paystack.gittech.workers.dev)

## Features Demonstrated

- [x] Anonymous sign-in (demo purposes)
- [x] Paystack subscription checkout (redirect flow)
- [x] Transaction verification and status tracking
- [x] Subscription management (list, cancel, restore, billing portal)
- [x] Scheduled plan changes and immediate upgrades for local plans
- [x] **Organization billing** - Bill subscriptions to organizations instead of personal accounts
- [x] **Plan Code subscriptions** - Use Paystack-managed plans (`planCode`)
- [x] **Admin Plugin** - Native Better Auth administrative capabilities
- [x] Dynamic plan configuration via `/paystack/config`
- [x] Route-level SEO metadata, sitemap, and robots.txt

## Tech Stack

- **Framework**: [TanStack Start](https://tanstack.com/start)
- **Auth**: [Better Auth](https://www.better-auth.com/)
- **Payments**: [Paystack](https://paystack.com/) via `better-auth-paystack`
- **UI**: React + [Shadcn UI](https://ui.shadcn.com/) + Tailwind CSS
- **Deployment**: Cloudflare Workers

## Getting Started

### 1. Install dependencies

<!-- workspace-only:start -->

In the plugin repository, run `vp pack` from its root before starting this demo.
<!-- workspace-only:end -->

```bash
pnpm install
```

### 2. Configure environment

Copy the example variables. Set a Paystack test key and a generated Better Auth secret in `.dev.vars`.

```bash
cp .dev.vars.example .dev.vars
```

### 3. Run development server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Build for production

```bash
pnpm build
```

### 5. Deploy to Cloudflare Workers

```bash
pnpm deploy
```

## Project Structure

```
src/
├── lib/
│   ├── auth.ts                 # Better Auth + Paystack plugin config
│   └── auth-client.ts          # Client-side auth with Paystack client
├── routes/
│   ├── __root.tsx              # Root layout
│   ├── index.tsx               # Landing page
│   ├── dashboard.tsx           # Protected dashboard
│   └── billing/
│       └── paystack/
│           └── callback.tsx    # Paystack redirect callback
└── components/
    └── dashboard/
        ├── DashboardContent.tsx   # Dashboard tabs container
        ├── PaymentManager.tsx     # Subscription & billing UI
        ├── TransactionsTable.tsx  # Transaction history
        └── OrganizationManager.tsx # Organization management
```

## Key Implementation Details

### Server Configuration (`src/lib/auth.ts`)

```ts
import { paystack } from "better-auth-paystack";
import { organization, admin } from "better-auth/plugins";

export const auth = betterAuth({
  plugins: [
    organization(),
    admin(),
    paystack({
      paystackClient,
      secretKey: env.PAYSTACK_SECRET_KEY,
      subscription: {
        enabled: true,
        allowedPaymentChannels: ["card"],
        plans: [
          // Paystack-managed plans (uses planCode)
          { name: "starter", planCode: "PLN_xxxxx" },
          { name: "pro", planCode: "PLN_yyyyy" },
          // Locally-defined plans
          {
            name: "team",
            amount: 2500000,
            currency: "NGN",
            interval: "monthly",
          },
        ],
        // Control who can bill to which organization
        authorizeReference: async ({ referenceId, user }) => {
          const membership = await db.query.member.findFirst({
            where: and(eq(member.organizationId, referenceId), eq(member.userId, user.id)),
          });
          return !!membership;
        },
      },
    }),
  ],
});
```

### Client Configuration (`src/lib/auth-client.ts`)

```ts
import { paystackClient } from "better-auth-paystack/client";
import { organizationClient, adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_BETTER_AUTH_URL,
  plugins: [paystackClient({ subscription: true }), organizationClient(), adminClient()],
});
```

### Billing to an Organization

Organization billing requires the signed-in user to be an organization owner/admin unless you provide a custom `subscription.authorizeReference` callback on the server.

```ts
// Initialize a subscription for an organization
const result = await authClient.paystack.initializeTransaction({
  plan: "team",
  callbackURL: `${window.location.origin}/billing/paystack/callback`,
  referenceId: "org_123", // Organization ID
});

if (result.data?.kind === "checkout") {
  window.location.href = result.data.url;
}
```

### Advanced Server Flows

Some plugin capabilities are intentionally server-side and are not triggered from the dashboard UI. In the TanStack example, these are the right primitives to use from server functions, jobs, or admin routes:

```ts
import {
  chargeSubscriptionRenewal,
  syncPaystackPlans,
  syncPaystackProducts,
} from "better-auth-paystack";

// Example: sync your Paystack catalog into Better Auth's local tables
await syncPaystackProducts(ctx, options);
await syncPaystackPlans(ctx, options);

// Example: charge a saved authorization for a recurring renewal
await chargeSubscriptionRenewal(ctx, options, {
  subscriptionId: "sub_123",
});
```

What the dashboard demonstrates:

- checkout redirects for subscriptions and one-time payments
- trial-aware subscription cards and callback messaging
- trial-used messaging before checkout starts
- cancel / restore flows
- billing portal / manage-link flow
- scheduled plan changes
- immediate upgrades for local plans using `prorateAndCharge`
- authenticated admin controls for trusted plan/product sync and manual local renewals

What stays server-owned:

- catalog sync jobs
- recurring renewal charging
- webhook processing and subscription lifecycle hooks
- trial eligibility enforcement and trial start automation

## Environment Variables

| Variable               | Description                                        |
| ---------------------- | -------------------------------------------------- |
| `PAYSTACK_SECRET_KEY`  | Paystack API key; also verifies webhook signatures |
| `BETTER_AUTH_SECRET`   | Secret for Better Auth session encryption          |
| `BETTER_AUTH_URL`      | Server-side base URL                               |
| `VITE_BETTER_AUTH_URL` | Client-side base URL                               |

## Learn More

- [Better Auth Documentation](https://www.better-auth.com/docs)
- [Paystack API Documentation](https://paystack.com/docs/api/)
- [better-auth-paystack](https://github.com/alexasomba/better-auth-paystack)
- [TanStack Start](https://tanstack.com/start)
