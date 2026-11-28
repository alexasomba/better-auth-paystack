import type { BetterFetchResponse } from "@better-fetch/fetch";
import type { BetterAuthClientPlugin } from "better-auth/client";

import type { paystack as paystackServer } from "./index.ts";
import type {
  PaystackPlan,
  PaystackProduct,
  PaystackTransaction,
  PaystackTransactionResponse,
  Subscription,
  PaystackClientLike,
  AnyPaystackOptions,
  PaystackInitializeResult,
} from "./types.ts";
import { PACKAGE_VERSION } from "./version.ts";

export { parsePaystackMetadata } from "./metadata.ts";
export type { PaystackMetadata } from "./metadata.ts";
export type { PaystackTransaction } from "./types.ts";

type AuthFetch = Parameters<NonNullable<BetterAuthClientPlugin["getActions"]>>[0];
type PaystackFetchOptions = NonNullable<Parameters<AuthFetch>[1]>;

/**
 * Helper type to handle the conditional return type based on 'throw' option.
 */
export type FetchResult<T, O extends PaystackFetchOptions | undefined> = O extends { throw: true }
  ? T
  : BetterFetchResponse<T>;

/**
 * Paystack Client Action Definitions
 */
export interface PaystackActions {
  /**
   * Initialize a transaction.
   */
  initializeTransaction: <O extends PaystackFetchOptions | undefined = undefined>(
    data: Record<string, unknown> & {
      callbackUrl?: string;
      callbackURL?: string;
      product?: string;
      referenceId?: string;
      /** Required to start a trial after the customer has been told about its tokenization charge. */
      confirmTrialTokenizationCharge?: boolean;
    },
    options?: O,
  ) => Promise<FetchResult<PaystackInitializeResult, O>>;
  /**
   * Verify a transaction by reference.
   */
  verifyTransaction: <O extends PaystackFetchOptions | undefined = undefined>(
    data: { reference: string },
    options?: O,
  ) => Promise<
    FetchResult<
      {
        status: string;
        reference: string;
        data: PaystackTransactionResponse;
      },
      O
    >
  >;
  /**
   * List transactions for the current user/reference.
   */
  listTransactions: <O extends PaystackFetchOptions | undefined = undefined>(
    data?: { query?: Record<string, unknown> },
    options?: O,
  ) => Promise<FetchResult<{ transactions: PaystackTransaction[] }, O>>;
  /**
   * List subscriptions for the current user/reference.
   */
  listSubscriptions: <O extends PaystackFetchOptions | undefined = undefined>(
    data?: { query?: Record<string, unknown> },
    options?: O,
  ) => Promise<FetchResult<{ subscriptions: Subscription[] }, O>>;
  /**
   * Get a manage link/billing portal link for a subscription.
   */
  getSubscriptionManageLink: <O extends PaystackFetchOptions | undefined = undefined>(
    data: { subscriptionCode: string },
    options?: O,
  ) => Promise<FetchResult<{ link: string }, O>>;
  /**
   * Get the plugin configuration (plans and products).
   */
  config: () => Promise<BetterFetchResponse<Record<string, unknown>>>;
  /**
   * List available products.
   */
  listProducts: <O extends PaystackFetchOptions | undefined = undefined>(
    options?: O,
  ) => Promise<FetchResult<{ products: PaystackProduct[] }, O>>;
  /**
   * List available plans.
   */
  listPlans: <O extends PaystackFetchOptions | undefined = undefined>(
    options?: O,
  ) => Promise<FetchResult<{ plans: PaystackPlan[] }, O>>;
}

/**
 * Paystack Client Plugin Actions including namespaces
 */
export interface PaystackClientActions extends PaystackActions {
  transaction: {
    initialize: PaystackActions["initializeTransaction"];
    verify: PaystackActions["verifyTransaction"];
    list: PaystackActions["listTransactions"];
  };
  subscription: {
    upgrade: PaystackActions["initializeTransaction"];
    create: PaystackActions["initializeTransaction"];
    cancel: <O extends PaystackFetchOptions | undefined = undefined>(
      data: {
        subscriptionCode: string;
        emailToken?: string;
        atPeriodEnd?: boolean;
      },
      options?: O,
    ) => Promise<FetchResult<{ status: string }, O>>;
    restore: <O extends PaystackFetchOptions | undefined = undefined>(
      data: {
        subscriptionCode: string;
        emailToken?: string;
      },
      options?: O,
    ) => Promise<FetchResult<{ status: string }, O>>;
    list: PaystackActions["listSubscriptions"];
    billingPortal: PaystackActions["getSubscriptionManageLink"];
    manageLink: PaystackActions["getSubscriptionManageLink"];
    /**
     * @deprecated Use `subscription.cancel` instead.
     */
    disable: PaystackClientActions["subscription"]["cancel"];
    /**
     * @deprecated Use `subscription.restore` instead.
     */
    enable: PaystackClientActions["subscription"]["restore"];
  };
  paystack: PaystackClientActions;
}

declare module "better-auth/client" {
  interface BetterAuthClient {
    paystack: PaystackClientActions;
    subscription: PaystackClientActions["subscription"];
    transaction: PaystackClientActions["transaction"];
  }
}

declare module "better-auth" {
  interface BetterAuthClientPlugins {
    paystack: ReturnType<typeof paystackClient>;
  }
}

/**
 * The concrete shape returned by {@link paystackClient}.
 *
 * `id` and `$InferServerPlugin` are deliberately narrower than the
 * `BetterAuthClientPlugin` defaults: Better Auth keys its plugin merge on the *literal*
 * plugin id and reads the server plugin's endpoints off `$InferServerPlugin`. Widening
 * either one (e.g. by annotating this function as returning plain
 * `BetterAuthClientPlugin`) collapses the entire inferred auth client to `never`.
 */
type PaystackClientServerPlugin = Pick<
  ReturnType<typeof paystackServer<PaystackClientLike, AnyPaystackOptions>>,
  "id" | "endpoints" | "schema" | "$ERROR_CODES"
>;

type PaystackClientPluginInstance = Omit<
  BetterAuthClientPlugin,
  "id" | "version" | "$InferServerPlugin" | "getActions"
> & {
  id: "paystack";
  version: typeof PACKAGE_VERSION;
  $InferServerPlugin: PaystackClientServerPlugin;
  getActions: ($fetch: AuthFetch, $store: unknown, options: unknown) => PaystackClientActions;
};

/**
 * Better Auth Paystack Client Plugin
 */
export const paystackClient = <
  O extends {
    subscription?: boolean;
  } = { subscription?: boolean },
>(
  _options?: O,
): PaystackClientPluginInstance => {
  return {
    id: "paystack",
    version: PACKAGE_VERSION,
    $InferServerPlugin: {} as PaystackClientServerPlugin,
    pathMethods: {
      "/paystack/initialize-transaction": "POST",
      "/paystack/verify-transaction": "POST",
      "/paystack/disable-subscription": "POST",
      "/paystack/enable-subscription": "POST",
      "/paystack/create-subscription": "POST",
      "/paystack/upgrade-subscription": "POST",
      "/paystack/cancel-subscription": "POST",
      "/paystack/restore-subscription": "POST",
    },
    getActions: ($fetch): PaystackClientActions => {
      const fetch = $fetch;

      const actions = {
        transaction: {
          initialize: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/initialize-transaction", { method: "POST", body: data, ...options }),
          verify: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/verify-transaction", { method: "POST", body: data, ...options }),
          list: (data?: { query?: Record<string, unknown> }, options?: PaystackFetchOptions) =>
            fetch("/paystack/list-transactions", { method: "GET", query: data?.query, ...options }),
        },
        subscription: {
          upgrade: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/initialize-transaction", { method: "POST", body: data, ...options }),
          create: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/initialize-transaction", { method: "POST", body: data, ...options }),
          cancel: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/disable-subscription", { method: "POST", body: data, ...options }),
          restore: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/enable-subscription", { method: "POST", body: data, ...options }),
          list: (data?: { query?: Record<string, unknown> }, options?: PaystackFetchOptions) =>
            fetch("/paystack/list-subscriptions", {
              method: "GET",
              query: data?.query,
              ...options,
            }),
          billingPortal: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/subscription-manage-link", { method: "GET", query: data, ...options }),
          manageLink: (data: unknown, options?: PaystackFetchOptions) =>
            fetch("/paystack/subscription-manage-link", { method: "GET", query: data, ...options }),
          disable: function (data: unknown, options?: PaystackFetchOptions) {
            return this.cancel(data, options);
          },
          enable: function (data: unknown, options?: PaystackFetchOptions) {
            return this.restore(data, options);
          },
        },
        initializeTransaction: (data: unknown, options?: PaystackFetchOptions) =>
          fetch("/paystack/initialize-transaction", { method: "POST", body: data, ...options }),
        verifyTransaction: (data: unknown, options?: PaystackFetchOptions) =>
          fetch("/paystack/verify-transaction", { method: "POST", body: data, ...options }),
        listTransactions: (
          data?: { query?: Record<string, unknown> },
          options?: PaystackFetchOptions,
        ) =>
          fetch("/paystack/list-transactions", { method: "GET", query: data?.query, ...options }),
        listSubscriptions: (
          data?: { query?: Record<string, unknown> },
          options?: PaystackFetchOptions,
        ) =>
          fetch("/paystack/list-subscriptions", { method: "GET", query: data?.query, ...options }),
        getSubscriptionManageLink: (data: unknown, options?: PaystackFetchOptions) =>
          fetch("/paystack/subscription-manage-link", { method: "GET", query: data, ...options }),
        config: () => fetch("/paystack/config", { method: "GET" }),
        listProducts: (options?: PaystackFetchOptions) =>
          fetch("/paystack/list-products", { method: "GET", ...options }),
        listPlans: (options?: PaystackFetchOptions) =>
          fetch("/paystack/list-plans", { method: "GET", ...options }),
        paystack: {} as unknown,
      } as unknown as PaystackClientActions;

      actions.paystack = actions;

      return actions;
    },
  };
};

export const paystack: typeof paystackClient = paystackClient;
