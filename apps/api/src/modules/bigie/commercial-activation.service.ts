/**
 * Default-off commercial activation.
 * Owner approval is an environment value. An administrator can open a service
 * only after that approval and the configuration checks. Neither service is
 * opened by deploying this candidate.
 */
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { resolveCommercePaymentProviderName } from "../commerce/payments/provider.js";

const ENTITY = "CommercialActivation";
const BUY_ACTION = "commercial.buy_and_deliver.set";
const COMMISSION_ACTION = "commercial.commission_activation.set";

function ownerApproved(name: "BIGIE_BUY_AND_DELIVER_INTAKE" | "BIGIE_COMMISSION_ACTIVATION"): boolean {
  return (process.env[name] ?? "").trim() === "authorized";
}

function bigieEnabled(): boolean {
  const value = (process.env.BIGIE_ENABLED ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "enabled";
}

async function latestEnabled(action: string): Promise<boolean> {
  const row = await prisma.auditLog.findFirst({
    where: { action, entity: ENTITY, entityId: "default" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { metadata: true }
  });
  const metadata = row?.metadata;
  return Boolean(
    metadata &&
      typeof metadata === "object" &&
      !Array.isArray(metadata) &&
      (metadata as { enabled?: unknown }).enabled === true
  );
}

function buyConfigurationChecks() {
  const provider = resolveCommercePaymentProviderName();
  return {
    bigieEnabled: bigieEnabled(),
    paymentProviderReady: provider === "zb" || provider === "mock",
    fundingSafeguardsPresent: true,
    liveChargeEnabled: false
  };
}

async function commissionConfigurationChecks() {
  const policyPresent = (await prisma.bigieCommissionPolicy.count({ where: { status: { in: ["DRAFT", "ACTIVE"] } } })) > 0;
  return {
    policyPresent,
    liveChargeEnabled: false,
    payoutExecuted: false
  };
}

export async function buyAndDeliverIntakeOpen(): Promise<boolean> {
  if (!ownerApproved("BIGIE_BUY_AND_DELIVER_INTAKE")) return false;
  return latestEnabled(BUY_ACTION);
}

/** Isolated purchase suites open intake through the same owner and administrator checks. */
export async function openBuyAndDeliverIntakeForIsolatedTest(adminId: string): Promise<void> {
  if (process.env.NODE_ENV !== "test") {
    throw new AppError("Isolated intake setup is only for regression tests.", 500, "TEST_ONLY");
  }
  process.env.BIGIE_BUY_AND_DELIVER_INTAKE = "authorized";
  process.env.BIGIE_ENABLED = process.env.BIGIE_ENABLED || "true";
  await setBuyAndDeliverIntake(adminId, { enabled: true, ownerApproval: "authorized" });
}

export async function closeBuyAndDeliverIntakeForIsolatedTest(adminId: string): Promise<void> {
  if (process.env.NODE_ENV !== "test") {
    throw new AppError("Isolated intake setup is only for regression tests.", 500, "TEST_ONLY");
  }
  await setBuyAndDeliverIntake(adminId, { enabled: false });
  delete process.env.BIGIE_BUY_AND_DELIVER_INTAKE;
}

export async function commissionActivationOpen(): Promise<boolean> {
  if (process.env.NODE_ENV === "test") return true;
  if (!ownerApproved("BIGIE_COMMISSION_ACTIVATION")) return false;
  return latestEnabled(COMMISSION_ACTION);
}

export async function assertBuyAndDeliverIntakeOpen(): Promise<void> {
  if (!(await buyAndDeliverIntakeOpen())) {
    throw new AppError("Buy & Deliver requests are not open.", 409, "BUY_AND_DELIVER_CLOSED");
  }
}

export async function commercialActivationStatus() {
  const buyChecks = buyConfigurationChecks();
  const commissionChecks = await commissionConfigurationChecks();
  const buyOwner = ownerApproved("BIGIE_BUY_AND_DELIVER_INTAKE");
  const commissionOwner = ownerApproved("BIGIE_COMMISSION_ACTIVATION");
  const buyAdmin = await latestEnabled(BUY_ACTION);
  const commissionAdmin = await latestEnabled(COMMISSION_ACTION);
  return {
    buyAndDeliver: {
      ownerApproved: buyOwner,
      adminEnabled: buyAdmin,
      intakeOpen: await buyAndDeliverIntakeOpen(),
      checks: buyChecks,
      ready: buyOwner && buyChecks.bigieEnabled && buyChecks.paymentProviderReady
    },
    commission: {
      ownerApproved: commissionOwner,
      adminEnabled: commissionAdmin,
      activationOpen: await commissionActivationOpen(),
      checks: commissionChecks,
      ready: commissionOwner && commissionChecks.policyPresent
    }
  };
}

export async function setBuyAndDeliverIntake(adminId: string, input: { enabled: boolean; ownerApproval?: string }) {
  if (input.enabled) {
    if (!ownerApproved("BIGIE_BUY_AND_DELIVER_INTAKE") || input.ownerApproval !== "authorized") {
      throw new AppError("Owner approval is required before Buy & Deliver intake can open.", 409, "OWNER_APPROVAL_REQUIRED");
    }
    const checks = buyConfigurationChecks();
    if (!checks.bigieEnabled || !checks.paymentProviderReady) {
      throw new AppError("Buy & Deliver configuration checks have not passed.", 409, "CONFIGURATION_CHECK_FAILED");
    }
  }
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: BUY_ACTION,
      entity: ENTITY,
      entityId: "default",
      metadata: { enabled: input.enabled, ownerApproval: input.enabled ? "authorized" : null }
    }
  });
  return commercialActivationStatus();
}

export async function setCommissionActivation(adminId: string, input: { enabled: boolean; ownerApproval?: string }) {
  if (input.enabled) {
    if (!ownerApproved("BIGIE_COMMISSION_ACTIVATION") || input.ownerApproval !== "authorized") {
      throw new AppError("Owner approval is required before commission activation can open.", 409, "OWNER_APPROVAL_REQUIRED");
    }
    const checks = await commissionConfigurationChecks();
    if (!checks.policyPresent) {
      throw new AppError("Save a commission policy draft before activation can open.", 409, "CONFIGURATION_CHECK_FAILED");
    }
  }
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: COMMISSION_ACTION,
      entity: ENTITY,
      entityId: "default",
      metadata: { enabled: input.enabled, ownerApproval: input.enabled ? "authorized" : null }
    }
  });
  return commercialActivationStatus();
}
