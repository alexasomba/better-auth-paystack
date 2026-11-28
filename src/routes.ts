import { randomUUID, createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { components } from "@alexasomba/paystack-node";
import { HIDE_METADATA } from "better-auth";
import type { GenericEndpointContext, StrictEndpoint } from "better-auth";
import {
  APIError,
  getSessionFromCtx,
  type AuthMiddleware,
  originCheckMiddleware,
  sessionMiddleware,
} from "better-auth/api";
import { createAuthEndpoint } from "better-auth/api";
/* oxlint-disable no-restricted-imports */
import { z } from "zod";

import { createBillingStore } from "./billing-store.ts";
import {
  createCheckoutMetadata,
  hasPaystackMetadata,
  parsePaystackMetadata,
  stringifyPaystackMetadata,
} from "./metadata.ts";
import { PAYSTACK_MODELS } from "./models.ts";
import {
  readPaystackPaymentCredentials,
  savePaystackPaymentCredentials,
} from "./payment-credentials.ts";
import { getPaystackOps, unwrapSdkResult } from "./paystack-sdk.ts";
import { reconcilePaystackTransaction } from "./reconciliation.ts";
import { authorizeBillingReference } from "./reference-access.ts";
import { referenceMiddleware } from "./reference-middleware.ts";
import { isTrustedCallbackURL } from "./route-modules/callback-url.ts";
import {
  getConfiguredCatalog,
  listStoredPlans,
  listStoredProducts,
} from "./route-modules/catalog.ts";
import { initializeTransactionBodySchema } from "./route-modules/checkout.ts";
import {
  getAllowedSubscriptionChannels,
  PAYSTACK_ERROR_CODES,
  PAYSTACK_ERROR_MESSAGES,
} from "./route-modules/shared.ts";
import {
  enableDisableBodySchema,
  tryGetEmailTokenFromSubscriptionManageLink,
} from "./route-modules/subscriptions.ts";
import {
  getWebhookClientIP,
  getWebhookHeaders,
  getWebhookRequest,
} from "./route-modules/webhook.ts";
import {
  claimSubscriptionFulfillment,
  deliverTrialStart,
  releaseSubscriptionFulfillment,
} from "./subscription-fulfillment.ts";
import {
  handleProratedUpgrade,
  resolveCheckoutTargetEmail,
  resolveTrialLifecycle,
  scheduleSubscriptionLifecycleChange,
  runSubscriptionOperation,
} from "./subscription-lifecycle.ts";
import type {
  InputPaystackProduct,
  PaystackTransaction,
  AnyPaystackOptions,
  PaystackProduct,
  Subscription,
  Member,
  PaystackPlan,
  PaystackWebhookPayload,
  User,
  PaystackCheckoutChannel,
  PaystackInitializeResult,
} from "./types.ts";
import {
  syncProductQuantityFromPaystack,
  getPlanByName,
  getPlans,
  getProductByName,
  getPlanSeatAmount,
  calculatePlanAmount,
  isLocalSubscriptionCode,
  normalizeSubscriptionGroup,
} from "./utils.ts";

export const paystackWebhook = <P extends string = "/webhook">(
  options: AnyPaystackOptions,
  path: P = "/webhook" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    metadata: {
      openapi: {
        operationId: string;
      };
      scope: "server";
    };
    cloneRequest: true;
    disableBody: true;
  },
  {
    received: boolean;
  }
> => {
  return createAuthEndpoint(
    path,
    {
      method: "POST",
      metadata: {
        ...HIDE_METADATA,
        openapi: {
          operationId: "handlePaystackWebhook",
        },
      },
      cloneRequest: true,
      disableBody: true,
    },
    async (ctx) => {
      const request = getWebhookRequest(ctx as GenericEndpointContext);
      if (request === undefined || request === null) {
        throw new APIError("BAD_REQUEST", {
          message: "Request object is missing from context",
        });
      }
      const rawBody = new Uint8Array(await request.arrayBuffer());
      const payload = new TextDecoder().decode(rawBody);
      const headers = getWebhookHeaders(ctx as GenericEndpointContext);
      const signature = headers?.get("x-paystack-signature");

      if (options.webhook?.verifyIP === true) {
        const trustedIPs = options.webhook.trustedIPs ?? [
          "52.31.139.75",
          "52.49.173.169",
          "52.214.14.220",
        ];
        const clientIP = getWebhookClientIP(ctx as GenericEndpointContext, headers);

        if (
          clientIP !== undefined &&
          clientIP !== null &&
          trustedIPs.includes(clientIP) === false
        ) {
          throw new APIError("UNAUTHORIZED", {
            message: `Forbidden IP: ${clientIP}`,
            status: 401,
          });
        }
      }

      const modernSignature = headers?.get("paystack-signature");
      const signingKeys = options.webhook?.signingKeys ?? {};
      const matches = (digest: Uint8Array, candidate: string) => {
        if (!/^[0-9a-f]{128}$/.test(candidate)) return false;
        const bytes = new Uint8Array(64);
        for (let i = 0; i < bytes.length; i++) {
          bytes[i] = Number.parseInt(candidate.slice(i * 2, i * 2 + 2), 16);
        }
        return timingSafeEqual(digest, bytes);
      };

      if (modernSignature != null) {
        const fields = modernSignature.split(",").map((field) => field.trim());
        const timestamps = fields.filter((field) => field.startsWith("t="));
        const timestamp = timestamps[0]?.slice(2);
        const validTimestamp =
          timestamps.length === 1 &&
          typeof timestamp === "string" &&
          /^[0-9]+$/.test(timestamp) &&
          Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300;
        let verified = false;
        if (validTimestamp) {
          for (const field of fields) {
            const entry = /^v1=(whk_[a-zA-Z0-9]+):([0-9a-f]{128})$/.exec(field);
            if (!entry) continue;
            const [, keyId, candidate] = entry;
            if (!keyId || !candidate || !Object.hasOwn(signingKeys, keyId)) continue;
            const secret = signingKeys[keyId];
            if (secret === undefined || secret === "") continue;
            const digest = createHmac("sha512", secret)
              .update(timestamp + ".")
              .update(rawBody)
              .digest();
            if (matches(digest, candidate)) verified = true;
          }
        }
        if (!verified) {
          throw new APIError("UNAUTHORIZED", { message: "Invalid Paystack webhook signature" });
        }
      } else if (
        signature == null ||
        signature === "" ||
        !matches(createHmac("sha512", options.secretKey).update(rawBody).digest(), signature)
      ) {
        throw new APIError("UNAUTHORIZED", {
          message:
            signature != null && signature !== ""
              ? "Invalid Paystack webhook signature"
              : "Missing x-paystack-signature header",
          status: 401,
        });
      }

      const event = JSON.parse(payload) as PaystackWebhookPayload;
      const eventName = event.event;
      const data = event.data;
      const reference = (data as { reference?: string | null })?.reference;
      const eventId = createHash("sha256").update(rawBody).digest("hex");
      const store = createBillingStore(ctx);
      let claimStatus: string | undefined;
      try {
        let existingEvent = await store.findWebhookEvent(eventId);
        if (existingEvent?.status === "processed") return ctx.json({ received: true });
        if (existingEvent === null) {
          try {
            existingEvent = await store.createWebhookEvent({
              eventId,
              eventType: eventName,
              reference: reference ?? null,
              payload,
              status: "pending",
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          } catch (error) {
            existingEvent = await store.findWebhookEvent(eventId);
            if (!existingEvent) throw error;
          }
        }
        if (existingEvent.status === "processed") return ctx.json({ received: true });
        if (
          existingEvent.status.startsWith("processing:") &&
          new Date(existingEvent.updatedAt).getTime() > Date.now() - 5 * 60_000
        )
          throw new Error("Webhook is already processing; retry later.");
        claimStatus = `processing:${randomUUID()}`;
        const claimed = await ctx.context.adapter.update({
          model: PAYSTACK_MODELS.webhookEvent,
          where: [
            { field: "eventId", value: eventId },
            { field: "status", value: existingEvent.status },
            { field: "updatedAt", value: existingEvent.updatedAt },
          ],
          update: { status: claimStatus, updatedAt: new Date() },
        });
        if (claimed === null) throw new Error("Webhook claim was lost; retry later.");

        // Core Transaction Status Sync (Applies to both one-time and recurring)
        if (eventName === "charge.success") {
          const reference = (data as { reference?: string | null })?.reference;
          const paystackIdRaw = (data as { id?: number | string | null })?.id;
          const paystackId =
            paystackIdRaw !== undefined && paystackIdRaw !== null
              ? String(paystackIdRaw)
              : undefined;

          if (reference !== undefined && reference !== null && reference !== "") {
            try {
              await ctx.context.adapter.update({
                model: "paystackTransaction",
                update: {
                  status: "success",
                  paystackId,
                  updatedAt: new Date(),
                },
                where: [{ field: "reference", value: reference }],
              });
            } catch (e) {
              ctx.context.logger.warn("Failed to update transaction status for charge.success", e);
              throw e;
            }

            if (options.subscription?.enabled === true) {
              const pendingTrial = await ctx.context.adapter.findOne<Subscription>({
                model: PAYSTACK_MODELS.subscription,
                where: [{ field: "transactionReference", value: reference }],
              });
              if (
                pendingTrial !== null &&
                ["incomplete", "trialing"].includes(pendingTrial.status) &&
                pendingTrial.trialStart !== undefined &&
                pendingTrial.trialStart !== null
              ) {
                const trialClaim = await claimSubscriptionFulfillment(
                  ctx,
                  reference,
                  pendingTrial,
                  "trial-start",
                );
                if (trialClaim !== null) {
                  try {
                    const startedTrial =
                      pendingTrial.status === "trialing"
                        ? pendingTrial
                        : await ctx.context.adapter.update<Subscription>({
                            model: PAYSTACK_MODELS.subscription,
                            where: [
                              { field: "id", value: pendingTrial.id },
                              { field: "status", value: "incomplete" },
                              { field: "transactionReference", value: reference },
                            ],
                            update: { status: "trialing", updatedAt: new Date() },
                          });
                    if (startedTrial === null)
                      throw new Error("Trial activation changed concurrently; retry later.");
                    const trialPlan = await getPlanByName(options, pendingTrial.plan);
                    await deliverTrialStart(ctx, trialClaim, startedTrial, trialPlan ?? undefined);
                  } catch (error) {
                    await releaseSubscriptionFulfillment(ctx, trialClaim);
                    throw error;
                  }
                }
              }
            }

            // Sync product quantity from Paystack after successful charge
            try {
              const transaction = await ctx.context.adapter.findOne<PaystackTransaction>({
                model: "paystackTransaction",
                where: [{ field: "reference", value: reference }],
              });
              if (
                transaction !== undefined &&
                transaction !== null &&
                transaction.product !== undefined &&
                transaction.product !== null &&
                transaction.product !== ""
              ) {
                if (options.paystackClient !== undefined && options.paystackClient !== null) {
                  await syncProductQuantityFromPaystack(
                    ctx,
                    transaction.product,
                    options.paystackClient,
                  );
                }
              }
            } catch (e) {
              ctx.context.logger.warn("Failed to sync product quantity", e);
              throw e;
            }
          }
        }

        if ((eventName as string) === "charge.failure") {
          const reference = (data as { reference?: string })?.reference;
          if (reference !== undefined && reference !== null && reference !== "") {
            try {
              await ctx.context.adapter.update({
                model: "paystackTransaction",
                update: {
                  status: "failed",
                  updatedAt: new Date(),
                },
                where: [{ field: "reference", value: reference }],
              });
            } catch (e) {
              ctx.context.logger.warn("Failed to update transaction status for charge.failure", e);
              throw e;
            }
            if (options.subscription?.enabled === true) {
              const pendingTrial = await ctx.context.adapter.findOne<Subscription>({
                model: PAYSTACK_MODELS.subscription,
                where: [{ field: "transactionReference", value: reference }],
              });
              if (
                pendingTrial?.status === "incomplete" &&
                pendingTrial.trialStart !== undefined &&
                pendingTrial.trialStart !== null
              ) {
                const endedAt = new Date();
                await ctx.context.adapter.update({
                  model: PAYSTACK_MODELS.subscription,
                  where: [{ field: "id", value: pendingTrial.id }],
                  update: { status: "canceled", endedAt, updatedAt: endedAt },
                });
              }
            }
          }
        }

        if ((eventName as string) === "invoice.payment_failed") {
          const invoice = data as {
            subscription?: { subscription_code?: string | null };
            subscription_code?: string | null;
          };
          const subscriptionCode =
            invoice.subscription?.subscription_code ?? invoice.subscription_code;
          if (
            subscriptionCode !== null &&
            subscriptionCode !== undefined &&
            subscriptionCode !== ""
          ) {
            const existing = await ctx.context.adapter.findOne<Subscription>({
              model: PAYSTACK_MODELS.subscription,
              where: [{ field: "subscriptionCode", value: subscriptionCode }],
            });
            if (existing && existing.status !== "canceled" && existing.status !== "past_due") {
              const pastDue = { ...existing, status: "past_due", updatedAt: new Date() };
              await ctx.context.adapter.update({
                model: PAYSTACK_MODELS.subscription,
                where: [{ field: "id", value: existing.id }],
                update: { status: pastDue.status, updatedAt: pastDue.updatedAt },
              });
              const plan = await getPlanByName(options, existing.plan);
              if (plan) {
                await options.subscription?.onSubscriptionUpdate?.(
                  { event, subscription: pastDue, plan },
                  ctx as GenericEndpointContext,
                );
              }
            }
          }
        }

        // Best-effort local state sync for subscription lifecycle.
        if (options.subscription?.enabled === true) {
          try {
            if (eventName === "subscription.create") {
              const subscriptionData =
                data as unknown as components["schemas"]["SubscriptionListResponseArray"];
              const subscriptionCode = subscriptionData.subscription_code ?? "";
              const customerCode = (
                subscriptionData.customer as { customer_code?: string | null } | undefined
              )?.customer_code;
              const planCode = (subscriptionData.plan as { plan_code?: string | null } | undefined)
                ?.plan_code;

              const metadataObj = parsePaystackMetadata(
                (subscriptionData as unknown as { metadata?: unknown }).metadata,
              );
              const referenceIdFromMetadata =
                typeof metadataObj.referenceId === "string" ? metadataObj.referenceId : undefined;
              let planNameFromMetadata =
                typeof metadataObj.plan === "string" ? metadataObj.plan : undefined;
              if (typeof planNameFromMetadata === "string") {
                planNameFromMetadata = planNameFromMetadata.toLowerCase();
              }

              const plans = await getPlans(options.subscription);
              const planFromCode =
                planCode !== undefined && planCode !== null && planCode !== ""
                  ? plans.find((p) => p.planCode === planCode)
                  : undefined;
              const groupIdFromMetadata =
                typeof metadataObj.groupId === "string"
                  ? normalizeSubscriptionGroup(metadataObj.groupId)
                  : normalizeSubscriptionGroup(planFromCode?.group);
              const planPart = planFromCode?.name ?? planNameFromMetadata;
              const planName =
                planPart !== undefined && planPart !== null && planPart !== ""
                  ? planPart.toLowerCase()
                  : undefined;

              if (
                subscriptionCode !== undefined &&
                subscriptionCode !== null &&
                subscriptionCode !== ""
              ) {
                const where: { field: string; value: string | number | boolean | null }[] = [];
                if (
                  referenceIdFromMetadata !== undefined &&
                  referenceIdFromMetadata !== null &&
                  referenceIdFromMetadata !== ""
                ) {
                  where.push({ field: "referenceId", value: referenceIdFromMetadata });
                } else if (
                  customerCode !== undefined &&
                  customerCode !== null &&
                  customerCode !== ""
                ) {
                  where.push({ field: "customerCode", value: customerCode });
                }
                if (planName !== undefined && planName !== null && planName !== "") {
                  where.push({ field: "plan", value: planName });
                }

                if (where.length > 0) {
                  const matches = await ctx.context.adapter.findMany<Subscription>({
                    model: PAYSTACK_MODELS.subscription,
                    where: where,
                  });
                  const subscription = matches?.find((candidate) =>
                    candidate.status !== "canceled" &&
                    (candidate.subscriptionCode === subscriptionCode ||
                      candidate.status === "incomplete" ||
                      (candidate.status === "trialing" &&
                        (candidate.subscriptionCode === undefined ||
                          candidate.subscriptionCode === null ||
                          candidate.subscriptionCode === ""))) &&
                    groupIdFromMetadata === null
                      ? candidate.groupId === undefined ||
                        candidate.groupId === null ||
                        candidate.groupId === ""
                      : candidate.groupId === groupIdFromMetadata,
                  );
                  if (subscription !== undefined && subscription !== null) {
                    const plan =
                      planFromCode ??
                      (planName !== undefined && planName !== null && planName !== ""
                        ? await getPlanByName(options, planName)
                        : undefined);
                    const now = new Date();
                    const persistedSubscription: Subscription = {
                      ...subscription,
                      subscriptionCode,
                      status: "active",
                      billingInterval: plan?.interval ?? subscription.billingInterval ?? null,
                      periodEnd:
                        subscriptionData.next_payment_date !== undefined &&
                        subscriptionData.next_payment_date !== null
                          ? new Date(subscriptionData.next_payment_date)
                          : subscription.periodEnd,
                      updatedAt: now,
                    };
                    await ctx.context.adapter.update({
                      model: PAYSTACK_MODELS.subscription,
                      update: {
                        subscriptionCode: persistedSubscription.subscriptionCode,
                        status: persistedSubscription.status,
                        billingInterval: persistedSubscription.billingInterval,
                        periodEnd: persistedSubscription.periodEnd,
                        updatedAt: persistedSubscription.updatedAt,
                      },
                      where: [{ field: "id", value: subscription.id }],
                    });
                    await createBillingStore(ctx).retireCompetingSubscriptions(
                      subscription.referenceId,
                      subscription.groupId ?? null,
                      subscription.id,
                    );

                    if (plan !== undefined && plan !== null) {
                      const callbackData = { event, subscription: persistedSubscription, plan };
                      for (const callback of [
                        options.subscription.onSubscriptionComplete,
                        options.subscription.onSubscriptionCreated,
                        options.subscription.onSubscriptionUpdate,
                      ]) {
                        try {
                          await callback?.(callbackData, ctx as GenericEndpointContext);
                        } catch (error) {
                          ctx.context.logger.error("Paystack subscription callback failed", error);
                          throw error;
                        }
                      }
                      if (subscription.status === "trialing") {
                        try {
                          await plan.freeTrial?.onTrialEnd?.(persistedSubscription);
                        } catch (error) {
                          ctx.context.logger.error("Paystack trial end callback failed", error);
                          throw error;
                        }
                      }
                    }
                  }
                }
              }
            }

            if (eventName === "subscription.disable" || eventName === "subscription.not_renew") {
              const subscriptionData =
                data as unknown as components["schemas"]["SubscriptionListResponseArray"];
              const subscriptionCode = subscriptionData.subscription_code ?? "";
              if (subscriptionCode !== "") {
                const existing = await ctx.context.adapter.findOne<Subscription>({
                  model: PAYSTACK_MODELS.subscription,
                  where: [{ field: "subscriptionCode", value: subscriptionCode }],
                });

                let newStatus = "canceled";
                const nextPaymentDate = subscriptionData.next_payment_date;
                const periodEnd =
                  nextPaymentDate !== undefined &&
                  nextPaymentDate !== null &&
                  nextPaymentDate !== ""
                    ? new Date(nextPaymentDate)
                    : existing?.periodEnd !== undefined && existing.periodEnd !== null
                      ? new Date(existing.periodEnd)
                      : undefined;

                if (periodEnd !== undefined && periodEnd.getTime() > Date.now()) {
                  newStatus = "active";
                }

                const now = new Date();
                const persistedSubscription =
                  existing === null || existing === undefined
                    ? undefined
                    : ({
                        ...existing,
                        status: newStatus,
                        cancelAtPeriodEnd: newStatus === "active",
                        cancelAt: newStatus === "active" ? (periodEnd ?? null) : null,
                        canceledAt: now,
                        endedAt: newStatus === "canceled" ? now : null,
                        ...(periodEnd ? { periodEnd } : {}),
                        updatedAt: now,
                      } as Subscription);
                await ctx.context.adapter.update({
                  model: PAYSTACK_MODELS.subscription,
                  update: {
                    status: newStatus,
                    cancelAtPeriodEnd: newStatus === "active",
                    cancelAt: newStatus === "active" ? (periodEnd ?? null) : null,
                    canceledAt: now,
                    endedAt: newStatus === "canceled" ? now : null,
                    ...(periodEnd ? { periodEnd } : {}),
                    updatedAt: now,
                  },
                  where: [{ field: "subscriptionCode", value: subscriptionCode }],
                });

                if (persistedSubscription !== undefined) {
                  try {
                    await options.subscription.onSubscriptionCancel?.(
                      { event, subscription: persistedSubscription },
                      ctx as GenericEndpointContext,
                    );
                  } catch (error) {
                    ctx.context.logger.error("Paystack subscription cancel callback failed", error);
                  }
                  const plan = await getPlanByName(options, persistedSubscription.plan);
                  if (plan !== undefined && plan !== null) {
                    try {
                      await options.subscription.onSubscriptionUpdate?.(
                        { event, subscription: persistedSubscription, plan },
                        ctx as GenericEndpointContext,
                      );
                    } catch (error) {
                      ctx.context.logger.error(
                        "Paystack subscription update callback failed",
                        error,
                      );
                    }
                    if (existing?.status === "trialing" && newStatus === "canceled") {
                      try {
                        await plan.freeTrial?.onTrialExpired?.(persistedSubscription);
                      } catch (error) {
                        ctx.context.logger.error("Paystack trial expiry callback failed", error);
                      }
                    }
                  }
                }
              }
            }

            // Handle plan changes on renewal
            if (eventName === "charge.success" || eventName === "invoice.update") {
              const subData = (data as { subscription?: { subscription_code?: string | null } })
                ?.subscription;
              const subscriptionCodeRaw =
                subData?.subscription_code ??
                (data as { subscription_code?: string | null })?.subscription_code;
              const subscriptionCode =
                subscriptionCodeRaw !== undefined &&
                subscriptionCodeRaw !== null &&
                subscriptionCodeRaw !== ""
                  ? subscriptionCodeRaw
                  : undefined;

              if (subscriptionCode !== undefined) {
                const existingSub = await ctx.context.adapter.findOne<Subscription>({
                  model: PAYSTACK_MODELS.subscription,
                  where: [{ field: "subscriptionCode", value: subscriptionCode }],
                });

                if (existingSub?.status === "past_due") {
                  const recovered = { ...existingSub, status: "active", updatedAt: new Date() };
                  await ctx.context.adapter.update({
                    model: PAYSTACK_MODELS.subscription,
                    update: { status: recovered.status, updatedAt: recovered.updatedAt },
                    where: [{ field: "id", value: existingSub.id }],
                  });
                  const plan = await getPlanByName(options, existingSub.plan);
                  if (plan) {
                    await options.subscription.onSubscriptionUpdate?.(
                      { event, subscription: recovered, plan },
                      ctx as GenericEndpointContext,
                    );
                  }
                }

                if (
                  existingSub !== undefined &&
                  existingSub !== null &&
                  existingSub.pendingPlan !== undefined &&
                  existingSub.pendingPlan !== null &&
                  existingSub.pendingPlan !== ""
                ) {
                  await ctx.context.adapter.update({
                    model: PAYSTACK_MODELS.subscription,
                    update: {
                      plan: existingSub.pendingPlan,
                      pendingPlan: null,
                      updatedAt: new Date(),
                    },
                    where: [{ field: "id", value: existingSub.id }],
                  });
                }
              }
            }
          } catch (_e: unknown) {
            ctx.context.logger.error("Failed to sync Paystack webhook event", _e);
            throw _e;
          }
        }

        await options.onEvent?.(event);
        const completed = await ctx.context.adapter.update({
          model: PAYSTACK_MODELS.webhookEvent,
          where: [
            { field: "eventId", value: eventId },
            { field: "status", value: claimStatus },
          ],
          update: { status: "processed", processedAt: new Date(), updatedAt: new Date() },
        });
        if (completed === null) throw new Error("Webhook processing lease was lost.");
        return ctx.json({ received: true });
      } catch (error) {
        if (claimStatus !== undefined)
          await ctx.context.adapter.update({
            model: PAYSTACK_MODELS.webhookEvent,
            where: [
              { field: "eventId", value: eventId },
              { field: "status", value: claimStatus },
            ],
            update: { status: "pending", updatedAt: new Date() },
          });
        ctx.context.logger.error(
          "Paystack webhook processing failed; delivery must be retried",
          error,
        );
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "Webhook processing failed; retry delivery.",
        });
      }
    },
  );
};

export const initializeTransaction = <P extends string = "/initialize-transaction">(
  options: AnyPaystackOptions,
  path: P = "/initialize-transaction" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        plan: z.ZodOptional<z.ZodString>;
        product: z.ZodOptional<z.ZodString>;
        amount: z.ZodOptional<z.ZodNumber>;
        currency: z.ZodOptional<z.ZodString>;
        email: z.ZodOptional<z.ZodString>;
        metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionId: z.ZodOptional<z.ZodString>;
        callbackURL: z.ZodOptional<z.ZodString>;
        quantity: z.ZodOptional<z.ZodNumber>;
        scheduleAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        cancelAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        prorateAndCharge: z.ZodOptional<z.ZodBoolean>;
        confirmTrialTokenizationCharge: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  PaystackInitializeResult | undefined
> => {
  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "initialize-transaction"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    {
      method: "POST",
      body: initializeTransactionBodySchema,
      use: useMiddlewares,
    },
    async (ctx) => {
      const paystack = getPaystackOps(options.paystackClient);
      const {
        plan: planName,
        product: productName,
        amount: bodyAmount,
        currency,
        email,
        metadata: extraMetadata,
        callbackURL,
        quantity,
        scheduleAtPeriodEnd,
        cancelAtPeriodEnd,
        prorateAndCharge,
        subscriptionId,
        confirmTrialTokenizationCharge,
      } = ctx.body;

      // 1. Validate Callback URL validation (same as before)
      if (callbackURL !== undefined && callbackURL !== null && callbackURL !== "") {
        const baseUrl =
          ((ctx.context as Record<string, unknown>)?.baseURL as string | undefined) ??
          (ctx.request as unknown as { url?: string })?.url ??
          "";
        if (!isTrustedCallbackURL(callbackURL, baseUrl)) {
          throw new APIError("FORBIDDEN", {
            message: "callbackURL is not a trusted origin.",
            status: 403,
          });
        }
      }

      // 2. Get User & Session
      const session = await getSessionFromCtx(ctx);
      if (session === undefined || session === null) throw new APIError("UNAUTHORIZED");
      const user = session.user;

      // 3. Email Verification Check (only if subscription options enforce it)
      if (
        subscriptionOptions?.enabled === true &&
        subscriptionOptions.requireEmailVerification === true &&
        user.emailVerified !== true
      ) {
        throw new APIError("BAD_REQUEST", {
          code: "EMAIL_VERIFICATION_REQUIRED",
          message: PAYSTACK_ERROR_MESSAGES.EMAIL_VERIFICATION_REQUIRED,
        });
      }

      // 4. Determine Payment Mode: Subscription (Plan) vs Product vs One-Time (Amount)
      let plan: PaystackPlan | undefined;
      let product: PaystackProduct | InputPaystackProduct | undefined;

      if (planName !== undefined && planName !== null && planName !== "") {
        if (subscriptionOptions?.enabled !== true) {
          throw new APIError("BAD_REQUEST", { message: "Subscriptions are not enabled." });
        }
        plan = (await getPlanByName(options, planName)) ?? undefined;
        if (plan === undefined || plan === null) {
          try {
            // Fallback: Check database for synced plans when that model exists.
            const nativePlan = await ctx.context.adapter.findOne<PaystackPlan>({
              model: "paystackPlan",
              where: [{ field: "name", value: planName }],
            });
            if (nativePlan !== undefined && nativePlan !== null) {
              plan = nativePlan;
            } else {
              const nativePlanByCode = await ctx.context.adapter.findOne<PaystackPlan>({
                model: "paystackPlan",
                where: [{ field: "planCode", value: planName }],
              });
              plan = nativePlanByCode ?? undefined;
            }
          } catch {
            plan = undefined;
          }
        }
        if (plan === undefined || plan === null) {
          throw new APIError("BAD_REQUEST", {
            code: "SUBSCRIPTION_PLAN_NOT_FOUND",
            message: PAYSTACK_ERROR_MESSAGES.SUBSCRIPTION_PLAN_NOT_FOUND,
            status: 400,
          });
        }
      } else if (productName !== undefined && productName !== null && productName !== "") {
        if (typeof productName === "string") {
          product = (await getProductByName(options, productName)) ?? undefined;
          // Fallback: Check database for synced products
          product ??=
            (await ctx.context.adapter.findOne<PaystackProduct>({
              model: "paystackProduct",
              where: [{ field: "name", value: productName }],
            })) ?? undefined;
        }
        if (product === undefined || product === null) {
          throw new APIError("BAD_REQUEST", {
            message: `Product '${productName}' not found.`,
            status: 400,
          });
        }
      } else if (bodyAmount === undefined || bodyAmount === null) {
        throw new APIError("BAD_REQUEST", {
          message: "Either 'plan', 'product', or 'amount' is required to initialize a transaction.",
          status: 400,
        });
      }

      let amount =
        plan !== undefined
          ? plan.amount
          : product
            ? ((product as PaystackProduct).price ?? (product as InputPaystackProduct).amount)
            : bodyAmount;
      const finalCurrency =
        plan !== undefined || product
          ? ((product as PaystackProduct)?.currency ??
            (product as InputPaystackProduct)?.currency ??
            plan?.currency ??
            "NGN")
          : (currency ?? "NGN");

      const referenceIdFromCtx = (ctx.context as Record<string, unknown>).referenceId as
        | string
        | undefined;
      const referenceId =
        ctx.body.referenceId ?? referenceIdFromCtx ?? (session.user as { id: string }).id;
      const groupId = normalizeSubscriptionGroup(plan?.group);
      if (subscriptionId !== undefined) {
        const selectedSubscription =
          await createBillingStore(ctx).findSubscriptionById(subscriptionId);
        if (
          selectedSubscription === null ||
          selectedSubscription.referenceId !== referenceId ||
          normalizeSubscriptionGroup(selectedSubscription.groupId) !== groupId
        ) {
          throw new APIError("BAD_REQUEST", {
            message: "Subscription does not belong to the authorized reference and plan group.",
          });
        }
      }

      const scheduledChange = await scheduleSubscriptionLifecycleChange(
        ctx,
        {
          userId: user.id,
          referenceId,
          subscriptionId,
          plan,
          scheduleAtPeriodEnd,
          cancelAtPeriodEnd,
        },
        options,
      );
      if (scheduledChange !== null) {
        return ctx.json(scheduledChange);
      }

      let validatedQuantity = quantity ?? 1;
      if (product && amount !== undefined) amount *= quantity ?? 1;
      if (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0))
        throw new APIError("BAD_REQUEST", {
          message: "Catalog amount must be a positive safe integer.",
        });

      // Calculate final amount considering seats if applicable
      if (plan !== undefined) {
        try {
          if (getPlanSeatAmount(plan) !== undefined) {
            const members = await ctx.context.adapter.findMany<Member>({
              model: "member",
              where: [{ field: "organizationId", value: referenceId }],
            });
            const seatCount = members.length > 0 ? members.length : 1;
            const quantityToUse = quantity ?? seatCount;
            validatedQuantity = quantityToUse;
            amount = calculatePlanAmount(plan, quantityToUse);
          }
        } catch (error: unknown) {
          throw new APIError("BAD_REQUEST", {
            message:
              error instanceof Error ? error.message : "Invalid seat configuration for plan.",
          });
        }
      }

      let url: string | undefined;
      let reference: string | undefined;
      let accessCode: string | undefined;

      const trial = await resolveTrialLifecycle(ctx, { referenceId, plan });
      const { trialStart, trialEnd } = trial;
      const trialTokenizationCharge = trial.granted
        ? getTrialTokenizationCharge(plan, finalCurrency)
        : undefined;
      if (trial.granted && confirmTrialTokenizationCharge !== true) {
        throw new APIError("BAD_REQUEST", {
          code: "TRIAL_TOKENIZATION_CHARGE_CONFIRMATION_REQUIRED",
          message: `This Paystack trial requires a one-time tokenization charge of ${trialTokenizationCharge} minor units in ${finalCurrency}. Tell the customer the exact charge and retry with confirmTrialTokenizationCharge: true after they accept it.`,
        });
      }

      const normalizeInitializationError = (error: unknown): APIError => {
        ctx.context.logger.error("Failed to initialize Paystack transaction", error);
        return new APIError("BAD_REQUEST", {
          code: "FAILED_TO_INITIALIZE_TRANSACTION",
          message:
            error instanceof Error
              ? error.message
              : PAYSTACK_ERROR_MESSAGES.FAILED_TO_INITIALIZE_TRANSACTION,
        });
      };
      const prepared = await (async () => {
        const targetEmail = await resolveCheckoutTargetEmail(ctx, options, {
          email,
          referenceId,
          user: user as User,
        });

        const allowedSubscriptionChannels = plan
          ? getAllowedSubscriptionChannels(options)
          : undefined;

        // Construct Metadata
        const metadata = stringifyPaystackMetadata(
          createCheckoutMetadata({
            referenceId,
            userId: user.id,
            plan: plan !== undefined ? plan.name.toLowerCase() : undefined,
            groupId,
            product: product !== undefined ? product.name.toLowerCase() : undefined,
            extra: extraMetadata,
            trial: {
              isTrial: trialStart !== undefined,
              requested: trial.requested,
              granted: trial.granted,
              deniedReason: trial.deniedReason,
              endsAt: trialEnd,
            },
          }),
        );

        const initBody: {
          email: string;
          callback_url?: string;
          metadata?: string;
          currency: string;
          quantity?: number;
          amount?: number;
          plan?: string;
          channels?: PaystackCheckoutChannel[];
          [key: string]: unknown;
        } = {
          email: targetEmail,
          callback_url: callbackURL ?? undefined,
          metadata,
          // If plan/product exists, use its currency; otherwise fallback to provided or default
          currency: finalCurrency,
          quantity,
        };

        if (allowedSubscriptionChannels !== undefined) {
          initBody.channels = allowedSubscriptionChannels;
        }

        // Handle prorateAndCharge for existing active subscriptions
        if (plan !== undefined && prorateAndCharge === true) {
          const proration = await handleProratedUpgrade(ctx, options, {
            plan,
            referenceId,
            subscriptionId,
            quantity,
            targetEmail,
            userId: user.id,
            finalCurrency,
            callbackURL,
            allowedSubscriptionChannels,
          });

          if (proration?.kind === "checkout") {
            return {
              earlyResult: {
                kind: "checkout",
                url: proration.url ?? "",
                reference: proration.reference ?? "",
                accessCode: proration.accessCode ?? "",
                redirect: proration.redirect,
              } satisfies PaystackInitializeResult,
            };
          }

          if (proration?.kind === "prorated") {
            return {
              earlyResult: {
                kind: "prorated",
                status: proration.status,
                message: proration.message,
                prorated: proration.prorated,
              } satisfies PaystackInitializeResult,
            };
          }
        }

        if (plan !== undefined) {
          // Subscription Flow
          if (trialStart !== undefined) {
            // Paystack requires a small paid transaction to tokenize authorization before a local trial.
            initBody.amount = trialTokenizationCharge;
          } else {
            // Standard Flow
            initBody.plan = plan.planCode;
            // SDK might use different field names, but keeping DX consistency
            (initBody as Record<string, unknown>).invoice_limit = plan.invoiceLimit;

            let finalAmount: number;
            if (amount !== undefined && amount !== null) {
              finalAmount = amount;
              initBody.quantity = 1;
            } else {
              finalAmount = (plan.amount ?? 0) * (quantity ?? 1);
            }
            initBody.amount = Math.max(Math.round(finalAmount), 5000);
          }
        } else {
          // One-Time Payment Flow
          if (amount === undefined || amount === null)
            throw new APIError("BAD_REQUEST", {
              message: "Amount is required for one-time payments",
            });
          initBody.amount = Math.round(amount);
        }

        return { initBody };
      })().catch((error: unknown) => {
        if (options.subscription?.operationHooks === undefined)
          throw normalizeInitializationError(error);
        throw error;
      });
      if (prepared.earlyResult !== undefined) return ctx.json(prepared.earlyResult);
      const initBody = prepared.initBody;
      const operation =
        plan !== undefined && options.subscription?.operationHooks !== undefined
          ? {
              actor: { id: user.id },
              referenceId,
              kind: "initialize" as const,
              subscription:
                subscriptionId !== undefined
                  ? await createBillingStore(ctx).findSubscriptionById(subscriptionId)
                  : await createBillingStore(ctx).findCurrentSubscription(referenceId, groupId),
              intent: {
                plan: plan.name.toLowerCase(),
                amount: initBody.amount,
                currency: finalCurrency,
                interval: plan.interval,
                quantity: validatedQuantity,
                groupId,
                callbackURL,
                trialStart,
                trialEnd,
              },
            }
          : undefined;
      const execute = async (
        providerReference: string | undefined,
        setPhase: (phase: "provider" | "persistence" | "completion") => void,
      ): Promise<PaystackInitializeResult> => {
        if (providerReference !== undefined) initBody.reference = providerReference;
        try {
          const initRaw = await paystack?.transaction?.initialize({
            body: initBody as components["schemas"]["TransactionInitialize"],
          });
          const sdkRes =
            unwrapSdkResult<components["schemas"]["TransactionInitializeResponse"]["data"]>(
              initRaw,
            );

          if (providerReference !== undefined && sdkRes?.reference !== providerReference) {
            throw new APIError("BAD_REQUEST", {
              message: "Provider reference does not match reserved operation.",
            });
          }
          url = sdkRes?.authorization_url;
          reference = sdkRes?.reference;
          accessCode = sdkRes?.access_code;
        } catch (error: unknown) {
          throw normalizeInitializationError(error);
        }
        setPhase("persistence");
        // 6. Record Transaction & Subscription
        await ctx.context.adapter.create({
          model: PAYSTACK_MODELS.transaction,
          data: {
            reference: reference ?? "",
            referenceId,
            userId: user.id,
            amount: initBody.amount ?? 0,
            currency: finalCurrency,
            status: "pending",
            plan: plan !== undefined ? plan.name.toLowerCase() : undefined,
            product: product !== undefined ? product.name.toLowerCase() : undefined,
            metadata: hasPaystackMetadata(extraMetadata)
              ? stringifyPaystackMetadata(extraMetadata)
              : undefined,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        });

        if (plan !== undefined) {
          const store = createBillingStore(ctx);
          const customer = await store.findCustomerByReference(
            referenceId === user.id ? "user" : "organization",
            referenceId,
          );
          let customerCode = customer?.customerCode;
          if (customerCode === undefined) {
            try {
              const legacy = await ctx.context.adapter.findOne<{
                paystackCustomerCode?: string | null;
              }>({
                model: referenceId === user.id ? "user" : "organization",
                where: [{ field: "id", value: referenceId }],
                select: ["paystackCustomerCode"],
              });
              customerCode = legacy?.paystackCustomerCode ?? undefined;
              if (customerCode !== undefined && customerCode !== null && customerCode !== "") {
                await store.saveCustomer(
                  referenceId === user.id ? "user" : "organization",
                  referenceId,
                  customerCode,
                );
              }
            } catch {
              // Legacy customer columns are optional after the migration.
            }
          }

          await ctx.context.adapter.create<Subscription>({
            model: PAYSTACK_MODELS.subscription,
            data: {
              plan: plan.name.toLowerCase(),
              groupId,
              referenceId,
              userId: user.id,
              customerCode,
              subscriptionCode: undefined,
              planCode: plan.planCode,
              transactionReference: reference ?? "",
              // Access remains incomplete until the tokenization charge succeeds.
              status: "incomplete",
              billingInterval: plan.interval ?? null,
              seats: quantity ?? 1,
              periodStart: new Date(),
              periodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Default 30 days
              cancelAtPeriodEnd: false,
              trialStart,
              trialEnd,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          });
        }

        return ctx.json({
          kind: "checkout",
          url: url ?? "",
          reference: reference ?? "",
          accessCode: accessCode ?? "",
          redirect: true,
          ...(trial.granted && trialTokenizationCharge !== undefined
            ? {
                trial: {
                  days: trial.requestedDays,
                  tokenizationCharge: { amount: trialTokenizationCharge, currency: finalCurrency },
                },
              }
            : {}),
        } satisfies PaystackInitializeResult);
      };
      return operation !== undefined
        ? runSubscriptionOperation(ctx, options, operation, execute)
        : execute(undefined, () => undefined);
    },
  );
};

function getTrialTokenizationCharge(plan: PaystackPlan | undefined, currency: string): number {
  const configured = plan?.freeTrial?.tokenizationCharge;
  if (configured !== undefined) {
    if (!Number.isSafeInteger(configured) || configured <= 0) {
      throw new APIError("BAD_REQUEST", {
        code: "INVALID_TRIAL_TOKENIZATION_CHARGE",
        message: "freeTrial.tokenizationCharge must be a positive safe integer in minor units.",
      });
    }
    return configured;
  }
  const documentedMinimums: Record<string, number> = {
    NGN: 5_000,
    GHS: 10,
    ZAR: 100,
    KES: 300,
    USD: 200,
  };
  const amount = documentedMinimums[currency.toUpperCase()];
  if (amount === undefined) {
    throw new APIError("BAD_REQUEST", {
      code: "TRIAL_TOKENIZATION_CHARGE_REQUIRED",
      message: `Configure freeTrial.tokenizationCharge in minor units for ${currency}.`,
    });
  }
  return amount;
}

// Aliases for Client DX Parity
export const createSubscription = <P extends string = "/create-subscription">(
  options: AnyPaystackOptions,
  path: P = "/create-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        plan: z.ZodOptional<z.ZodString>;
        product: z.ZodOptional<z.ZodString>;
        amount: z.ZodOptional<z.ZodNumber>;
        currency: z.ZodOptional<z.ZodString>;
        email: z.ZodOptional<z.ZodString>;
        metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionId: z.ZodOptional<z.ZodString>;
        callbackURL: z.ZodOptional<z.ZodString>;
        quantity: z.ZodOptional<z.ZodNumber>;
        scheduleAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        cancelAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        prorateAndCharge: z.ZodOptional<z.ZodBoolean>;
        confirmTrialTokenizationCharge: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  PaystackInitializeResult | undefined
> => initializeTransaction(options, path);

export const upgradeSubscription = <P extends string = "/upgrade-subscription">(
  options: AnyPaystackOptions,
  path: P = "/upgrade-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        plan: z.ZodOptional<z.ZodString>;
        product: z.ZodOptional<z.ZodString>;
        amount: z.ZodOptional<z.ZodNumber>;
        currency: z.ZodOptional<z.ZodString>;
        email: z.ZodOptional<z.ZodString>;
        metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionId: z.ZodOptional<z.ZodString>;
        callbackURL: z.ZodOptional<z.ZodString>;
        quantity: z.ZodOptional<z.ZodNumber>;
        scheduleAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        cancelAtPeriodEnd: z.ZodOptional<z.ZodBoolean>;
        prorateAndCharge: z.ZodOptional<z.ZodBoolean>;
        confirmTrialTokenizationCharge: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  PaystackInitializeResult | undefined
> => initializeTransaction(options, path);

export const cancelSubscription = <P extends string = "/cancel-subscription">(
  options: AnyPaystackOptions,
  path: P = "/cancel-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionCode: z.ZodString;
        emailToken: z.ZodOptional<z.ZodString>;
        atPeriodEnd: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    status: string;
  }
> => disablePaystackSubscription(options, path);

export const restoreSubscription = <P extends string = "/restore-subscription">(
  options: AnyPaystackOptions,
  path: P = "/restore-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionCode: z.ZodString;
        emailToken: z.ZodOptional<z.ZodString>;
        atPeriodEnd: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    status: string;
  }
> => enablePaystackSubscription(options, path);

export const verifyTransaction = <P extends string = "/verify-transaction">(
  options: AnyPaystackOptions,
  path: P = "/verify-transaction" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        reference: z.ZodString;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    status: string;
    reference: string;
    data: {
      id: number;
      domain: string;
      status: string;
      reference: string;
      receipt_number: string | null;
      amount: number;
      message: string | null;
      gateway_response: string;
      channel: string;
      currency: string;
      ip_address: string | null;
      metadata: (string | Record<string, never> | number) | null;
      log: {
        start_time: number;
        time_spent: number;
        attempts: number;
        errors: number;
        success: boolean;
        mobile: boolean;
        input: unknown[];
        history: {
          type: string;
          message: string;
          time: number;
        }[];
      } | null;
      fees: number | null;
      fees_split: unknown;
      authorization: {
        authorization_code?: string;
        bin?: string | null;
        last4?: string;
        exp_month?: string;
        exp_year?: string;
        channel?: string;
        card_type?: string;
        bank?: string;
        country_code?: string;
        brand?: string;
        reusable?: boolean;
        signature?: string;
        account_name?: string | null;
        receiver_bank_account_number?: string | null;
        receiver_bank?: string | null;
      };
      customer: {
        id: number;
        first_name: string | null;
        last_name: string | null;
        email: string;
        customer_code: string;
        phone: string | null;
        metadata: Record<string, never> | null;
        risk_action: string;
        international_format_phone?: string | null;
      };
      plan: (string | Record<string, never>) | null;
      split: Record<string, never> | null;
      order_id: unknown;
      paidAt: string | null;
      createdAt: string;
      requested_amount: number;
      pos_transaction_data: unknown;
      source: unknown;
      fees_breakdown: unknown;
      connect: unknown;
      transaction_date: string;
      plan_object: {
        id?: number;
        name?: string;
        plan_code?: string;
        description?: unknown;
        amount?: number;
        interval?: string;
        send_invoices?: boolean;
        send_sms?: boolean;
        currency?: string;
      };
      subaccount: Record<string, never> | null;
    };
  }
> => {
  const verifyBodySchema = z.object({
    reference: z.string(),
  });

  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "verify-transaction"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    {
      method: "POST",
      body: verifyBodySchema,
      use: useMiddlewares,
    },
    async (ctx) => {
      const session = await getSessionFromCtx(ctx);
      const result = await reconcilePaystackTransaction(ctx as GenericEndpointContext, options, {
        reference: ctx.body.reference,
        source: "browser",
        actor:
          session !== undefined && session !== null
            ? {
                user: session.user as User,
                session: session.session,
              }
            : undefined,
        throwOnError: true,
      });

      if (!result.ok || result.data === null) {
        throw new APIError("BAD_REQUEST", {
          code: result.error?.code ?? "FAILED_TO_VERIFY_TRANSACTION",
          message: result.error?.message ?? PAYSTACK_ERROR_MESSAGES.FAILED_TO_VERIFY_TRANSACTION,
          status: result.error?.status,
        });
      }

      return ctx.json({
        status: result.status,
        reference: result.reference,
        data: result.data,
      });
    },
  );
};

export const listSubscriptions = <P extends string = "/list-subscriptions">(
  options: AnyPaystackOptions,
  path: P = "/list-subscriptions" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    query: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    subscriptions: Subscription[];
  }
> => {
  const listQuerySchema = z.object({
    referenceId: z.string().optional(),
  });

  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "list-subscriptions"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    {
      method: "GET",
      query: listQuerySchema,
      use: useMiddlewares,
    },
    async (ctx) => {
      if (subscriptionOptions?.enabled !== true) {
        throw new APIError("BAD_REQUEST", {
          message: "Subscriptions are not enabled in the Paystack options.",
        });
      }
      const session = await getSessionFromCtx(ctx);
      if (session === undefined || session === null) throw new APIError("UNAUTHORIZED");
      const store = createBillingStore(ctx);
      const referenceIdPart = (ctx.context as Record<string, unknown>).referenceId as
        | string
        | undefined;
      const queryRefId =
        ctx.query?.referenceId ??
        (typeof ctx.request?.url === "string"
          ? (new URL(ctx.request.url).searchParams.get("referenceId") ?? undefined)
          : undefined);
      const userId = (session.user as { id: string }).id;
      if (queryRefId !== undefined && queryRefId !== userId && referenceIdPart !== queryRefId) {
        await authorizeBillingReference(ctx, options, {
          user: session.user as User,
          session: session.session,
          referenceId: queryRefId,
          action: "list-subscriptions",
        });
      }
      const referenceId = queryRefId ?? referenceIdPart ?? userId;
      const res = await store.findSubscriptionsByReference(referenceId);
      return ctx.json({ subscriptions: res });
    },
  );
};

export const listTransactions = <P extends string = "/list-transactions">(
  options: AnyPaystackOptions,
  path: P = "/list-transactions" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    query: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    transactions: PaystackTransaction[];
  }
> => {
  const listQuerySchema = z.object({
    referenceId: z.string().optional(),
  });

  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "list-transactions"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    {
      method: "GET",
      query: listQuerySchema,
      use: useMiddlewares,
    },
    async (ctx) => {
      const session = await getSessionFromCtx(ctx);
      if (session === undefined || session === null) throw new APIError("UNAUTHORIZED");
      const store = createBillingStore(ctx);
      const referenceIdPart = (ctx.context as Record<string, unknown>).referenceId as
        | string
        | undefined;
      const queryRefId =
        ctx.query?.referenceId ??
        (typeof ctx.request?.url === "string"
          ? (new URL(ctx.request.url).searchParams.get("referenceId") ?? undefined)
          : undefined);
      const userId = (session.user as { id: string }).id;
      if (queryRefId !== undefined && queryRefId !== userId && referenceIdPart !== queryRefId) {
        await authorizeBillingReference(ctx, options, {
          user: session.user as User,
          session: session.session,
          referenceId: queryRefId,
          action: "list-transactions",
        });
      }
      const referenceId = queryRefId ?? referenceIdPart ?? userId;
      const transactions = await store.listTransactions(referenceId);
      return ctx.json({ transactions });
    },
  );
};

export const disablePaystackSubscription = <P extends string = "/disable-subscription">(
  options: AnyPaystackOptions,
  path: P = "/disable-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionCode: z.ZodString;
        emailToken: z.ZodOptional<z.ZodString>;
        atPeriodEnd: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    status: string;
  }
> => {
  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "disable-subscription"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    { method: "POST", body: enableDisableBodySchema, use: useMiddlewares },
    async (ctx) => {
      const { subscriptionCode, atPeriodEnd } = ctx.body;
      const paystack = getPaystackOps(options.paystackClient);
      try {
        const subCode = subscriptionCode;
        if (isLocalSubscriptionCode(subCode)) {
          const sub = await ctx.context.adapter.findOne<Subscription>({
            model: PAYSTACK_MODELS.subscription,
            where: [{ field: "subscriptionCode", value: subscriptionCode }],
          });

          if (sub !== null && sub !== undefined) {
            const now = new Date();
            const immediate = atPeriodEnd === false;
            await ctx.context.adapter.update({
              model: PAYSTACK_MODELS.subscription,
              update: {
                status: immediate ? "canceled" : "active",
                cancelAtPeriodEnd: !immediate,
                cancelAt: immediate ? null : (sub.periodEnd ?? null),
                canceledAt: now,
                endedAt: immediate ? now : null,
                updatedAt: now,
              },
              where: [{ field: "id", value: sub.id }],
            });
            return ctx.json({ status: "success" });
          }
          throw new APIError("BAD_REQUEST", { message: "Subscription not found" });
        }

        const storedSubscription =
          await createBillingStore(ctx).findSubscriptionByCode(subscriptionCode);
        const storedCredentials = storedSubscription
          ? await readPaystackPaymentCredentials(
              ctx.context.adapter,
              options,
              storedSubscription.id,
            )
          : null;
        let emailToken = ctx.body.emailToken ?? storedCredentials?.emailToken;
        let nextPaymentDate: string | undefined;

        try {
          const raw = await paystack?.subscription?.fetch(subscriptionCode);
          const fetchRes =
            unwrapSdkResult<components["schemas"]["SubscriptionListResponseArray"]>(raw);

          if (fetchRes !== undefined && fetchRes !== null) {
            emailToken ??= fetchRes.email_token ?? undefined;
            nextPaymentDate = fetchRes.next_payment_date ?? undefined;
          }
        } catch {
          // ignore fetch failure
        }

        if (emailToken === undefined || emailToken === null || emailToken === "") {
          try {
            const raw = await paystack?.subscription?.manageLink(subscriptionCode);
            const linkRes = unwrapSdkResult<{ link: string }>(raw);
            const link = linkRes?.link;
            if (link !== undefined && link !== null && link !== "") {
              emailToken = tryGetEmailTokenFromSubscriptionManageLink(link);
            }
          } catch {
            // ignore
          }
        }

        if (emailToken === undefined || emailToken === null || emailToken === "") {
          throw new Error("Could not retrieve email_token for subscription disable.");
        }

        if (storedSubscription) {
          await savePaystackPaymentCredentials(
            ctx.context.adapter,
            options,
            storedSubscription.id,
            {
              emailToken,
            },
          );
        }

        await paystack?.subscription?.disable({
          body: { code: subscriptionCode, token: emailToken },
        });

        const periodEnd =
          nextPaymentDate !== undefined && nextPaymentDate !== null && nextPaymentDate !== ""
            ? new Date(nextPaymentDate)
            : undefined;

        const sub = await ctx.context.adapter.findOne<Subscription>({
          model: PAYSTACK_MODELS.subscription,
          where: [{ field: "subscriptionCode", value: subscriptionCode }],
        });

        if (sub !== undefined && sub !== null) {
          const now = new Date();
          const immediate = atPeriodEnd === false;
          await ctx.context.adapter.update({
            model: PAYSTACK_MODELS.subscription,
            update: {
              status: immediate ? "canceled" : "active",
              cancelAtPeriodEnd: !immediate,
              cancelAt: immediate ? null : (periodEnd ?? sub.periodEnd ?? null),
              canceledAt: now,
              endedAt: immediate ? now : null,
              periodEnd,
              updatedAt: now,
            },
            where: [{ field: "id", value: sub.id }],
          });
        } else {
          ctx.context.logger.warn(
            `Could not find subscription with code ${subscriptionCode} to disable`,
          );
        }

        return ctx.json({ status: "success" });
      } catch (error: unknown) {
        ctx.context.logger.error("Failed to disable subscription", error);
        const errorMessage =
          error instanceof Error
            ? error.message
            : PAYSTACK_ERROR_MESSAGES.FAILED_TO_DISABLE_SUBSCRIPTION;
        throw new APIError("BAD_REQUEST", {
          code: "FAILED_TO_DISABLE_SUBSCRIPTION",
          message: errorMessage,
        });
      }
    },
  );
};

export const enablePaystackSubscription = <P extends string = "/enable-subscription">(
  options: AnyPaystackOptions,
  path: P = "/enable-subscription" as P,
): StrictEndpoint<
  P,
  {
    method: "POST";
    body: z.ZodObject<
      {
        referenceId: z.ZodOptional<z.ZodString>;
        subscriptionCode: z.ZodString;
        emailToken: z.ZodOptional<z.ZodString>;
        atPeriodEnd: z.ZodOptional<z.ZodBoolean>;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    status: string;
  }
> => {
  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "enable-subscription"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  return createAuthEndpoint(
    path,
    { method: "POST", body: enableDisableBodySchema, use: useMiddlewares },
    async (ctx) => {
      const { subscriptionCode } = ctx.body;
      const paystack = getPaystackOps(options.paystackClient);
      try {
        const storedSubscription =
          await createBillingStore(ctx).findSubscriptionByCode(subscriptionCode);
        const storedCredentials = storedSubscription
          ? await readPaystackPaymentCredentials(
              ctx.context.adapter,
              options,
              storedSubscription.id,
            )
          : null;
        let emailToken = ctx.body.emailToken ?? storedCredentials?.emailToken;
        if (emailToken === undefined || emailToken === null || emailToken === "") {
          try {
            const raw = await paystack?.subscription?.fetch(subscriptionCode);
            const fetchRes =
              unwrapSdkResult<components["schemas"]["SubscriptionListResponseArray"]>(raw);
            if (fetchRes !== undefined && fetchRes !== null) {
              emailToken = fetchRes.email_token ?? undefined;
            }
          } catch {
            // ignore
          }
        }

        if (emailToken === undefined || emailToken === null || emailToken === "") {
          try {
            const raw = await paystack?.subscription?.manageLink(subscriptionCode);
            const linkRes = unwrapSdkResult<{ link: string }>(raw);
            const link = linkRes?.link;
            if (link !== undefined && link !== null && link !== "") {
              emailToken = tryGetEmailTokenFromSubscriptionManageLink(link);
            }
          } catch {
            // ignore
          }
        }

        if (emailToken === undefined || emailToken === null || emailToken === "") {
          throw new APIError("BAD_REQUEST", {
            message: "Could not retrieve email_token for subscription enable.",
          });
        }

        if (storedSubscription) {
          await savePaystackPaymentCredentials(
            ctx.context.adapter,
            options,
            storedSubscription.id,
            {
              emailToken,
            },
          );
        }

        await paystack?.subscription?.enable({
          body: { code: subscriptionCode, token: emailToken },
        });

        // Update local status immediately
        await ctx.context.adapter.update({
          model: PAYSTACK_MODELS.subscription,
          update: {
            status: "active",
            cancelAtPeriodEnd: false,
            cancelAt: null,
            canceledAt: null,
            endedAt: null,
            updatedAt: new Date(),
          },
          where: [{ field: "subscriptionCode", value: subscriptionCode }],
        });

        return ctx.json({ status: "success" });
      } catch (error: unknown) {
        ctx.context.logger.error("Failed to enable subscription", error);
        const errorMessage =
          error instanceof Error
            ? error.message
            : PAYSTACK_ERROR_MESSAGES.FAILED_TO_ENABLE_SUBSCRIPTION;
        throw new APIError("BAD_REQUEST", {
          code: "FAILED_TO_ENABLE_SUBSCRIPTION",
          message: errorMessage,
        });
      }
    },
  );
};

export const getSubscriptionManageLink = <P extends string = "/subscription-manage-link">(
  options: AnyPaystackOptions,
  path: P = "/subscription-manage-link" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    query: z.ZodObject<
      {
        subscriptionCode: z.ZodString;
      },
      z.core.$strip
    >;
    use: AuthMiddleware[];
  },
  {
    link: string | null;
  }
> => {
  const manageLinkQuerySchema = z.object({
    subscriptionCode: z.string(),
  });
  const subscriptionOptions = options.subscription;
  const useMiddlewares: AuthMiddleware[] =
    subscriptionOptions?.enabled === true
      ? [
          sessionMiddleware,
          originCheckMiddleware,
          referenceMiddleware(options, "get-subscription-manage-link"),
        ]
      : [sessionMiddleware, originCheckMiddleware];

  const handler = async (ctx: GenericEndpointContext) => {
    const { subscriptionCode } = ctx.query;

    if (isLocalSubscriptionCode(subscriptionCode as string)) {
      return ctx.json({ link: null, message: "Local subscriptions cannot be managed on Paystack" });
    }

    const paystack = getPaystackOps(options.paystackClient);
    try {
      const raw = await paystack?.subscription?.manageLink(subscriptionCode as string);
      const res = unwrapSdkResult<{ link: string }>(raw);
      return ctx.json({ link: res?.link || null });
    } catch (error: unknown) {
      ctx.context.logger.error("Failed to get subscription manage link", error);
      const errorMessage =
        error instanceof Error ? error.message : "Failed to get subscription manage link";
      throw new APIError("BAD_REQUEST", {
        message: errorMessage,
      });
    }
  };

  return createAuthEndpoint(
    path,
    {
      method: "GET",
      query: manageLinkQuerySchema,
      use: useMiddlewares,
    },
    handler,
  );
};

export const listProducts = <P extends string = "/list-products">(
  _options: AnyPaystackOptions,
  path: P = "/list-products" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    metadata: {
      openapi: {
        operationId: string;
      };
    };
  },
  {
    products: PaystackProduct[];
  }
> => {
  return createAuthEndpoint(
    path,
    {
      method: "GET",
      metadata: {
        openapi: {
          operationId: "listPaystackProducts",
        },
      },
    },
    async (ctx) => {
      const products = await listStoredProducts(ctx);
      return ctx.json({ products });
    },
  );
};

export const listPlans = <P extends string = "/list-plans">(
  _options: AnyPaystackOptions,
  path: P = "/list-plans" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    metadata: {
      scope: "server";
    };
    use: AuthMiddleware[];
  },
  {
    plans: PaystackPlan[];
  }
> => {
  return createAuthEndpoint(
    path,
    {
      method: "GET",
      metadata: { ...HIDE_METADATA },
      use: [sessionMiddleware],
    },
    async (ctx) => {
      try {
        const plans = await listStoredPlans(ctx);
        return ctx.json({ plans });
      } catch (error: unknown) {
        ctx.context.logger.error("Failed to list plans", error);
        const errorMessage = error instanceof Error ? error.message : "Failed to list plans";
        throw new APIError("BAD_REQUEST", {
          message: errorMessage,
        });
      }
    },
  );
};

export const getConfig = <P extends string = "/get-config">(
  options: AnyPaystackOptions,
  path: P = "/get-config" as P,
): StrictEndpoint<
  P,
  {
    method: "GET";
    metadata: {
      openapi: {
        operationId: string;
      };
    };
  },
  {
    plans: PaystackPlan[];
    products: PaystackProduct[];
  }
> => {
  return createAuthEndpoint(
    path,
    {
      method: "GET",
      metadata: {
        openapi: {
          operationId: "getPaystackConfig",
        },
      },
    },
    async (ctx: GenericEndpointContext) => {
      return ctx.json(await getConfiguredCatalog(options));
    },
  );
};

export { PAYSTACK_ERROR_CODES };
