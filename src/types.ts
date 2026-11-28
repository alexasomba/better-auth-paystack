import type {
  PaystackPaths,
  PaystackResponse,
  PaystackWebhookEvent,
  PaystackClient,
  PaystackCustomerClient,
  PaystackPlanClient,
  PaystackProductClient,
  PaystackSubscriptionClient,
  PaystackTransactionClient,
  TransactionChargeAuthorizationResponseData,
  TransactionVerifyResponseData,
  PlanListResponseData,
  CustomerCreateResponseData,
  SubscriptionListResponseData,
  ProductFetchResponseData,
  components,
} from "@alexasomba/paystack-node";
import type { GenericEndpointContext, InferOptionSchema, Session, User } from "better-auth";
import type { Organization, Member } from "better-auth/plugins/organization";

import type { PaystackPluginSchema } from "./schema.ts";

/**
 * Valid Paystack currencies
 */
export type PaystackCurrency = components["schemas"]["Currency"];
export type PaystackCheckoutChannel =
  | "card"
  | "bank"
  | "ussd"
  | "qr"
  | "mobile_money"
  | "bank_transfer"
  | "eft"
  | "apple_pay";

export type { PaystackPaths, PaystackClient, PaystackResponse };
export type {
  PaystackTransactionClient,
  PaystackCustomerClient,
  PaystackSubscriptionClient,
  PaystackPlanClient,
  PaystackProductClient,
};

/**
 * Standard Better Auth Models
 */
export type { User, Session, Organization, Member };

/**
 * Custom models for Paystack Plugin
 * These align with the database schema in src/schema.ts
 */
export interface PaystackTransaction {
  id: string;
  reference: string;
  paystackId?: string;
  referenceId: string;
  userId: string;
  amount: number;
  currency: string;
  status: string;
  plan?: string | null;
  product?: string | null;
  metadata?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaystackWebhookEventRecord {
  id: string;
  eventId: string;
  eventType: string;
  reference?: string | null;
  payload: string;
  status: string;
  processedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaystackCustomer {
  id: string;
  referenceType: "user" | "organization";
  referenceId: string;
  /** Internal unique key used to enforce referenceType/referenceId uniqueness. */
  referenceKey: string;
  customerCode: string;
  email?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Public credential metadata. Plaintext and encrypted values are intentionally omitted. */
export interface PaystackPaymentCredential {
  id: string;
  subscriptionId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaystackProduct {
  id?: string;
  name: string;
  description?: string;
  price: number;
  currency: string;
  quantity?: number;
  unlimited?: boolean;
  paystackId?: string;
  slug?: string;
  metadata?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface InputPaystackProduct {
  name: string;
  description?: string;
  amount: number;
  currency: string;
}

/**
 * Enhanced Better Auth Models with Paystack Fields
 */
export type PaystackUser = User;
export type PaystackOrganization = Organization;

export interface PaystackPlan {
  id?: string;
  name: string;
  description?: string;
  amount?: number;
  currency?: string;
  interval?: string;
  planCode?: string;
  paystackId?: string;
  seatAmount?: number;
  /**
   * Deprecated legacy alias for `seatAmount`.
   * If used, it must still be a numeric amount in the smallest currency unit.
   */
  seatPriceId?: number | string;
  seatPlanCode?: string;
  invoiceLimit?: number;
  /**
   * Optional subscription group. A reference may hold one active or trialing
   * subscription per normalized group. Omitted values use the legacy default group.
   */
  group?: string;
  freeTrial?: {
    days?: number;
    /** One-time tokenization amount in currency minor units; defaults to Paystack's documented minimum for NGN, GHS, ZAR, KES, and USD. */
    tokenizationCharge?: number;
    onTrialStart?: (subscription: Subscription) => Promise<void>;
    onTrialEnd?: (subscription: Subscription) => Promise<void>;
    onTrialExpired?: (subscription: Subscription) => Promise<void>;
  };
  limits?: Record<string, unknown>;
  features?: string[];
  metadata?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Paystack Webhook Payload structure
 */
export type PaystackWebhookPayload = PaystackWebhookEvent;

/**
 * Paystack SDK Result types
 */
export type PaystackTransactionResponse = TransactionVerifyResponseData;
export type PaystackChargeAuthorizationResponse = TransactionChargeAuthorizationResponseData;
export type PaystackPlanResponse = PlanListResponseData;
export type PaystackCustomerResponse = CustomerCreateResponseData;
export type PaystackSubscriptionResponse = SubscriptionListResponseData;
export type PaystackProductResponse = ProductFetchResponseData;

export type PaystackInitializeResult =
  | {
      kind: "checkout";
      url: string;
      reference: string;
      accessCode: string;
      redirect: true;
      trial?: {
        days: number;
        tokenizationCharge: { amount: number; currency: string };
      };
    }
  | {
      kind: "scheduled";
      status: "success";
      message: string;
      scheduled: true;
    }
  | {
      kind: "prorated";
      status: "success";
      message: string;
      prorated: true;
    };

/** Validated invocation data; credentials and provider responses are deliberately excluded. */
export interface PaystackSubscriptionOperation {
  actor: { id: string };
  referenceId: string;
  kind: "initialize" | "proration-initialize" | "proration-charge" | "local-change" | "schedule";
  subscription: Subscription | null;
  intent: {
    plan: string;
    amount?: number;
    currency?: string;
    interval?: string;
    quantity?: number;
    groupId?: string | null;
    callbackURL?: string;
    trialStart?: Date;
    trialEnd?: Date;
    scheduleAtPeriodEnd?: boolean;
    cancelAtPeriodEnd?: boolean;
  };
}

export type PaystackSubscriptionOperationDecision =
  | { kind: "proceed"; providerReference: string; context?: unknown }
  | { kind: "replay"; result: PaystackInitializeResult }
  | { kind: "block"; message?: string };

export type PaystackSubscriptionOperationPhase = "provider" | "persistence" | "completion";

/** Optional application-owned reservation/recovery boundary. No locks or ledger are provided by the SDK. */
export interface PaystackSubscriptionOperationHooks {
  before: (
    operation: PaystackSubscriptionOperation,
    ctx: GenericEndpointContext,
  ) => Promise<PaystackSubscriptionOperationDecision>;
  after?: (
    operation: PaystackSubscriptionOperation & {
      providerReference: string;
      context?: unknown;
      result: PaystackInitializeResult;
    },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  /** An error after dispatch does not establish that the provider did nothing. */
  onError?: (
    operation: PaystackSubscriptionOperation & {
      providerReference: string;
      context?: unknown;
      phase: PaystackSubscriptionOperationPhase;
      error: unknown;
    },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
}

export interface SubscriptionOptions {
  operationHooks?: PaystackSubscriptionOperationHooks;
  /**
   * Enable subscriptions
   */
  enabled?: boolean;
  /**
   * Plans configuration
   */
  plans: PaystackPlan[] | (() => Promise<PaystackPlan[]>);
  /**
   * Automatically sync quantity from local DB to Paystack (if seats are used)
   */
  autoSyncQuantity?: boolean;
  /**
   * Handling of subscription cancellation
   * @default "at_period_end"
   */
  cancelBehavior?: "at_period_end" | "immediately";
  /**
   * Handlers for subscription events
   */
  onSubscriptionComplete?: (
    data: { event: PaystackWebhookPayload; subscription: Subscription; plan: PaystackPlan },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  onSubscriptionCreated?: (
    data: { event: PaystackWebhookPayload; subscription: Subscription; plan: PaystackPlan },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  onSubscriptionUpdate?: (
    data: { event: PaystackWebhookPayload; subscription: Subscription; plan: PaystackPlan },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  onSubscriptionCancel?: (
    data: { event: PaystackWebhookPayload; subscription: Subscription },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  /**
   * Authorization handler for reference checks
   */
  authorizeReference?: (
    data: { user: User; session: Session; referenceId: string; action: string },
    ctx: GenericEndpointContext,
  ) => Promise<boolean>;
  /**
   * Require email verification before subscription
   */
  requireEmailVerification?: boolean;
  /**
   * Restrict checkout to specific Paystack channels for subscription flows.
   * Use `["card"]` to enforce card-only subscriptions.
   */
  allowedPaymentChannels?: PaystackCheckoutChannel[];
}

export interface PaystackOptions<TPaystackClient extends PaystackClientLike = PaystackClientLike> {
  /**
   * Paystack Secret Key
   */
  secretKey: string;
  /**
   * Key used to encrypt Paystack payment credentials with AES-256-GCM.
   * Recommended for production. `secretKey` is used as a compatibility fallback.
   */
  credentialEncryptionKey?: string;
  /**
   * @deprecated Paystack signs webhooks with `secretKey`; this option is ignored.
   */
  paystackWebhookSecret?: string;
  /**
   * Paystack Client Instance
   * If provided, will be used instead of creating a new one with secretKey
   */
  paystackClient?: TPaystackClient;
  /**
   * Webhook configuration
   */
  webhook?: {
    /** Paystack webhook signing secrets keyed by the provider key ID. */
    signingKeys?: Readonly<Record<string, string>>;
    /**
     * @deprecated Paystack signs webhooks with `secretKey`; this option is ignored.
     */
    secret?: string;
    /**
     * Whether to verify the request origin IP address
     * @default false
     */
    verifyIP?: boolean;
    /**
     * List of trusted IP addresses for webhooks.
     * Defaults to official Paystack IPs if verifyIP is true and this is empty.
     */
    trustedIPs?: string[];
  };
  /**
   * Subscription configuration
   */
  subscription?: SubscriptionOptions;
  /**
   * Billing pattern
   * @default "native"
   */
  billingPattern?: "native" | "local";
  /**
   * Global event handler
   */
  onEvent?: (event: PaystackWebhookEvent) => Promise<void>;
  /**
   * Organization billing configuration
   */
  organization?: {
    enabled?: boolean;
    /**
     * Organization member roles allowed to manage billing when `subscription.authorizeReference`
     * is not provided.
     *
     * @default ["owner", "admin"]
     */
    billingRoles?: string[];
    getCustomerCreateParams?: (
      org: { id: string; name: string; email?: string | null },
      ctx: GenericEndpointContext,
    ) => Promise<Record<string, unknown>>;
    onCustomerCreate?: (
      data: { paystackCustomer: Record<string, unknown>; organization: unknown },
      ctx: GenericEndpointContext,
    ) => Promise<void>;
  };
  /**
   * Products configuration
   */
  products?: {
    products?: PaystackProduct[] | (() => Promise<PaystackProduct[]>);
  };
  createCustomerOnSignUp?: boolean;
  onCustomerCreate?: (
    data: { paystackCustomer: Record<string, unknown>; user: unknown },
    ctx: GenericEndpointContext,
  ) => Promise<void>;
  /**
   * Custom database schema / model names
   */
  schema?: InferOptionSchema<PaystackPluginSchema>;
}

export interface PaystackSubscription {
  id: string;
  userId: string;
  organizationId?: string;
  plan: string;
  referenceId: string;
  customerCode?: string | null;
  subscriptionCode?: string | null;
  transactionReference?: string | null;
  planCode?: string | null;
  pendingPlan?: string | null;
  status: string;
  seats?: number | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelAt?: Date | null;
  canceledAt?: Date | null;
  endedAt?: Date | null;
  billingInterval?: string | null;
  trialStart?: Date | null;
  trialEnd?: Date | null;
  groupId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * @deprecated Use `PaystackSubscription`. These aliases are retained for source
 * compatibility while storage uses provider-local canonical field names.
 */
export type Subscription = PaystackSubscription & {
  /** @deprecated Use `subscriptionCode`. */
  paystackSubscriptionCode?: string | null;
  /** @deprecated Use `customerCode`. */
  paystackCustomerCode?: string | null;
  /** @deprecated Use `planCode`. */
  paystackPlanCode?: string | null;
  /** @deprecated Use `transactionReference`. */
  paystackTransactionReference?: string | null;
};

export interface ChargeRecurringSubscriptionInput {
  subscriptionId: string;
  amount?: number;
}

export interface ChargeRecurringSubscriptionResult {
  status: "success" | "failed";
  data: PaystackChargeAuthorizationResponse;
}

export interface PaystackSyncResult {
  status: "success";
  count: number;
}

export type AnyPaystackOptions = PaystackOptions<PaystackClientLike>;

/**
 * Exact grouped SDK slices used by this plugin.
 * This deliberately matches the official SDK surface instead of a handwritten approximation.
 */
export interface PaystackClientLike {
  transaction: Pick<PaystackTransactionClient, "initialize" | "verify" | "chargeAuthorization">;
  customer: Pick<PaystackCustomerClient, "create" | "update" | "fetch">;
  subscription: Pick<
    PaystackSubscriptionClient,
    "create" | "fetch" | "disable" | "enable" | "manageLink"
  >;
  product: Pick<PaystackProductClient, "fetch" | "list">;
  plan: Pick<PaystackPlanClient, "list" | "create">;
}
