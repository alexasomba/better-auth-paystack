[English](README.md) · [Español](README.es-ES.md) · [Français](README.fr-FR.md)

# Better Auth Paystack

Acceptez des paiements ponctuels et gérez les abonnements d’utilisateurs ou d’organisations avec Paystack et Better Auth. Utilisez les offres récurrentes de Paystack ou gérez les renouvellements, les places et le prorata dans votre application.

## Installation

```sh
pnpm add better-auth better-auth-paystack @alexasomba/paystack-node
```

Utilisez Node.js 22+, Better Auth `>=1.4.22 <2` et `@alexasomba/paystack-node` `^1.12.1`.

## Configurer Better Auth

Placez `PAYSTACK_SECRET_KEY` dans l’environnement du serveur. Enregistrez le plugin avec votre adaptateur de base de données et montez le gestionnaire Better Auth.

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

Générez et appliquez le schéma de votre adaptateur avant d’accepter des paiements. Consultez le [guide de la CLI Better Auth](https://www.better-auth.com/docs/concepts/cli) et le [guide de migration](skills/paystack-schema-migrations/SKILL.md) pour une installation existante.

```ts
import { paystackClient } from "better-auth-paystack/client";
import { createAuthClient } from "better-auth/client";

export const authClient = createAuthClient({ plugins: [paystackClient()] });
```

## Encaisser un paiement

Lancez le paiement dans une session authentifiée. Le serveur détermine le prix en unités monétaires mineures.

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

Au retour, appelez `authClient.transaction.verify({ reference })`. Livrez l’achat côté serveur lorsque le paiement confirmé correspond à la commande, au montant, à la devise et au titulaire. Utilisez la référence comme clé d’idempotence.

Enregistrez `https://your-domain.example/api/auth/paystack/webhook` dans Paystack pour le chemin Better Auth par défaut. Utilisez `webhook.signingKeys` pour associer les identifiants des clés à leurs secrets de signature pour `paystack-signature`. Les notifications portant uniquement l’ancienne signature `x-paystack-signature` sont vérifiées avec `PAYSTACK_SECRET_KEY`. [Configuration et rapprochement des paiements (en anglais)](README.md#webhooks-and-payment-recovery)

## Abonnements et facturation des organisations

- Activez `subscription.enabled` et configurez `subscription.plans`. Utilisez `planCode` pour les offres gérées par Paystack. Pour les offres locales, configurez le montant, la devise et l’intervalle et omettez `planCode`. [Parcours de facturation](skills/paystack-billing-flows/SKILL.md) · [Renouvellements locaux](skills/paystack-local-subscriptions/SKILL.md)
- Activez le plugin d’organisation et `organization.enabled` pour facturer une organisation. Par défaut, les propriétaires et les administrateurs peuvent gérer la facturation. [Facturation des organisations](skills/paystack-organization-billing/SKILL.md)
- Configurez le catalogue, les essais et les limites côté serveur. [Catalogue et limites](skills/paystack-catalog-limits/SKILL.md) · [API cliente](skills/paystack-client-api/SKILL.md) · [Webhooks](skills/paystack-webhooks-events/SKILL.md)

Consultez les [exemples de configuration et de changement d’offre (en anglais)](README.md#subscriptions-and-organization-billing).

## Starters autonomes

Créez un projet avec npm. TanStack Start est le choix par défaut.

```sh
npm create better-auth-paystack@latest my-app
npm create better-auth-paystack@latest my-next-app -- --template nextjs
npm create better-auth-paystack@latest my-worker -- --template hono
```

Configurez l’environnement selon le README généré, puis exécutez `pnpm install --frozen-lockfile` et `pnpm dev`.

Vous pouvez aussi télécharger les starters TanStack Start, Next.js et Hono. Chaque archive contient le fichier de verrouillage et un modèle d’environnement. Suivez les instructions du README après avoir extrait l’archive. [GitHub Releases](https://github.com/alexasomba/better-auth-paystack/releases)

Depuis le dépôt, exportez la démo avec le paquet publié ou une archive locale créée via `vp pack` puis `pnpm pack`.

```sh
pnpm starter:export tanstack /tmp/paystack-starter
pnpm starter:export tanstack /tmp/paystack-local --tarball /path/to/better-auth-paystack.tgz
```

Paystack fournit également des archives Next.js et Hono. Utilisez `nextjs` ou `hono` comme nom de démo pour les exporter.

## Démo et compétences pour agents

Consultez les guides d’intégration pour les agents en anglais de [Next.js App Router](skills/paystack-nextjs/SKILL.md) et de [Hono sur Cloudflare Workers](skills/paystack-hono/SKILL.md).

La [démo TanStack Start](examples/tanstack/README.md) présente la configuration, les écrans de facturation et les commandes de test.

Le paquet npm inclut des [compétences pour agents](skills). Avec pnpm 12.11 ou une version ultérieure, exécutez `pnpm approve` après l’installation et approuvez les compétences proposées. TanStack Intent peut répertorier et charger les mêmes fichiers.

```sh
pnpm dlx @tanstack/intent list
pnpm dlx @tanstack/intent load better-auth-paystack#better-auth-paystack-setup
```

## Développement

Depuis la racine du dépôt, exécutez `vp install`, `vp check`, `vp test` et `vp pack`. Consultez le [guide de test](skills/paystack-testing-fixtures/SKILL.md) pour valider la démo et le paquet.

[Licence MIT](LICENSE)
