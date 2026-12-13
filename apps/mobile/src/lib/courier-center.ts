import type { AccountCapabilities, ApiUser, CapabilityState } from "./api";

export type CourierCenterAccess = {
  openCenter: boolean;
  assignmentTools: boolean;
  earningsAndHistory: boolean;
  goOnline: boolean;
  state: CapabilityState | "UNKNOWN";
};

/**
 * Courier Center visibility. Hidden buttons are not authorization.
 * Server routes still fail closed on courierApprovalStatus.
 */
export function courierCenterAccess(
  summary: AccountCapabilities | undefined,
  failed: boolean,
  profileCourierStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null
): CourierCenterAccess {
  if (failed || !summary) {
    return {
      openCenter: false,
      assignmentTools: false,
      earningsAndHistory: false,
      goOnline: false,
      state: "UNKNOWN"
    };
  }
  if (profileCourierStatus && profileCourierStatus !== "APPROVED") {
    return {
      openCenter: false,
      assignmentTools: false,
      earningsAndHistory: false,
      goOnline: false,
      state: profileCourierStatus
    };
  }
  if (summary.globallyRestricted) {
    return {
      openCenter: false,
      assignmentTools: false,
      earningsAndHistory: false,
      goOnline: false,
      state: summary.courier.state
    };
  }
  const approved = summary.courier.state === "APPROVED";
  const eligible = approved && summary.courier.deliveryEligible;
  return {
    openCenter: approved,
    assignmentTools: eligible,
    earningsAndHistory: approved,
    goOnline: eligible,
    state: summary.courier.state
  };
}

export function courierRowDetail(state: CapabilityState | undefined, pending: boolean, failed: boolean): string {
  if (pending) return "Loading";
  if (failed) return "Status didn't load";
  switch (state) {
    case "NOT_APPLIED":
      return "Become a courier";
    case "PENDING":
      return "Under review";
    case "APPROVED":
      return "Courier Center";
    case "REJECTED":
      return "Not approved";
    case "SUSPENDED":
      return "Suspended";
    case "NEEDS_REVIEW":
      return "Needs review";
    default:
      return "Not available";
  }
}

export function prefersShoppingShell(user: Pick<ApiUser, "roles">): boolean {
  return (user.roles ?? []).includes("CLIENT");
}
