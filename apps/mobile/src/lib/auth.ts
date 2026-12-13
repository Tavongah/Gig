import type { ApiUser } from "./api";

export type AccountStatus = "ACTIVE" | "SUSPENDED" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";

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
    user.workerProfile?.courierApprovalStatus === "APPROVED"
  );
}

export function workerGateStatus(user: ApiUser): "approved" | "pending" | "rejected" | "suspended" | null {
  if (!isWorkerUser(user)) {
    return null;
  }
  if (user.accountStatus === "SUSPENDED") {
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
 * A user who can shop stays in the shopping shell, including an approved
 * dual-role courier whose stored defaultRole is still WORKER.
 * Worker-only accounts (no CLIENT) keep WorkerTabs.
 */
export function defaultActiveRole(user: ApiUser): "CLIENT" | "WORKER" {
  if (isCustomerUser(user)) {
    return "CLIENT";
  }
  if (user.defaultRole === "WORKER" && isWorkerUser(user)) {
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
      user.workerProfile?.courierApprovalStatus === "APPROVED"
  );
}

/** True when the user has no avatar — informational only; not a courier eligibility gate. */
export function needsProfilePhoto(user: ApiUser): boolean {
  return !user.avatarUrl;
}
