import type { PaystackClientActions } from "better-auth-paystack/client";

import { authClient } from "@/lib/auth-client";

interface BetterAuthPaystackClient {
  paystack: PaystackClientActions;
  subscription: PaystackClientActions["subscription"];
}

const billingAuthClient: BetterAuthPaystackClient = authClient;

export const paystackActions = billingAuthClient.paystack;
export const subscriptionActions = billingAuthClient.subscription;
