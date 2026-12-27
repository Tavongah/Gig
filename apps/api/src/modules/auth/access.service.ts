import { createHash, randomInt } from "node:crypto";
import { AuthProvider, CourierApprovalStatus, UserRole, type User } from "@prisma/client";
import { AppError } from "../../lib/errors.js";

export function normalizePhoneNumber(phone: string): string {
  let digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("+")) return digits;
  // Zimbabwe local mobile, with or without the leading 0.
  if (/^7\d{8}$/.test(digits)) return `+263${digits}`;
  if (/^07\d{8}$/.test(digits)) return `+263${digits.slice(1)}`;
  // United Kingdom local mobile.
  if (/^07\d{9}$/.test(digits)) return `+44${digits.slice(1)}`;
  // South Africa local mobile.
  if (/^0[6-8]\d{8}$/.test(digits)) return `+27${digits.slice(1)}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (digits.length === 12 && digits.startsWith("263")) return `+${digits}`;
  if (digits.length === 12 && digits.startsWith("44")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("27")) return `+${digits}`;
  return `+${digits}`;
}

/** MVP access gate: email verification + profile photo. */
export function assertClientCanPostGigs(
  user: Pick<User, "emailVerified" | "avatarUrl">
): void {
  if (!user.emailVerified) {
    throw new AppError("EMAIL_NOT_VERIFIED", 403, "EMAIL_NOT_VERIFIED", {
      email: "Verify your email before posting gigs."
    });
  }
  if (!user.avatarUrl) {
    throw new AppError("PROFILE_PHOTO_REQUIRED", 403, "PROFILE_PHOTO_REQUIRED", {
      avatarUrl: "Upload a profile photo before posting gigs."
    });
  }
}

export function assertWorkerCanGoOnline(
  user: Pick<User, "emailVerified" | "profileCompleted" | "roles" | "avatarUrl"> & {
    courierApprovalStatus?: CourierApprovalStatus | null;
  }
): void {
  if (!user.roles.includes(UserRole.WORKER)) {
    throw new AppError("FORBIDDEN", 403, "FORBIDDEN", { role: "Worker account required." });
  }
  if (!user.emailVerified) {
    throw new AppError("EMAIL_NOT_VERIFIED", 403, "EMAIL_NOT_VERIFIED", {
      email: "Verify your email before going online."
    });
  }
  // Profile photo is optional for couriers — do not block go-online / accept.
  if (!user.profileCompleted) {
    throw new AppError("PROFILE_INCOMPLETE", 403, "PROFILE_INCOMPLETE", {
      profile: "Complete your worker profile before going online."
    });
  }
  if (user.courierApprovalStatus === CourierApprovalStatus.PENDING) {
    throw new AppError("WORKER_PENDING_APPROVAL", 403, "WORKER_PENDING_APPROVAL", {
      status: "Your worker application is still under review."
    });
  }
  if (user.courierApprovalStatus === CourierApprovalStatus.REJECTED) {
    throw new AppError("WORKER_REJECTED", 403, "WORKER_REJECTED", {
      status: "Your worker application was not approved."
    });
  }
  if (user.courierApprovalStatus === CourierApprovalStatus.SUSPENDED) {
    throw new AppError("COURIER_SUSPENDED", 403, "COURIER_SUSPENDED", {
      status: "Courier access is suspended."
    });
  }
  if (user.courierApprovalStatus !== CourierApprovalStatus.APPROVED) {
    throw new AppError("WORKER_NOT_APPROVED", 403, "WORKER_NOT_APPROVED", {
      status: "Admin approval is required before going online."
    });
  }
}

export function assertWorkerCanAcceptGigs(
  user: Pick<User, "emailVerified" | "profileCompleted" | "roles" | "avatarUrl"> & {
    courierApprovalStatus?: CourierApprovalStatus | null;
  }
): void {
  assertWorkerCanGoOnline(user);
}

export function hashOtpCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function generateOtpCode(): string {
  return String(randomInt(100000, 999999));
}

export function mapAuthProvider(provider: "google" | "apple"): AuthProvider {
  return provider === "google" ? AuthProvider.GOOGLE : AuthProvider.APPLE;
}
