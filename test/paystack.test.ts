/* oxlint-disable @typescript-eslint/strict-boolean-expressions */

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

import { betterAuth, type DBAdapter } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthClient } from "better-auth/client";
import { setCookieToHeader } from "better-auth/cookies";
import { bearer, organization } from "better-auth/plugins";
import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import { paystackClient } from "../src/client.ts";
import { paystack, syncPaystackPlans, syncPaystackProducts } from "../src/index.ts";
import { referenceMiddleware } from "../src/reference-middleware.ts";
import { getSchema } from "../src/schema.ts";
import type {
  Subscription,
  PaystackOptions,
  PaystackClientLike,
  PaystackResponse,
  PaystackCustomerResponse,
} from "../src/types.ts";
import { expectCheckoutResult } from "./helpers/paystack-results.ts";

describe("paystack type", () => {
  const options = {
    paystackClient: {} as PaystackClientLike,
    subscription: { enabled: true, plans: [] },
    secretKey: "sk_test_123",
  } satisfies PaystackOptions<PaystackClientLike>;

  const auth = betterAuth({
    baseURL: "http://localhost:3000",
    database: memoryAdapter({}),
    plugins: [paystack<PaystackClientLike>(options)],
  });

  const authClient = createAuthClient({
    baseURL: "http://localhost:3000",
    plugins: [paystackClient({ subscription: true })],
  });

  it("should api endpoint exist", () => {
    expectTypeOf(auth.api.paystackWebhook).toExtend<(...args: any[]) => any>();
  });

  it("should expose typed transaction routes on authClient", () => {
    expectTypeOf(authClient.paystack.initializeTransaction).toExtend<(...args: any[]) => any>();
    expectTypeOf(authClient.paystack.verifyTransaction).toExtend<(...args: any[]) => any>();
    expectTypeOf(authClient.subscription.restore).toExtend<(...args: any[]) => any>();
    expectTypeOf(authClient.subscription.cancel).toExtend<(...args: any[]) => any>();
    expectTypeOf(authClient.subscription.list).toExtend<(...args: any[]) => any>();
  });

  it("should not expose operator-only actions on authClient", () => {
    const plugin = paystackClient({ subscription: true }) as any;
    const actions = plugin.getActions(vi.fn(), null, null) as Record<string, unknown>;

    expect(actions.syncProducts).toBeUndefined();
    expect(actions.syncPlans).toBeUndefined();
  });

  it("should use slash-prefixed client paths and expose path method overrides", async () => {
    const fetch = vi.fn().mockResolvedValue({ data: {}, error: null });
    const plugin = paystackClient({ subscription: true }) as any;
    const actions = plugin.getActions(fetch, null, null);

    await actions.paystack.initializeTransaction({ plan: "pro" });
    await actions.subscription.cancel({ subscriptionCode: "SUB_test" });
    await actions.subscription.disable({ subscriptionCode: "SUB_test" });
    await actions.subscription.restore({ subscriptionCode: "SUB_test" });
    await actions.subscription.enable({ subscriptionCode: "SUB_test" });
    await actions.paystack.config();

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "/paystack/initialize-transaction",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "/paystack/disable-subscription",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      "/paystack/disable-subscription",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      "/paystack/enable-subscription",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      5,
      "/paystack/enable-subscription",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      6,
      "/paystack/config",
      expect.objectContaining({ method: "GET" }),
    );
    expect(plugin.pathMethods).toMatchObject({
      "/paystack/initialize-transaction": "POST",
      "/paystack/cancel-subscription": "POST",
      "/paystack/restore-subscription": "POST",
    });
  });

  it("should not import Better Auth internals from published source files", () => {
    for (const file of [
      "src/index.ts",
      "src/routes.ts",
      "src/reference-middleware.ts",
      "src/schema.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toContain('from "@better-auth/core');
    }
  });

  it("should keep product and plan tables in the default schema", () => {
    const schema = getSchema(options);
    expect(schema.paystackProduct).toBeDefined();
    expect(schema.paystackPlan).toBeDefined();
    expect(schema.paystackWebhookEvent).toMatchObject({
      fields: {
        eventId: { type: "string", unique: true },
        status: { type: "string", defaultValue: "pending" },
      },
    });
    expect(schema.paystackSubscription?.fields).toMatchObject({
      cancelAt: { type: "date", required: false },
      canceledAt: { type: "date", required: false },
      endedAt: { type: "date", required: false },
      billingInterval: { type: "string", required: false },
    });
  });

  it("should skip organization hooks when organization billing is enabled without the organization plugin", () => {
    const logger = { error: vi.fn() };
    const plugin = paystack({
      ...options,
      organization: { enabled: true },
    });
    const initResult = plugin.init?.({
      options: { plugins: [] },
      logger,
    } as any) as any;

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("organization plugin was not found"),
    );
    expect(initResult.options.databaseHooks.organization).toBeUndefined();
    expect(initResult.options.databaseHooks.member).toBeUndefined();
  });
});

describe("paystack", () => {
  const data: Record<string, unknown[]> = {
    user: [],
    session: [],
    verification: [],
    account: [],
    member: [],
    organization: [],
    paystackSubscription: [],
    paystackProduct: [],
    paystackTransaction: [],
    paystackCustomer: [],
    paystackPlan: [],
    paystackWebhookEvent: [],
  };
  const memory = memoryAdapter(data);

  beforeEach(() => {
    data.user = [];
    data.session = [];
    data.verification = [];
    data.account = [];
    data.member = [];
    data.organization = [];
    data.paystackSubscription = [];
    data.paystackProduct = [];
    data.paystackTransaction = [];
    data.paystackCustomer = [];
    data.paystackPlan = [];
    data.paystackWebhookEvent = [];
    vi.clearAllMocks();
  });

  it("should reject invalid webhook signature", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const payload = JSON.stringify({ event: "charge.success", data: {} });
    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: {
        "x-paystack-signature": "bad",
      },
      body: payload,
    });
    const res = await auth.handler(req);
    expect(res.status).toBe(401);
  });

  it("should accept valid webhook signature", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const payload = JSON.stringify({ event: "charge.success", data: {} });
    const signature = createHmac("sha512", options.secretKey).update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: {
        "x-paystack-signature": signature,
      },
      body: payload,
    });
    const res = await auth.handler(req);
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it("should ignore legacy webhook secret overrides and use the Paystack secret key", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      secretKey: "sk_test_123",
      paystackWebhookSecret: "whsec_legacy",
      webhook: { secret: "whsec_other" },
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const payload = JSON.stringify({ event: "charge.success", data: {} });
    const signature = createHmac("sha512", options.secretKey).update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: {
        "x-paystack-signature": signature,
      },
      body: payload,
    });
    const res = await auth.handler(req);
    expect(res.status, await res.clone().text()).toBe(200);

    const legacySignature = createHmac("sha512", options.webhook.secret)
      .update(payload)
      .digest("hex");
    const legacyResponse = await auth.handler(
      new Request("http://localhost:3000/api/auth/paystack/webhook", {
        method: "POST",
        headers: { "x-paystack-signature": legacySignature },
        body: payload,
      }),
    );
    expect(legacyResponse.status).toBe(401);
  });

  it("should create Paystack customer on sign up", async () => {
    const createCustomer = vi
      .fn<
        (init: {
          body: Record<string, unknown>;
        }) => Promise<PaystackResponse<PaystackCustomerResponse>>
      >()
      .mockResolvedValue({
        status: true,
        data: {
          customer_code: "CUS_test_123",
          id: 123,
          email: "test@email.com",
        },
      } as unknown as PaystackResponse<PaystackCustomerResponse>);

    const paystackSdk: PaystackClientLike = {
      transaction: {
        initialize: vi.fn(),
        verify: vi.fn(),
        chargeAuthorization: vi.fn(),
      },
      customer: {
        create: createCustomer as PaystackClientLike["customer"]["create"],
        update: vi.fn(),
        fetch: vi.fn(),
      },
      subscription: {
        create: vi.fn(),
        fetch: vi.fn(),
        disable: vi.fn(),
        enable: vi.fn(),
        manageLink: vi.fn(),
      },
      product: {
        fetch: vi.fn(),
        list: vi.fn(),
      },
      plan: {
        list: vi.fn(),
        create: vi.fn(),
      },
    };

    const options = {
      paystackClient: paystackSdk,
      createCustomerOnSignUp: true,
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const ctx = await auth.$context;
    const authBase = (ctx.baseURL as string | undefined) ?? "http://localhost:3000/api/auth";
    const _authBaseUrl = authBase.endsWith("/") === true ? authBase : `${authBase}/`;
    const customFetchImpl: (
      url: string | URL | Request,
      init?: RequestInit,
    ) => Promise<Response> = async (url, init) => {
      const headers = new Headers(init?.headers);
      if (!headers.has("origin")) {
        headers.set("origin", "http://localhost:3000");
      }
      return auth.handler(new Request(url, { ...init, headers }));
    };

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: false })],
      fetchOptions: {
        customFetchImpl,
      },
    });

    const testUser = {
      email: "test@email.com",
      password: "password",
      name: "Test User",
    };

    const res = await (authClient as any).signUp.email(testUser, { throw: true });
    expect(res.user.id).toBeDefined();
    expect(createCustomer).toHaveBeenCalledTimes(1);

    const dbCustomer = await (ctx.adapter as unknown as DBAdapter).findOne({
      model: "paystackCustomer",
      where: [{ field: "referenceKey", value: `user:${res.user.id}` }],
    });
    expect((dbCustomer as { customerCode?: string } | null)?.customerCode).toBe("CUS_test_123");
  });

  it("should sync products via the trusted server operation", async () => {
    const paystackSdk = {
      product: {
        list: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: [
              {
                id: 101,
                name: "Growth Credits",
                description: "Extra credits",
                price: 250000,
                currency: "NGN",
                quantity: 20,
                unlimited: false,
              },
            ],
          },
        }),
      },
    } as unknown as PaystackClientLike;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [
        paystack<PaystackClientLike>({
          paystackClient: paystackSdk,
          secretKey: "sk_test_123",
        }),
      ],
    });

    const result = await syncPaystackProducts({ context: await auth.$context } as any, {
      paystackClient: paystackSdk,
      secretKey: "sk_test_123",
    });

    expect(result).toEqual({ status: "success", count: 1 });
    expect(data.paystackProduct).toHaveLength(1);
  });

  it("should sync plans via the trusted server operation", async () => {
    const paystackSdk = {
      plan: {
        list: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: [
              {
                id: 202,
                name: "Pro Annual",
                description: "Annual plan",
                amount: 1000000,
                currency: "NGN",
                interval: "annually",
                plan_code: "PLN_pro_annual",
              },
            ],
          },
        }),
      },
    } as unknown as PaystackClientLike;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [
        paystack<PaystackClientLike>({
          paystackClient: paystackSdk,
          secretKey: "sk_test_123",
        }),
      ],
    });

    const result = await syncPaystackPlans({ context: await auth.$context } as any, {
      paystackClient: paystackSdk,
      secretKey: "sk_test_123",
    });

    expect(result).toEqual({ status: "success", count: 1 });
    expect(data.paystackPlan).toHaveLength(1);
  });

  it("should disable subscription without emailToken by fetching it", async () => {
    const headers = new Headers();
    const paystackSdk = {
      subscription: {
        fetch: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              email_token: "tok_test_123",
            },
          },
        }),
        disable: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "Subscription disabled successfully",
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const headers = new Headers(init?.headers);
          if (!headers.has("origin")) {
            headers.set("origin", "http://localhost:3000");
          }
          return auth.handler(new Request(url, { ...init, headers }));
        },
      },
    });

    const testUser = {
      email: "sub@email.com",
      password: "password",
      name: "Sub User",
    };

    await (authClient as any).signUp.email(testUser, { throw: true });

    // headers = new Headers();
    await (authClient as any).signIn.email(testUser, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    const res = await authClient.subscription.disable(
      {
        subscriptionCode: "SUB_test_123",
        // emailToken intentionally omitted to test fetching
      },
      {
        headers,
      },
    );

    if (res.error !== null) throw new Error(`API Error: ${JSON.stringify(res.error)}`);
    expect(res.data?.status).toBe("success");
    expect(paystackSdk.subscription.fetch).toHaveBeenCalledTimes(1);
    expect(paystackSdk.subscription.disable).toHaveBeenCalledWith({
      body: { code: "SUB_test_123", token: "tok_test_123" },
    });
  });

  it("should enable subscription without emailToken by fetching it", async () => {
    const headers = new Headers();
    const paystackSdk = {
      subscription: {
        fetch: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              email_token: "tok_test_123",
            },
          },
        }),
        enable: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "Subscription enabled successfully",
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          if (typeof headers !== "undefined") {
            headers.forEach((v, k) => merged.set(k, v));
          }
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const testUser = {
      email: "sub-enable@email.com",
      password: "password",
      name: "Sub Enable User",
    };

    await (authClient as any).signUp.email(testUser, { throw: true });

    // headers = new Headers();
    await (authClient as any).signIn.email(testUser, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    const res = await authClient.subscription.restore(
      {
        subscriptionCode: "SUB_test_123",
        // emailToken intentionally omitted to test fetching
      },
      {
        headers,
      },
    );

    if (res.error !== null) throw new Error(`API Error: ${JSON.stringify(res.error)}`);
    expect(res.data?.status).toBe("success");
    expect(paystackSdk.subscription.fetch).toHaveBeenCalledTimes(1);
    expect(paystackSdk.subscription.enable).toHaveBeenCalledWith({
      body: { code: "SUB_test_123", token: "tok_test_123" },
    });
  });

  it("should list subscriptions for user", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const headers = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000/api/auth",
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const mergedHeaders = new Headers(init?.headers);
          if (headers) {
            headers.forEach((v, k) => mergedHeaders.set(k, v));
          }
          // console.log("DEBUG FETCH:", { url, method: init?.method, headersCount: Array.from(mergedHeaders.keys()).length });
          return auth.handler(new Request(url, { ...init, headers: mergedHeaders }));
        },
      },
      plugins: [paystackClient({ subscription: true })],
    });

    const testUser = {
      email: "list-sub@email.com",
      password: "password",
      name: "List Sub User",
    };

    const signUpRes = await (authClient as any).signUp.email(testUser, { throw: true });

    // headers = new Headers();
    await (authClient as any).signIn.email(testUser, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    // Manually create a subscription in DB
    const ctx = await auth.$context;
    await (ctx.adapter as unknown as DBAdapter).create({
      model: "paystackSubscription",
      data: {
        plan: "starter",
        referenceId: signUpRes.user.id,
        status: "active",
        subscriptionCode: "SUB_list_123",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const res = await authClient.subscription.list({}, { headers });

    if (res.error) throw new Error(`API Error: ${JSON.stringify(res.error)}`);
    expect(res.data?.subscriptions).toHaveLength(1);
    expect(res.data?.subscriptions[0].subscriptionCode).toBe("SUB_list_123");
  });

  it("should get billing portal link", async () => {
    const paystackSdk = {
      subscription: {
        manageLink: vi.fn().mockResolvedValue({
          data: {
            link: "https://paystack.com/manage/SUB_123/token",
          },
          status: true,
          message: "Link generated",
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const headers = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000/api/auth",
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          if (headers) {
            headers.forEach((v, k) => merged.set(k, v));
          }
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
      plugins: [paystackClient({ subscription: true })],
    });

    const testUser = {
      email: "portal@email.com",
      password: "password",
      name: "Portal User",
    };

    await (authClient as any).signUp.email(testUser, { throw: true });
    // headers = new Headers();
    await (authClient as any).signIn.email(testUser, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    const res = await authClient.subscription.billingPortal(
      {
        subscriptionCode: "SUB_test_123",
      },
      { headers },
    );

    if (res.error) throw new Error(`API Error: ${JSON.stringify(res.error)}`);
    expect(res.data?.link).toBe("https://paystack.com/manage/SUB_123/token");
    expect(paystackSdk.subscription.manageLink).toHaveBeenCalledWith("SUB_test_123");
  });
  it("should reject untrusted callbackURL", async () => {
    const headers = new Headers();
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          status: true,
          message: "ok",
          data: {
            authorization_url: "https://paystack.test/redirect",
            reference: "REF_untrusted",
            access_code: "ACCESS_test",
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [
          {
            planCode: "PLN_test",
            name: "starter",
            paystackId: "ID_test",
            amount: 1000,
            currency: "NGN",
            interval: "monthly",
          },
        ],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          if (typeof headers !== "undefined") {
            headers.forEach((v, k) => merged.set(k, v));
          }
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const testUser = {
      email: "cb@email.com",
      password: "password",
      name: "Callback User",
    };

    await (authClient as any).signUp.email(testUser, { throw: true });

    // headers = new Headers();
    await (authClient as any).signIn.email(testUser, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    const reqHeaders = new Headers(headers);
    reqHeaders.set("content-type", "application/json");
    reqHeaders.set("origin", "http://localhost:3000");

    const req = new Request("http://localhost:3000/api/auth/paystack/initialize-transaction", {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        plan: "starter",
        callbackURL: "http://evil.com/callback",
      }),
    });

    const res = await auth.handler(req);
    expect(res.status).toBe(403);
  });

  it("should not verify another user's subscription by reference", async () => {
    const headers = new Headers();
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              authorization_url: "https://paystack.test/redirect",
              reference: "REF_shared_123",
              access_code: "ACCESS_test",
            },
          },
        }),
        verify: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              status: "success",
              reference: "REF_shared_123",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [
          {
            planCode: "PLN_test",
            name: "starter",
            paystackId: "ID_test",
            amount: 1000,
            currency: "NGN",
            interval: "monthly",
          },
        ],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const ctx = await auth.$context;
    const authBase = (ctx.baseURL as string | undefined) ?? "http://localhost:3000/api/auth";
    const authBaseUrl = authBase.endsWith("/") === true ? authBase : `${authBase}/`;

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          if (typeof headers !== "undefined") {
            headers.forEach((v, k) => merged.set(k, v));
          }
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const userA = {
      email: "a@email.com",
      password: "password",
      name: "User A",
    };

    const userB = {
      email: "b@email.com",
      password: "password",
      name: "User B",
    };

    const signInWithCookies = async (user: typeof userA) => {
      // headers = new Headers();
      await (authClient as any).signIn.email(user, {
        throw: true,
        onSuccess: setCookieToHeader(headers),
      });
      const reqHeaders = new Headers(headers);
      reqHeaders.set("content-type", "application/json");
      reqHeaders.set("origin", "http://localhost:3000");
      return reqHeaders;
    };

    const aRes = await (authClient as any).signUp.email(userA, { throw: true });
    const bRes = await (authClient as any).signUp.email(userB, { throw: true });

    const aHeaders = await signInWithCookies(userA);

    // Need to isolate the mock so it doesn't match transactions from prior tests.
    paystackSdk.transaction.initialize.mockResolvedValueOnce({
      data: {
        status: true,
        message: "ok",
        data: {
          authorization_url: "https://checkout.paystack.com/AUTH_test",
          reference: "REF_unique_isolated_123",
          access_code: "ACCESS_test",
        },
      },
    });

    // User A initializes a transaction, creating an incomplete local subscription row.
    const initReq = new Request(new URL("paystack/initialize-transaction", authBaseUrl), {
      method: "POST",
      headers: aHeaders,
      body: JSON.stringify({
        plan: "starter",
        callbackURL: "http://localhost:3000/callback",
      }),
    });
    const initRes = await auth.handler(initReq);
    if (initRes.status !== 200) {
      // Init failed
    }
    expect(initRes.status).toBe(200);

    expect(paystackSdk.transaction.initialize).toHaveBeenLastCalledWith({
      body: expect.objectContaining({ amount: 5000, currency: "NGN" }),
    });
    expect(
      await ctx.adapter.findOne({
        model: "paystackTransaction",
        where: [{ field: "reference", value: "REF_unique_isolated_123" }],
      }),
    ).toMatchObject({ amount: 5000, currency: "NGN" });

    const subA0 = (
      await (ctx.adapter as unknown as DBAdapter).findMany({
        model: "paystackSubscription",
        where: [
          { field: "referenceId", value: aRes.user.id },
          { field: "transactionReference", value: "REF_unique_isolated_123" },
        ],
      })
    )?.[0] as Subscription | undefined;
    expect(subA0?.status).toBe("incomplete");

    paystackSdk.transaction.verify.mockResolvedValueOnce({
      data: {
        status: true,
        message: "ok",
        data: {
          status: "success",
          reference: "REF_unique_isolated_123",
          amount: 5000,
          currency: "NGN",
        },
      },
    });

    // User B tries to verify the same Paystack reference; should NOT update User A's row.
    const bHeaders = await signInWithCookies(userB);
    const verifyReqB = new Request(new URL("paystack/verify-transaction", authBaseUrl), {
      method: "POST",
      headers: bHeaders,
      body: JSON.stringify({ reference: "REF_unique_isolated_123" }),
    });
    const verifyResB = await auth.handler(verifyReqB);
    expect(verifyResB.status).toBe(401);

    const subA1 = (
      await (ctx.adapter as unknown as DBAdapter).findMany({
        model: "paystackSubscription",
        where: [
          { field: "referenceId", value: aRes.user.id },
          { field: "transactionReference", value: "REF_unique_isolated_123" },
        ],
      })
    )?.[0] as Subscription | undefined;
    expect(subA1?.status).toBe("incomplete");

    paystackSdk.transaction.verify.mockResolvedValueOnce({
      data: {
        status: true,
        message: "ok",
        data: {
          status: "success",
          reference: "REF_unique_isolated_123",
          amount: 5000,
          currency: "NGN",
        },
      },
    });

    // User A verifies; should update their own subscription.
    const verifyReqA = new Request(new URL("paystack/verify-transaction", authBaseUrl), {
      method: "POST",
      headers: aHeaders,
      body: JSON.stringify({ reference: "REF_unique_isolated_123" }),
    });
    const verifyResA = await auth.handler(verifyReqA);
    expect(verifyResA.status).toBe(200);

    const subA2 = (
      await (ctx.adapter as unknown as DBAdapter).findMany({
        model: "paystackSubscription",
        where: [
          { field: "referenceId", value: aRes.user.id },
          { field: "transactionReference", value: "REF_unique_isolated_123" },
        ],
      })
    )?.[0] as Subscription | undefined;
    expect(subA2?.status).toBe("active");

    // Sanity: user B doesn't have a subscription row for this reference.
    const subB = (
      await (ctx.adapter as unknown as DBAdapter).findMany({
        model: "paystackSubscription",
        where: [
          { field: "referenceId", value: bRes.user.id },
          { field: "transactionReference", value: "REF_unique_isolated_123" },
        ],
      })
    )?.[0] as Subscription | undefined;
    expect(subB).toBeUndefined();
  });

  it("should handle one-time product transaction initialization with comprehensive checks", async () => {
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: {
              authorization_url: "https://paystack.test/buy",
              reference: "REF_PRODUCT_123",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: { enabled: true, plans: [] },
      products: {
        products: [
          {
            name: "credits",
            price: 5000,
            currency: "NGN",
            slug: "credits",
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "product@test.com", password: "password", name: "Buyer" };
    const _signUpRes = await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    const res = await authClient.paystack.initializeTransaction(
      {
        product: "credits",
        callbackURL: "http://localhost:3000/done",
      },
      { throw: true },
    );

    expectCheckoutResult(res);
    expect(res.url).toBe("https://paystack.test/buy");
    expect(paystackSdk.transaction.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          amount: 5000,
          email: "product@test.com",
        }),
      }),
    );
  }, 30000);

  it("should authorize reference access via authorizeReference for listLocal", async () => {
    const authorizeReference = vi.fn().mockResolvedValue(true);
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [],
        authorizeReference,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });

          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "user1@test.com", password: "password", name: "User 1" };
    await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    await authClient.subscription.list({ query: { referenceId: "org_1" } }, { throw: true });

    expect(authorizeReference).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "org_1",
        action: "list-subscriptions",
      }),
      expect.any(Object),
    );
  }, 30000);

  it("should allow organization owner/admin billing access without authorizeReference", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      organization: { enabled: true },
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [organization(), paystack<PaystackClientLike>(options)],
    });

    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });

          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "admin@test.com", password: "password", name: "Admin" };
    await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    const userId = (data.user[0] as { id: string }).id;
    data.member.push({
      id: "member_admin",
      organizationId: "org_admin",
      userId,
      role: "admin",
      createdAt: new Date(),
    });

    const res = await authClient.subscription.list(
      { query: { referenceId: "org_admin" } },
      { throw: true },
    );

    expect(res.subscriptions).toEqual([]);
  }, 30000);

  it("should reject ordinary organization members by default for billing access", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      organization: { enabled: true },
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [organization(), paystack<PaystackClientLike>(options)],
    });

    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });

          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "member@test.com", password: "password", name: "Member" };
    await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    const userId = (data.user[0] as { id: string }).id;
    data.member.push({
      id: "member_regular",
      organizationId: "org_member",
      userId,
      role: "member",
      createdAt: new Date(),
    });

    const middleware = referenceMiddleware(options, "list-subscriptions") as any;
    await expect(
      middleware({
        body: {},
        query: { referenceId: "org_member" },
        request: new Request("http://localhost:3000/api/auth/paystack/list-subscriptions"),
        context: {
          session: {
            user: { id: userId },
            session: { id: "session_1" },
          },
          adapter: {
            findOne: vi.fn().mockResolvedValue({
              id: "member_regular",
              organizationId: "org_member",
              userId,
              role: "member",
            }),
          },
        },
      }),
    ).rejects.toBeDefined();
  }, 30000);

  it("should allow configurable organization billing roles", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      organization: { enabled: true, billingRoles: ["owner", "admin", "billing"] },
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const middleware = referenceMiddleware(options, "list-subscriptions") as any;

    for (const role of ["billing", ["member", "billing"], "member,billing"]) {
      await expect(
        middleware({
          body: {},
          query: { referenceId: "org_billing" },
          request: new Request("http://localhost:3000/api/auth/paystack/list-subscriptions"),
          context: {
            session: {
              user: { id: "user_billing" },
              session: { id: "session_billing" },
            },
            adapter: {
              findOne: vi.fn().mockResolvedValue({
                id: "member_billing",
                organizationId: "org_billing",
                userId: "user_billing",
                role,
              }),
            },
          },
        }),
      ).resolves.toBeDefined();
    }
  });

  it("should reject unconfigured organization billing roles", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      organization: { enabled: true },
      subscription: {
        enabled: true,
        plans: [],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const middleware = referenceMiddleware(options, "list-subscriptions") as any;
    await expect(
      middleware({
        body: {},
        query: { referenceId: "org_unconfigured_billing" },
        request: new Request("http://localhost:3000/api/auth/paystack/list-subscriptions"),
        context: {
          session: {
            user: { id: "user_unconfigured_billing" },
            session: { id: "session_unconfigured_billing" },
          },
          adapter: {
            findOne: vi.fn().mockResolvedValue({
              id: "member_unconfigured_billing",
              organizationId: "org_unconfigured_billing",
              userId: "user_unconfigured_billing",
              role: "billing",
            }),
          },
        },
      }),
    ).rejects.toBeDefined();
  });

  it("should keep authorizeReference authoritative over organization billing roles", async () => {
    const authorizeReference = vi.fn().mockResolvedValue(false);
    const options = {
      paystackClient: {} as PaystackClientLike,
      organization: { enabled: true, billingRoles: ["owner", "admin", "billing"] },
      subscription: {
        enabled: true,
        plans: [],
        authorizeReference,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const middleware = referenceMiddleware(options, "list-subscriptions") as any;
    await expect(
      middleware({
        body: {},
        query: { referenceId: "org_authorize_reference" },
        request: new Request("http://localhost:3000/api/auth/paystack/list-subscriptions"),
        context: {
          session: {
            user: { id: "user_authorize_reference" },
            session: { id: "session_authorize_reference" },
          },
          adapter: {
            findOne: vi.fn().mockResolvedValue({
              id: "member_authorize_reference",
              organizationId: "org_authorize_reference",
              userId: "user_authorize_reference",
              role: "billing",
            }),
          },
        },
      }),
    ).rejects.toBeDefined();
    expect(authorizeReference).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: "org_authorize_reference",
        action: "list-subscriptions",
      }),
      expect.any(Object),
    );
  });

  it("should update subscription status to canceled via webhook events", async () => {
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: { enabled: true, plans: [] },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    const sub = {
      id: "sub_123",
      plan: "pro",
      referenceId: "user_1",
      subscriptionCode: "SUB_ABC",
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await ctx.adapter.create({ model: "paystackSubscription", data: sub as any });

    const payload = JSON.stringify({
      event: "subscription.disable",
      data: {
        subscription_code: "SUB_ABC",
        status: "disabled",
      },
    });
    const signature = createHmac("sha512", "sk_test_123").update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": signature },
      body: payload,
    });

    await auth.handler(req);

    const updatedSub = await (ctx.adapter as any).findOne({
      model: "paystackSubscription",
      where: [{ field: "subscriptionCode", value: "SUB_ABC" }],
    });
    expect(updatedSub?.status).toBe("canceled");
  });

  it("should call onSubscriptionCreated hook when subscription.create webhook fires", async () => {
    const onSubscriptionCreated = vi.fn();
    const onTrialEnd = vi.fn();
    const onTrialExpired = vi.fn();
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [
          {
            name: "pro",
            amount: 5000,
            currency: "NGN",
            interval: "monthly",
            planCode: "PLN_pro",
            freeTrial: { days: 14, onTrialEnd, onTrialExpired },
          },
        ],
        onSubscriptionCreated,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    // Create an incomplete subscription (as if init was called)
    // Must match via referenceId (in webhook metadata) and plan name
    await ctx.adapter.create({
      model: "paystackSubscription",
      data: {
        plan: "pro",
        referenceId: "user_hook_123",
        status: "trialing",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });

    const payload = JSON.stringify({
      event: "subscription.create",
      data: {
        subscription_code: "SUB_HOOK_123",
        status: "active",
        plan: { plan_code: "PLN_pro" },
        customer: { customer_code: "CUS_hook" },
        metadata: { referenceId: "user_hook_123", plan: "pro" },
      },
    });
    const signature = createHmac("sha512", "sk_test_123").update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": signature },
      body: payload,
    });

    await auth.handler(req);

    expect(onSubscriptionCreated).toHaveBeenCalledTimes(1);
    expect(onSubscriptionCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.anything(),
        subscription: expect.objectContaining({
          status: "active",
          subscriptionCode: "SUB_HOOK_123",
        }),
        plan: expect.objectContaining({ name: "pro" }),
      }),
      expect.any(Object),
    );
    expect(onTrialEnd).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active", billingInterval: "monthly" }),
    );
    expect(onTrialExpired).not.toHaveBeenCalled();
  });

  it("should call onSubscriptionCancel hook when subscription.disable webhook fires", async () => {
    const onSubscriptionCancel = vi.fn().mockRejectedValue(new Error("consumer callback failed"));
    const onSubscriptionUpdate = vi.fn();
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [{ name: "pro", amount: 5000, currency: "NGN" }],
        onSubscriptionCancel,
        onSubscriptionUpdate,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    const sub = {
      id: "sub_cancel_test",
      plan: "pro",
      referenceId: "user_cancel",
      subscriptionCode: "SUB_CANCEL_123",
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const createdSub = await ctx.adapter.create({
      model: "paystackSubscription",
      data: sub as any,
    });

    const payload = JSON.stringify({
      event: "subscription.disable",
      data: {
        subscription_code: "SUB_CANCEL_123",
        status: "disabled",
      },
    });
    const signature = createHmac("sha512", "sk_test_123").update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": signature },
      body: payload,
    });

    const response = await auth.handler(req);

    expect(response.status).toBe(200);
    expect(onSubscriptionCancel).toHaveBeenCalledTimes(1);
    expect(onSubscriptionCancel).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription: expect.objectContaining({
          subscriptionCode: "SUB_CANCEL_123",
          status: "canceled",
          canceledAt: expect.any(Date),
          endedAt: expect.any(Date),
        }),
      }),
      expect.any(Object),
    );
    expect(onSubscriptionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription: expect.objectContaining({
          status: "canceled",
          endedAt: expect.any(Date),
        }),
        plan: expect.objectContaining({ name: "pro" }),
      }),
      expect.any(Object),
    );
    const persisted = await ctx.adapter.findOne({
      model: "paystackSubscription",
      where: [{ field: "id", value: createdSub.id }],
    });
    expect(persisted).toMatchObject({
      status: "canceled",
      cancelAtPeriodEnd: false,
    });
    expect((persisted as any).endedAt).toBeInstanceOf(Date);
  });

  it("marks recurring invoices past due and restores access after a successful retry", async () => {
    const onSubscriptionUpdate = vi.fn().mockResolvedValue(undefined);
    const options = {
      paystackClient: {} as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [{ name: "pro", amount: 5000, currency: "NGN" }],
        onSubscriptionUpdate,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;
    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      plugins: [paystack<PaystackClientLike>(options)],
    });
    const ctx = await auth.$context;
    const created = await ctx.adapter.create({
      model: "paystackSubscription",
      data: {
        plan: "pro",
        referenceId: "user_invoice_retry",
        subscriptionCode: "SUB_INVOICE_RETRY",
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });
    const deliver = async (event: Record<string, unknown>) => {
      const payload = JSON.stringify(event);
      const signature = createHmac("sha512", options.secretKey).update(payload).digest("hex");
      return auth.handler(
        new Request("http://localhost:3000/api/auth/paystack/webhook", {
          method: "POST",
          headers: { "x-paystack-signature": signature },
          body: payload,
        }),
      );
    };

    const failedInvoice = {
      event: "invoice.payment_failed",
      data: { subscription: { subscription_code: "SUB_INVOICE_RETRY" } },
    };
    expect((await deliver(failedInvoice)).status).toBe(200);
    expect((await deliver(failedInvoice)).status).toBe(200);
    let persisted = await ctx.adapter.findOne({
      model: "paystackSubscription",
      where: [{ field: "id", value: created.id }],
    });
    expect(persisted).toMatchObject({ status: "past_due" });
    expect(onSubscriptionUpdate).toHaveBeenCalledTimes(1);

    expect(
      (
        await deliver({
          event: "charge.success",
          data: { subscription: { subscription_code: "SUB_INVOICE_RETRY" } },
        })
      ).status,
    ).toBe(200);
    persisted = await ctx.adapter.findOne({
      model: "paystackSubscription",
      where: [{ field: "id", value: created.id }],
    });
    expect(persisted).toMatchObject({ status: "active" });
    expect(onSubscriptionUpdate).toHaveBeenCalledTimes(2);
  });

  it("should prevent trial abuse - second subscription does not get trial", async () => {
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: {
              authorization_url: "https://paystack.test/trial",
              reference: "REF_TRIAL_ABUSE",
              access_code: "ACCESS_trial",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [{ name: "starter", amount: 1000, currency: "NGN", freeTrial: { days: 7 } }],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "trial_abuse@test.com", password: "password", name: "Trial User" };
    const signUpRes = await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    // Create a previous trial subscription for this user
    await ctx.adapter.create({
      model: "paystackSubscription",
      data: {
        id: "prev_trial_sub",
        plan: "starter",
        referenceId: signUpRes.user.id,
        status: "canceled",
        trialStart: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
        trialEnd: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });

    // Now initialize a new subscription - should NOT get a trial
    const res = await authClient.paystack.initializeTransaction(
      {
        plan: "starter",
        callbackURL: "http://localhost:3000/done",
      },
      { throw: true },
    );

    expectCheckoutResult(res);
    expect(res.url).toBe("https://paystack.test/trial");

    // Check the subscription was created without trial dates
    const newSub = await (ctx.adapter as any).findOne({
      model: "paystackSubscription",
      where: [
        { field: "referenceId", value: signUpRes.user.id },
        { field: "transactionReference", value: "REF_TRIAL_ABUSE" },
      ],
    });
    expect(newSub?.trialStart).toBeUndefined();
    expect(newSub?.trialEnd).toBeUndefined();
  }, 30000);

  it("passes allowed subscription payment channels to Paystack checkout initialization", async () => {
    const headers = new Headers();
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: {
              authorization_url: "https://paystack.test/card-only",
              reference: "REF_CARD_ONLY_INIT",
              access_code: "ACCESS_card_only",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        allowedPaymentChannels: ["card"],
        plans: [{ name: "starter", amount: 1000, currency: "NGN" }],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options)],
    });

    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          headers.forEach((v, k) => merged.set(k, v));
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "card-only@test.com", password: "password", name: "Card Only" };
    await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    await authClient.paystack.initializeTransaction(
      { plan: "starter", callbackURL: "http://localhost:3000/callback" },
      { throw: true },
    );

    expect(paystackSdk.transaction.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          channels: ["card"],
        }),
      }),
    );
  });

  it("rejects subscription verification when the completed payment channel is not allowed", async () => {
    const headers = new Headers();
    const paystackSdk = {
      transaction: {
        verify: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              status: "success",
              reference: "REF_DISALLOWED_CHANNEL",
              amount: 1000,
              currency: "NGN",
              channel: "bank_transfer",
              customer: { email: "card-enforced@test.com", customer_code: "CUS_123" },
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        allowedPaymentChannels: ["card"],
        plans: [{ name: "starter", amount: 1000, currency: "NGN" }],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(init?.headers);
          headers.forEach((v, k) => merged.set(k, v));
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = {
      email: "card-enforced@test.com",
      password: "password",
      name: "Card Enforced",
    };
    const signUpRes = await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(headers),
    });

    await ctx.adapter.create({
      model: "paystackTransaction",
      data: {
        reference: "REF_DISALLOWED_CHANNEL",
        referenceId: signUpRes.user.id,
        userId: signUpRes.user.id,
        amount: 1000,
        currency: "NGN",
        status: "pending",
        plan: "starter",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });

    const reqHeaders = new Headers(headers);
    reqHeaders.set("content-type", "application/json");
    reqHeaders.set("origin", "http://localhost:3000");

    const req = new Request("http://localhost:3000/api/auth/paystack/verify-transaction", {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({ reference: "REF_DISALLOWED_CHANNEL" }),
    });

    const res = await auth.handler(req);
    const body = await res.json();
    const tx = await ctx.adapter.findOne<any>({
      model: "paystackTransaction",
      where: [{ field: "reference", value: "REF_DISALLOWED_CHANNEL" }],
    });

    expect(res.status).toBe(400);
    expect(body.message).toContain("This subscription requires one of: card.");
    expect(tx?.status).toBe("failed");
  });

  it("should grant trial to first-time subscriber", async () => {
    const onTrialStart = vi.fn();
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: {
              authorization_url: "https://paystack.test/first_trial",
              reference: "REF_FIRST_TRIAL",
              access_code: "ACCESS_first",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      subscription: {
        enabled: true,
        plans: [
          { name: "pro", amount: 5000000, currency: "NGN", freeTrial: { days: 14, onTrialStart } },
        ],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options)],
    });

    const ctx = await auth.$context;
    const cookieHeaders = new Headers();
    const authClient = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "first_trial@test.com", password: "password", name: "First Trial" };
    const signUpRes = await (authClient as any).signUp.email(user, { throw: true });
    await (authClient as any).signIn.email(user, {
      throw: true,
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    // A trial requires explicit customer consent to the tokenization charge.
    await expect(
      authClient.paystack.initializeTransaction({ plan: "pro" }, { throw: true }),
    ).rejects.toMatchObject({
      error: { code: "TRIAL_TOKENIZATION_CHARGE_CONFIRMATION_REQUIRED" },
    });

    // Initialize subscription - the trial is pending until Paystack confirms its charge.
    await authClient.paystack.initializeTransaction(
      {
        plan: "pro",
        callbackURL: "http://localhost:3000/done",
        confirmTrialTokenizationCharge: true,
      },
      { throw: true },
    );

    // Check subscription has trial dates
    const sub = await (ctx.adapter as any).findOne({
      model: "paystackSubscription",
      where: [
        { field: "referenceId", value: signUpRes.user.id },
        { field: "transactionReference", value: "REF_FIRST_TRIAL" },
      ],
    });
    expect(sub?.trialStart).toBeDefined();
    expect(sub?.trialEnd).toBeDefined();
    expect(sub?.status).toBe("incomplete");
    expect(onTrialStart).not.toHaveBeenCalled();

    expect(paystackSdk.transaction.initialize).toHaveBeenCalledWith({
      body: expect.objectContaining({ amount: 5000, currency: "NGN" }),
    });
    const transaction = await ctx.adapter.findOne({
      model: "paystackTransaction",
      where: [{ field: "reference", value: "REF_FIRST_TRIAL" }],
    });
    expect(transaction).toMatchObject({ amount: 5000, currency: "NGN", status: "pending" });

    const payload = JSON.stringify({
      event: "charge.success",
      data: { reference: "REF_FIRST_TRIAL", status: "success", amount: 5000, currency: "NGN" },
    });
    const signature = createHmac("sha512", "sk_test_123").update(payload).digest("hex");
    const webhookRequest = () =>
      new Request("http://localhost:3000/api/auth/paystack/webhook", {
        method: "POST",
        headers: { "x-paystack-signature": signature },
        body: payload,
      });
    await auth.handler(webhookRequest());
    await auth.handler(webhookRequest());

    const started = await (ctx.adapter as any).findOne({
      model: "paystackSubscription",
      where: [{ field: "transactionReference", value: "REF_FIRST_TRIAL" }],
    });
    expect(started?.status).toBe("trialing");
    expect(onTrialStart).toHaveBeenCalledTimes(1);
  }, 30000);

  it("should create Paystack customer for organization on create", async () => {
    const paystackSdk = {
      customer: {
        create: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "ok",
            data: {
              customer_code: "CUS_org_123",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      organization: {
        enabled: true,
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options), organization()],
    });

    const ctx = await auth.$context;
    const createdOrg = await ctx.adapter.create({
      model: "organization",
      data: {
        name: "Test Org",
        slug: "test-org",
        email: "billing@test-org.com",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });
    const orgData = {
      id: createdOrg.id,
      name: "Test Org",
      slug: "test-org",
      email: "billing@test-org.com",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const plugin = paystack<any>(options);
    const initResult = plugin.init(ctx);
    const orgHooks = initResult.options.databaseHooks.organization;
    if (orgHooks === undefined) {
      throw new Error("Expected organization database hooks to be registered");
    }

    await orgHooks.create.after(
      {
        id: orgData.id,
        name: orgData.name,
        email: orgData.email,
      },
      null,
    );

    expect(paystackSdk.customer.create).toHaveBeenCalledTimes(1);
    const providerCustomer = await ctx.adapter.findOne({
      model: "paystackCustomer",
      where: [{ field: "referenceId", value: orgData.id }],
    });
    expect((providerCustomer as { customerCode?: string } | null)?.customerCode).toBe(
      "CUS_org_123",
    );
  });

  it("should use Organization email and attribution when initializing transaction for an Org", async () => {
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            data: {
              authorization_url: "https://paystack.test/org_init",
              reference: "REF_ORG_INIT",
              access_code: "ACCESS_org",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      organization: { enabled: true },
      subscription: {
        enabled: true,
        plans: [{ name: "enterprise", amount: 100000, currency: "NGN" }],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options), organization()],
    });

    const ctx = await auth.$context;
    const cookieHeaders = new Headers();

    // Mock client setup
    const client = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [bearer(), paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const merged = new Headers(cookieHeaders);
          const initHeaders = new Headers(init?.headers ?? {});
          initHeaders.forEach((v, k) => {
            merged.set(k, v);
          });
          if (!merged.has("origin")) merged.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: merged }));
        },
      },
    });

    const user = { email: "admin@org.com", password: "password", name: "Org Admin" };
    const signUpRes = await (client as any).signUp.email(user);
    await (client as any).signIn.email(user, {
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    // Create Org & Add Member
    const orgRes = await (ctx.adapter as any).create({
      model: "organization",
      data: {
        name: "Enterprise Corp",
        slug: "enterprise-corp",
        email: "billing@enterprise.com",
        paystackCustomerCode: "CUS_ORG_EXISTING",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });
    const actualOrgId = orgRes.id;

    // Add user as owner
    await (ctx.adapter as any).create({
      model: "member",
      data: {
        organizationId: actualOrgId,
        userId: signUpRes.data!.user.id,
        role: "owner",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });

    // Initialize for Org
    const { data } = await client.subscription.create({
      referenceId: actualOrgId,
      plan: "enterprise",
      callbackURL: "http://localhost:3000/callback",
    });

    expectCheckoutResult(data);
    expect(data?.url).toBeDefined();

    expect(paystackSdk.transaction.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          email: "billing@enterprise.com",
          amount: 100000,
        }),
      }),
    );
  });

  it("should fallback to Organization owner email when Org email is missing", async () => {
    const paystackSdk = {
      transaction: {
        initialize: vi.fn().mockResolvedValue({
          data: {
            status: true,
            message: "Transaction initialized",
            data: {
              authorization_url: "https://checkout.paystack.com/123",
              access_code: "acc_123",
              reference: "ref_123",
            },
          },
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike,
      organization: { enabled: true },
      subscription: {
        enabled: true,
        plans: [
          {
            name: "enterprise",
            amount: 100000,
            currency: "NGN",
            interval: "monthly",
          },
        ],
      },
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      database: memory,
      baseURL: "http://localhost:3000",
      emailAndPassword: { enabled: true },
      plugins: [paystack<any>(options), organization()],
    });

    const _ctx = await auth.$context;
    const cookieHeaders = new Headers();
    const client = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [paystackClient({ subscription: true })],
      fetchOptions: {
        customFetchImpl: async (url, init) => {
          const reqHeaders = new Headers(init?.headers);
          cookieHeaders.forEach((v, k) => {
            reqHeaders.set(k, v);
          });
          if (!reqHeaders.has("origin")) reqHeaders.set("origin", "http://localhost:3000");
          return await auth.handler(new Request(url, { ...init, headers: reqHeaders }));
        },
      },
    });

    const user = { email: "owner@org.com", password: "password", name: "Org Owner" };
    const signUpRes = await (client as any).signUp.email(user);
    await (client as any).signIn.email(user, {
      onSuccess: setCookieToHeader(cookieHeaders),
    });

    const _ctxAuth = await auth.$context;

    // Create Org WITHOUT email
    const orgRes = await (_ctxAuth.adapter as any).create({
      model: "organization",
      data: {
        name: "No Email Corp",
        slug: "no-email-corp",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });
    const actualOrgId = orgRes.id;

    // Add user as owner
    await (_ctxAuth.adapter as any).create({
      model: "member",
      data: {
        organizationId: actualOrgId,
        userId: signUpRes.data!.user.id,
        role: "owner",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
    });

    // Initialize for Org

    const { data } = await client.subscription.create(
      {
        referenceId: actualOrgId,
        plan: "enterprise",
        callbackURL: "http://localhost:3000/callback",
      },
      {
        headers: cookieHeaders,
      },
    );

    expect(data).toBeDefined();
    expect(paystackSdk.transaction.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          email: "owner@org.com",
        }),
      }),
    );
  });

  it("should sync products from Paystack", async () => {
    const paystackSdk = {
      product: {
        list: vi.fn().mockResolvedValue({
          status: true,
          data: [
            {
              id: 123,
              name: "Sync Product",
              description: "Synced from Paystack",
              price: 2500,
              currency: "NGN",
              quantity: 50,
              unlimited: false,
              slug: "sync-product",
              metadata: { foo: "bar" },
            },
          ],
        }),
      },
    };

    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike as any,
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      emailAndPassword: { enabled: true },
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const json = await syncPaystackProducts({ context: await auth.$context } as any, options);
    expect(json.status).toBe("success");
    expect(json.count).toBe(1);

    // Verify product was persisted
    const _ctxAuth = await auth.$context;
    const product = await (_ctxAuth.adapter as any).findOne({
      model: "paystackProduct",
      where: [{ field: "name", value: "Sync Product" }],
    });
    expect(product).toBeDefined();
    expect(product?.name).toBe("Sync Product");
    expect(product?.price).toBe(2500);
    expect(product?.quantity).toBe(50);
  });

  it("should decrement product quantity on successful webhook charge", async () => {
    // Mock product_fetch to return quantity: 9 (simulating Paystack's updated stock)
    const paystackSdk = {
      product: {
        fetch: vi.fn().mockResolvedValue({
          status: true,
          data: {
            id: 12345,
            name: "Inventory Product",
            quantity: 9,
            unlimited: false,
          },
        }),
      },
    };
    const options = {
      paystackClient: paystackSdk as unknown as PaystackClientLike as any,
      secretKey: "sk_test_123",
    } satisfies PaystackOptions<PaystackClientLike>;

    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      database: memory,
      plugins: [paystack<PaystackClientLike>(options)],
    });

    const _ctxAuth = await auth.$context;
    // Create a product locally with a paystackId so we trigger the API fetch path
    await (_ctxAuth.adapter as any).create({
      model: "paystackProduct",
      data: {
        paystackId: "12345",
        name: "Inventory Product",
        price: 1000,
        currency: "NGN",
        quantity: 10,
        unlimited: false,
        slug: "inventory-product",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Create a transaction record
    await (_ctxAuth.adapter as any).create({
      model: "paystackTransaction",
      data: {
        reference: "ref_inv",
        referenceId: "user_1",
        amount: 1000,
        currency: "NGN",
        status: "pending",
        product: "Inventory Product",
        userId: "user_1",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const payload = JSON.stringify({
      event: "charge.success",
      data: {
        reference: "ref_inv",
        status: "success",
        amount: 1000,
        currency: "NGN",
        customer: { email: "test@test.com" },
      },
    });

    const signature = createHmac("sha512", "sk_test_123").update(payload).digest("hex");

    const req = new Request("http://localhost:3000/api/auth/paystack/webhook", {
      method: "POST",
      headers: {
        "x-paystack-signature": signature,
      },
      body: payload,
    });

    const res = await auth.handler(req);
    expect(res.status).toBe(200);

    // Allow async operations in webhook handler to complete
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Check if quantity was synced from Paystack (mocked to return 9)
    const product = await (_ctxAuth.adapter as any).findOne({
      model: "paystackProduct",
      where: [{ field: "name", value: "Inventory Product" }],
    });

    expect(product?.quantity).toBe(9);
  });
});
