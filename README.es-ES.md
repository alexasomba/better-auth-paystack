[English](README.md) · [Español](README.es-ES.md) · [Français](README.fr-FR.md)

# Better Auth Paystack

Acepta pagos únicos y gestiona suscripciones de usuarios u organizaciones con Paystack y Better Auth. Usa los planes recurrentes de Paystack o gestiona las renovaciones, los puestos y el prorrateo desde tu aplicación.

## Instalación

```sh
pnpm add better-auth better-auth-paystack @alexasomba/paystack-node
```

Requiere Node.js 22+, Better Auth `>=1.4.22 <2` y `@alexasomba/paystack-node` `^1.12.1`.

## Configurar Better Auth

Guarda `PAYSTACK_SECRET_KEY` en el entorno del servidor. Registra el plugin con tu adaptador de base de datos y monta el controlador de Better Auth.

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

Genera y aplica el esquema para tu adaptador antes de aceptar pagos. Consulta la [guía de la CLI de Better Auth](https://www.better-auth.com/docs/concepts/cli) y la [guía de migración](skills/paystack-schema-migrations/SKILL.md) si actualizas una instalación anterior.

```ts
import { paystackClient } from "better-auth-paystack/client";
import { createAuthClient } from "better-auth/client";

export const authClient = createAuthClient({ plugins: [paystackClient()] });
```

## Cobrar un pago

Inicia el pago desde una sesión autenticada. El servidor determina el precio en unidades menores de la moneda.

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

Al volver, llama a `authClient.transaction.verify({ reference })`. Entrega la compra desde el servidor cuando el pago confirmado coincida con el pedido, el importe, la moneda y el titular. Usa la referencia como clave de idempotencia.

Registra `https://your-domain.example/api/auth/paystack/webhook` en Paystack para la ruta base predeterminada. Usa `webhook.signingKeys` para asociar los identificadores de clave con sus secretos de firma para `paystack-signature`. Las entregas que solo incluyen la firma heredada `x-paystack-signature` se verifican con `PAYSTACK_SECRET_KEY`. [Configuración y recuperación de pagos (en inglés)](README.md#webhooks-and-payment-recovery)

## Suscripciones y facturación de organizaciones

- Activa `subscription.enabled` y configura `subscription.plans`. Usa `planCode` para planes gestionados por Paystack. Para planes locales, configura importe, moneda e intervalo y omite `planCode`. [Flujos de facturación](skills/paystack-billing-flows/SKILL.md) · [Renovaciones locales](skills/paystack-local-subscriptions/SKILL.md)
- Activa los plugins de organización y `organization.enabled` para facturar a una organización. La gestión está limitada por defecto a propietarios y administradores. [Facturación de organizaciones](skills/paystack-organization-billing/SKILL.md)
- Configura el catálogo, los períodos de prueba y los límites en el servidor. [Catálogo y límites](skills/paystack-catalog-limits/SKILL.md) · [API del cliente](skills/paystack-client-api/SKILL.md) · [Webhooks](skills/paystack-webhooks-events/SKILL.md)

Consulta los [ejemplos de configuración y cambios de plan (en inglés)](README.md#subscriptions-and-organization-billing).

## Proyectos independientes

Crea un proyecto con npm. TanStack Start es la opción predeterminada.

```sh
npm create better-auth-paystack@latest my-app
npm create better-auth-paystack@latest my-next-app -- --template nextjs
npm create better-auth-paystack@latest my-worker -- --template hono
```

Configura el entorno según el README generado y ejecuta `pnpm install --frozen-lockfile` y `pnpm dev`.

También puedes descargar los proyectos de TanStack Start, Next.js y Hono. Cada archivo incluye el lockfile y una plantilla de entorno. Tras extraerlo, sigue las instrucciones del README. [GitHub Releases](https://github.com/alexasomba/better-auth-paystack/releases)

Desde el repositorio, exporta la demo con el paquete publicado o con un tarball local generado mediante `vp pack` y `pnpm pack`.

```sh
pnpm starter:export tanstack /tmp/paystack-starter
pnpm starter:export tanstack /tmp/paystack-local --tarball /path/to/better-auth-paystack.tgz
```

Paystack también incluye archivos para Next.js y Hono. Usa `nextjs` o `hono` como nombre de la demo para exportarlos.

## Demo y habilidades para agentes

Consulta las guías de integración para agentes en inglés de [Next.js App Router](skills/paystack-nextjs/SKILL.md) y [Hono en Cloudflare Workers](skills/paystack-hono/SKILL.md).

La [demo de TanStack Start](examples/tanstack/README.md) incluye configuración, pantallas de facturación y comandos de prueba.

El paquete npm incluye [habilidades para agentes](skills). Con pnpm 12.11 o posterior, ejecuta `pnpm approve` después de instalarlo y aprueba sus habilidades cuando se te solicite. TanStack Intent puede localizar y cargar los mismos archivos.

```sh
pnpm dlx @tanstack/intent list
pnpm dlx @tanstack/intent load better-auth-paystack#better-auth-paystack-setup
```

## Desarrollo

Desde la raíz del repositorio, ejecuta `vp install`, `vp check`, `vp test` y `vp pack`. Consulta la [guía de pruebas](skills/paystack-testing-fixtures/SKILL.md) para comprobar la demo y el paquete.

[Licencia MIT](LICENSE)
