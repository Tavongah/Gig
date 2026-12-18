/**
 * Phase 8: production must not reveal OTP codes or apply test financial effects.
 *
 * Run: npx tsx scripts/test-release-boundaries.ts
 */
process.env.NODE_ENV = "production";
process.env.LOG_VERIFICATION_TO_CONSOLE = "true";
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import assert from "node:assert/strict";

assertLocalRegressionDatabase();

const email = "phase8-boundary@example.com";

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { requestPhoneOtp } = await import("../src/modules/auth/verification.service.js");
  const { AppError } = await import("../src/lib/errors.js");
  const { createAuthorization, handleProviderWebhook, testOnlyFinancialEffectsPermitted } = await import(
    "../src/modules/bigie/provider-authorization.service.js"
  );
  const { activatePolicy } = await import("../src/modules/bigie/finance.service.js");
  const { buyAndDeliverIntakeOpen } = await import("../src/modules/bigie/commercial-activation.service.js");

  assert.equal(testOnlyFinancialEffectsPermitted(), false);
  await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
  const user = await prisma.user.create({
    data: { email, fullName: "Phase8 Boundary", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
  });
  const otp = await requestPhoneOtp(user.id, "+263771008008");
  assert.equal(otp.ok, true);
  assert.equal(otp.devCode, undefined);
  console.log("PASS production does not return a phone code");

  await assert.rejects(() => handleProviderWebhook(Buffer.from("{}"), undefined), (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, "NOT_FOUND");
    return true;
  });
  await assert.rejects(
    () => createAuthorization(user.id, { component: "DELIVERY", bookingId: "00000000-0000-4000-8000-000000000001", idempotencyKey: "phase8" }),
    (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.code, "NOT_FOUND");
      return true;
    }
  );
  await assert.rejects(() => activatePolicy(user.id, "00000000-0000-4000-8000-000000000002"), (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, 409);
    assert.equal(error.code, "COMMISSION_ACTIVATION_LOCKED");
    return true;
  });
  assert.equal(await buyAndDeliverIntakeOpen(), false);
  console.log("PASS production refuses mock charges, commission activation, and Buy & Deliver intake");

  process.env.NODE_ENV = "test";
  assert.equal(testOnlyFinancialEffectsPermitted(), true);
  await assert.rejects(() => handleProviderWebhook(Buffer.from("{}"), undefined), (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.code, "PROVIDER_WEBHOOK_UNAVAILABLE");
    return true;
  });
  console.log("PASS the test process still reaches webhook verification");

  await prisma.user.deleteMany({ where: { id: user.id } });
  await closeLocalTestResources();
  console.log(JSON.stringify({ ok: true, passed: 3 }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : "release boundary test failed");
  process.exitCode = 1;
});
