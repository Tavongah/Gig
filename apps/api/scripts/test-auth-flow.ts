/**
 * Auth integration checks against a loopback API.
 * Uses an in-process app on the regression DATABASE_URL unless API_URL is set.
 * Run: npx tsx scripts/test-auth-flow.ts
 */
import "./local-regression-isolate.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { installLocalTestNetworkGuard } from "./local-regression-guard.js";

installLocalTestNetworkGuard();

type Json = Record<string, unknown>;

let apiBase = "";

async function request(path: string, init: RequestInit = {}) {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {})
    }
  });
  const body = (await res.json().catch(() => ({}))) as Json;
  return { status: res.status, body };
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function tokenClaims(token: string): { roles: string[]; accountStatus: string } {
  const part = token.split(".")[1];
  assert(Boolean(part), "token was not issued");
  const claims = JSON.parse(Buffer.from(part!, "base64url").toString("utf8")) as {
    roles?: string[];
    accountStatus?: string;
  };
  assert(Array.isArray(claims.roles) && claims.roles.length > 0, "token is missing roles");
  assert(typeof claims.accountStatus === "string" && claims.accountStatus.length > 0, "token is missing accountStatus");
  return { roles: claims.roles!, accountStatus: claims.accountStatus! };
}

async function cleanupSyntheticUsers(emails: string[]) {
  try {
    const { assertLocalRegressionDatabase } = await import("./local-regression-guard.js");
    assertLocalRegressionDatabase();
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  } catch (error) {
    console.error("Synthetic auth cleanup failed:", error instanceof Error ? error.message : "unknown");
  }
}

let createdEmails: string[] = [];

async function main(): Promise<void> {
  const stamp = Date.now();
  let teardown: (() => Promise<void>) | undefined;
  if (process.env.API_URL?.trim()) {
    apiBase = process.env.API_URL.replace(/\/$/, "");
    if (!apiBase.endsWith("/v1")) apiBase = `${apiBase}/v1`;
  } else {
    process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:auth-${stamp}:`;
    process.env.APP_ENV = "development";
    const { connectRedis } = await import("../src/config/redis.js");
    const { createApp } = await import("../src/app.js");
    const { Server: SocketServer } = await import("socket.io");
    const { setSocketServer } = await import("../src/lib/socket.js");
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    const { prisma } = await import("../src/config/prisma.js");
    await connectRedis();
    const hasCategory = await prisma.serviceCategory.findFirst({ where: { isActive: true }, select: { id: true } });
    if (!hasCategory) {
      await prisma.serviceCategory.create({
        data: {
          slug: `auth-regression-${stamp}`,
          name: "Auth Regression",
          description: "Synthetic category for auth-flow regression",
          iconName: "wrench",
          baseRateCents: 2000,
          hourlyRateCents: 3000,
          distanceRateCents: 175,
          launchPhase: "MVP",
          isActive: true
        }
      });
    }
    const httpServer = createServer();
    const io = new SocketServer(httpServer, { cors: { origin: true } });
    setSocketServer(io);
    const app = createApp(io);
    httpServer.removeAllListeners("request");
    httpServer.on("request", app);
    await new Promise<void>((done) => httpServer.listen(0, "127.0.0.1", () => done()));
    const port = (httpServer.address() as AddressInfo).port;
    apiBase = `http://127.0.0.1:${port}/v1`;
    teardown = () => closeLocalTestResources({ server: httpServer, io });
  }
  const apiUrl = new URL(apiBase);
  if (apiUrl.hostname !== "127.0.0.1" && apiUrl.hostname !== "localhost") {
    throw new Error("REFUSED: authentication integration test only calls a loopback API.");
  }

  const emails = [
    `auth-test-${stamp}@example.com`,
    `auth-test-other-${stamp}@example.com`,
    `auth-worker-${stamp}@example.com`
  ];
  createdEmails = emails;
  const customerEmail = emails[0]!;
  const customerPhone = `+1555${String(stamp).slice(-7)}`;
  const password = "TestPass123!";

  const categoriesRes = await request("/gigs/categories");
  assert(categoriesRes.status === 200, "categories lookup failed");
  const categoryId = (categoriesRes.body.categories as Array<{ id: string }>)[0]?.id;
  assert(Boolean(categoryId), "seed categories required for auth tests");

  console.log("1. Customer email/password signup");
  const register = await request("/auth/register/customer", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Auth Test Customer",
      email: customerEmail,
      phoneNumber: customerPhone,
      password,
      confirmPassword: password,
      acceptTerms: true
    })
  });
  assert(register.status === 201, `register failed: ${register.status} ${JSON.stringify(register.body)}`);
  const token = register.body.token as string;
  const user = register.body.user as Json;
  assert(user.emailVerified === false, "new customer should require email verification");
  const customerRoles = user.roles as string[];
  assert(customerRoles.includes("CLIENT"), "customer registration should grant CLIENT");
  assert(user.accountStatus === "ACTIVE", "customer registration should be ACTIVE");
  const customerClaims = tokenClaims(token);
  assert(customerClaims.roles.includes("CLIENT"), "customer token should include CLIENT");
  assert(customerClaims.accountStatus === "ACTIVE", "customer token should be ACTIVE");

  console.log("2. Duplicate email prevention");
  const dupEmail = await request("/auth/register/customer", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Dup",
      email: customerEmail,
      phoneNumber: `+1555${String(stamp + 1).slice(-7)}`,
      password,
      confirmPassword: password,
      acceptTerms: true
    })
  });
  assert(dupEmail.status === 409, "duplicate email should be rejected");

  console.log("3. Login with existing account");
  const login = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: customerEmail, password })
  });
  assert(login.status === 200, "login should succeed for unverified user");
  const loginUser = login.body.user as Json;
  const loginToken = login.body.token as string;
  assert((loginUser.roles as string[]).includes("CLIENT"), "customer login should keep CLIENT");
  assert(loginUser.accountStatus === "ACTIVE", "customer login should keep ACTIVE");
  const loginClaims = tokenClaims(loginToken);
  assert(loginClaims.roles.includes("CLIENT") && loginClaims.accountStatus === "ACTIVE", "customer login token claims");

  console.log("4. Resend verification email");
  const resend = await request("/auth/verify-email/resend", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert(resend.status === 200, "resend verification should succeed");

  console.log("5. Phone OTP request + verify");
  const otpReq = await request("/auth/verify-phone/request", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ phoneNumber: customerPhone })
  });
  assert(otpReq.status === 200, `otp request failed: ${JSON.stringify(otpReq.body)}`);
  const devCode = otpReq.body.devCode as string | undefined;
  assert(Boolean(devCode), "dev OTP code should be returned in development");

  const otpConfirm = await request("/auth/verify-phone/confirm", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ phoneNumber: customerPhone, code: devCode })
  });
  assert(otpConfirm.status === 200, `otp confirm failed: ${JSON.stringify(otpConfirm.body)}`);
  const verifiedUser = otpConfirm.body.user as Json;
  assert(verifiedUser.phoneVerified === true, "phone should be verified");

  console.log("6. Duplicate phone prevention");
  const otherEmail = emails[1]!;
  const otherRegister = await request("/auth/register/customer", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Other User",
      email: otherEmail,
      phoneNumber: customerPhone,
      password,
      confirmPassword: password,
      acceptTerms: true
    })
  });
  assert(otherRegister.status === 409, "duplicate phone at signup should be rejected");

  console.log("7. Customer blocked from posting gigs before email verification");
  const startsAt = new Date(Date.now() + 2 * 86400000).toISOString();
  const createGig = await request("/gigs", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      serviceCategoryId: categoryId,
      title: "Auth gate test gig",
      description: "Need help moving a couch across town for testing verification gates.",
      estimatedHours: 2,
      urgency: "STANDARD",
      startsAt,
      location: {
        formattedAddress: "123 Main St, Atlanta, GA 30303",
        addressLine1: "123 Main St",
        city: "Atlanta",
        region: "GA",
        postalCode: "30303",
        country: "US",
        latitude: 33.749,
        longitude: -84.388
      }
    })
  });
  assert(createGig.status === 403, `unverified email customer should not post gigs (${createGig.status})`);

  console.log("8. Worker blocked from going online before verification + approval");
  const workerEmail = emails[2]!;
  const workerPhone = `+1666${String(stamp).slice(-7)}`;
  const tinyJpeg =
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGfAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z";
  const workerRegister = await request("/auth/register/worker", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Auth Test Worker",
      email: workerEmail,
      phoneNumber: workerPhone,
      password,
      confirmPassword: password,
      acceptTerms: true,
      bio: "Experienced helper available for local gigs around town every weekend.",
      serviceCategoryIds: [categoryId],
      city: "Atlanta",
      serviceArea: "Metro Atlanta",
      travelDistanceMiles: 15,
      workExperience: "Two years helping neighbors move furniture and run errands.",
      governmentIdAcknowledged: true,
      proofOfAddressAcknowledged: true,
      platformRulesAgreed: true,
      backgroundCheckConsent: true,
      governmentIdType: "NATIONAL_ID",
      profilePhotoDataUrl: tinyJpeg,
      governmentIdFrontDataUrl: tinyJpeg
    })
  });
  assert(workerRegister.status === 201, `worker register failed: ${JSON.stringify(workerRegister.body)}`);
  const workerToken = workerRegister.body.token as string;
  const workerUser = workerRegister.body.user as Json;
  assert((workerUser.roles as string[]).includes("WORKER"), "worker registration should grant WORKER");
  assert(workerUser.accountStatus === "PENDING_APPROVAL", "worker registration should stay pending");
  const workerClaims = tokenClaims(workerToken);
  assert(
    workerClaims.roles.includes("WORKER") && workerClaims.accountStatus === "PENDING_APPROVAL",
    "worker token claims"
  );

  console.log("9. Worker login");
  const workerLogin = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: workerEmail, password })
  });
  assert(workerLogin.status === 200, `worker login failed: ${workerLogin.status}`);
  const workerLoginUser = workerLogin.body.user as Json;
  const workerLoginClaims = tokenClaims(workerLogin.body.token as string);
  assert((workerLoginUser.roles as string[]).includes("WORKER"), "worker login should keep WORKER");
  assert(workerLoginUser.accountStatus === "PENDING_APPROVAL", "worker login should stay pending");
  assert(workerLoginClaims.accountStatus === "PENDING_APPROVAL", "worker login token stays pending");

  console.log("10. Suspended account cannot log in");
  const { prisma } = await import("../src/config/prisma.js");
  const suspended = await prisma.user.update({
    where: { email: customerEmail },
    data: { accountStatus: "SUSPENDED" }
  });
  assert(suspended.email === customerEmail, "suspended only the synthetic customer");
  const suspendedLogin = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: customerEmail, password })
  });
  assert(suspendedLogin.status === 403, `suspended login should be refused (${suspendedLogin.status})`);
  assert(suspendedLogin.body.code === "ACCOUNT_SUSPENDED", "suspended login code");
  assert(suspendedLogin.body.token == null, "suspended login must not issue a token");

  const goOnline = await request("/workers/availability", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${workerToken}` },
    body: JSON.stringify({
      serviceCategoryIds: [categoryId],
      latitude: 33.749,
      longitude: -84.388,
      travelDistanceMiles: 10,
      hourlyRateCents: 3500,
      minJobAmountCents: 5000
    })
  });
  assert(goOnline.status === 403, "unverified/unapproved worker should not go online");

  console.log("\nAll auth flow checks passed.");
  if (teardown) await teardown();
}

main()
  .catch((error) => {
    console.error("\nAuth flow test failed:", error instanceof Error ? error.message : "unknown");
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanupSyntheticUsers(createdEmails);
  });
