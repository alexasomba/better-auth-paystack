import { defineErrorCodes } from "better-auth";

import type { AnyPaystackOptions, PaystackCheckoutChannel } from "../types.ts";

export const PAYSTACK_ERROR_MESSAGES = {
  SUBSCRIPTION_NOT_FOUND: "Subscription not found",
  SUBSCRIPTION_PLAN_NOT_FOUND: "Subscription plan not found",
  UNABLE_TO_CREATE_CUSTOMER: "Unable to create customer",
  FAILED_TO_INITIALIZE_TRANSACTION: "Failed to initialize transaction",
  FAILED_TO_VERIFY_TRANSACTION: "Failed to verify transaction",
  FAILED_TO_DISABLE_SUBSCRIPTION: "Failed to disable subscription",
  FAILED_TO_ENABLE_SUBSCRIPTION: "Failed to enable subscription",
  EMAIL_VERIFICATION_REQUIRED: "Email verification is required before you can subscribe to a plan",
  SUBSCRIPTION_PAYMENT_CHANNEL_NOT_ALLOWED:
    "This subscription only supports specific payment channels",
};

export const PAYSTACK_ERROR_CODES: ReturnType<typeof defineErrorCodes> =
  defineErrorCodes(PAYSTACK_ERROR_MESSAGES);

export function getAllowedSubscriptionChannels(
  options: AnyPaystackOptions,
): PaystackCheckoutChannel[] | undefined {
  const channels = options.subscription?.allowedPaymentChannels;
  return Array.isArray(channels) && channels.length > 0 ? channels : undefined;
}
