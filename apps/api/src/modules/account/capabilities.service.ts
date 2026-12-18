import {
  BIGIE_TRANSPORT_METHODS,
  isBigieCustomerAccessAllowed,
  parseBigieEnabled,
  type BigieTransportMethod
} from "@gigflow/shared";
import type { AccountStatus, BigieTransportStatus, CourierApprovalStatus, HelperStatus, SellerStatus } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { workEligible } from "../bigie/identity.service.js";
import { AppError } from "../../lib/errors.js";

/**
 * Read-only account capability summary.
 * Derived from User, Seller.ownerUserId, HelperProfile, BigieTransportProfile, and WorkerProfile.
 * This is not authorization. Route guards stay on the existing routes.
 * Does not write roles, accountStatus, deliveryEligible, transportMode, or approvals.
 * Merchant.ownerUserId is not a seller approval.
 */

export const CAPABILITY_STATES = [
  "NOT_APPLIED",
  "NEEDS_REVIEW",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "SUSPENDED",
  "UNAVAILABLE"
] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];

export interface AccountCapabilities {
  shopping: { state: CapabilityState };
  seller: { state: CapabilityState; selfService: false };
  bigie: {
    available: boolean;
    customer: { state: CapabilityState };
    provider: { state: CapabilityState };
    transports: Array<{ method: BigieTransportMethod; state: CapabilityState }>;
  };
  courier: { state: CapabilityState; deliveryEligible: boolean };
  affiliate: { state: "UNAVAILABLE"; implemented: false };
  earnings: { state: "UNAVAILABLE"; implemented: false };
  accountStatus: AccountStatus;
  globallyRestricted: boolean;
  admin: false;
}

function sellerCapability(status: SellerStatus): CapabilityState {
  if (status === "ACTIVE") return "APPROVED";
  if (status === "PENDING") return "PENDING";
  return "SUSPENDED";
}

/** Strongest genuine seller state. Does not count shops. */
export function strongestSellerCapability(statuses: readonly SellerStatus[]): CapabilityState {
  if (statuses.length === 0) return "NOT_APPLIED";
  const rank: Record<CapabilityState, number> = {
    APPROVED: 3,
    PENDING: 2,
    SUSPENDED: 1,
    REJECTED: 0,
    NEEDS_REVIEW: 0,
    NOT_APPLIED: -1,
    UNAVAILABLE: -2
  };
  let best: CapabilityState = "NOT_APPLIED";
  for (const status of statuses) {
    const mapped = sellerCapability(status);
    if (rank[mapped] > rank[best]) best = mapped;
  }
  return best;
}

/** A profile with a null column needs review. Null is never APPROVED. No profile is NOT_APPLIED. */
function courierCapability(
  profile: { courierApprovalStatus: CourierApprovalStatus | null } | null | undefined
): CapabilityState {
  if (!profile) return "NOT_APPLIED";
  switch (profile.courierApprovalStatus) {
    case "PENDING":
      return "PENDING";
    case "APPROVED":
      return "APPROVED";
    case "REJECTED":
      return "REJECTED";
    case "SUSPENDED":
      return "SUSPENDED";
    case null:
      return "NEEDS_REVIEW";
    default:
      return "UNAVAILABLE";
  }
}

function rowState(status: HelperStatus | BigieTransportStatus, globallyRestricted: boolean): CapabilityState {
  if (status === "DRAFT") return "PENDING";
  if (status === "CORRECTIONS_REQUIRED") return "NEEDS_REVIEW";
  if (globallyRestricted && status === "APPROVED") return "SUSPENDED";
  return status;
}

export async function getAccountCapabilities(userId: string): Promise<AccountCapabilities> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      accountStatus: true,
      workerProfile: { select: { deliveryEligible: true, courierApprovalStatus: true } },
      helperProfile: {
        select: {
          status: true,
          identityVerifiedAt: true,
          dateOfBirth: true,
          transports: { select: { method: true, status: true } }
        }
      },
      ownedSellers: { select: { status: true } }
    }
  });
  if (!user) throw new AppError("Not authenticated.", 401, "UNAUTHENTICATED");

  const globallyRestricted = user.accountStatus === "SUSPENDED";
  const shopping: CapabilityState = globallyRestricted ? "SUSPENDED" : "APPROVED";

  const available = parseBigieEnabled(process.env.BIGIE_ENABLED);
  const providerListed = available && isBigieCustomerAccessAllowed(userId, process.env);
  const bigieCustomer: CapabilityState = !available
    ? "UNAVAILABLE"
    : globallyRestricted
      ? "SUSPENDED"
      : "APPROVED";

  const provider: CapabilityState = !providerListed
    ? "UNAVAILABLE"
    : user.helperProfile
      ? user.helperProfile.status === "APPROVED" && !workEligible(user.helperProfile)
        ? "PENDING"
        : rowState(user.helperProfile.status, globallyRestricted)
      : "NOT_APPLIED";

  const transportByMethod = new Map(user.helperProfile?.transports.map((row) => [row.method, row.status]) ?? []);
  const transports = BIGIE_TRANSPORT_METHODS.map((method) => {
    if (!providerListed) return { method, state: "UNAVAILABLE" as const };
    const status = transportByMethod.get(method);
    return { method, state: status ? rowState(status, globallyRestricted) : ("NOT_APPLIED" as const) };
  });

  return {
    shopping: { state: shopping },
    seller: {
      state: strongestSellerCapability(user.ownedSellers.map((seller) => seller.status)),
      selfService: false
    },
    bigie: {
      available,
      customer: { state: bigieCustomer },
      provider: { state: provider },
      transports
    },
    courier: {
      state: courierCapability(user.workerProfile),
      deliveryEligible: Boolean(user.workerProfile?.deliveryEligible)
    },
    affiliate: { state: "UNAVAILABLE", implemented: false },
    earnings: { state: "UNAVAILABLE", implemented: false },
    accountStatus: user.accountStatus,
    globallyRestricted,
    admin: false
  };
}
