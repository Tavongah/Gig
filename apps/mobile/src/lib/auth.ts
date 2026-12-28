import type { ApiUser } from "./api";

export type AccountStatus = "ACTIVE" | "SUSPENDED" | "DELETED" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";

export type AuthStep = "account" | "email" | "phone" | "profile" | "ready";

export function isWorkerUser(user: ApiUser): boolean {
  return user.roles.includes("WORKER");
}

export function isCustomerUser(user: ApiUser): boolean {
  return user.roles.includes("CLIENT");
}

export function isApprovedWorker(user: ApiUser): boolean {
  return (
    isWorkerUser(user) &&
    user.accountStatus !== "SUSPENDED" &&
    user.accountStatus !== "DELETED" &&
    user.workerProfile?.courierApprovalStatus === "APPROVED"
  );
}

export function workerGateStatus(user: ApiUser): "approved" | "pending" | "rejected" | "suspended" | null {
  if (!isWorkerUser(user)) {
    return null;
  }
  if (user.accountStatus === "SUSPENDED" || user.accountStatus === "DELETED") {
    return "suspended";
  }
  switch (user.workerProfile?.courierApprovalStatus) {
    case "APPROVED":
      return "approved";
    case "PENDING":
      return "pending";
    case "REJECTED":
      return "rejected";
    case "SUSPENDED":
      return "suspended";
    default:
      return "pending";
  }
}

/**
 * Shell choice only. Does not write User.defaultRole.
 * Ordinary authenticated users always enter the customer shopping shell,
 * including legacy courier-only accounts and dual-role couriers whose stored
 * defaultRole is still WORKER. Courier tools stay in Account > Courier Center.
 * WorkerTabs is not the default homepage.
 */
export function defaultActiveRole(_user: ApiUser): "CLIENT" | "WORKER" {
  return "CLIENT";
}

/**
 * Completing a profile may still send this preference to the API.
 * It must not force the shopping shell into WorkerTabs.
 */
export function completeProfileRoleDefault(user: ApiUser): "CLIENT" | "WORKER" {
  if (isWorkerUser(user) && !isCustomerUser(user)) return "WORKER";
  if (user.defaultRole === "WORKER" && isWorkerUser(user) && !isCustomerUser(user)) {
    return "WORKER";
  }
  return "CLIENT";
}

export function needsEmailVerification(user: ApiUser): boolean {
  return user.authProvider === "EMAIL" && !user.emailVerified;
}

/** Phone verification is deferred for MVP launch. Kept for a later release. */
export function needsPhoneVerification(_user: ApiUser): boolean {
  return false;
}

export function isApplePlaceholderEmail(email: string): boolean {
  return email.endsWith("@apple.private.gigflow.local");
}

export function needsProfileCompletion(user: ApiUser): boolean {
  return !user.profileCompleted || isApplePlaceholderEmail(user.email);
}

export function getAuthStep(user: ApiUser): AuthStep {
  if (needsEmailVerification(user)) return "email";
  if (needsProfileCompletion(user)) return "profile";
  return "ready";
}

export function canCustomerPostGigs(user: ApiUser): boolean {
  return Boolean(user.emailVerified && user.avatarUrl);
}

export function canWorkerGoOnline(user: ApiUser): boolean {
  return Boolean(
    user.emailVerified &&
      user.profileCompleted &&
      user.accountStatus !== "SUSPENDED" &&
      user.accountStatus !== "DELETED" &&
      user.workerProfile?.courierApprovalStatus === "APPROVED"
  );
}

/** True when the user has no avatar — informational only; not a courier eligibility gate. */
export function needsProfilePhoto(user: ApiUser): boolean {
  return !user.avatarUrl;
}
