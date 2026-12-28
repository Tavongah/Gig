import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { env } from "../../config/env.js";
import { redis } from "../../config/redis.js";
import { isFirebaseConfigured } from "../../lib/firebase-admin.js";
import jwt from "jsonwebtoken";
import { requireAuth, requireDeleteAuth, requireLogoutAuth } from "../../middleware/auth.js";
import { denyAccessToken } from "./token-denylist.js";
import { disconnectSocketsForAccessToken } from "../realtime/realtime.service.js";
import { validateBody } from "../../middleware/validate.js";
import {
  createDevSession,
  changePassword,
  getAuthenticatedUser,
  login,
  logoutAllSessions,
  registerCustomer,
  registerWorker,
  requestPasswordReset,
  resetPassword,
  updateAuthenticatedProfile,
  updateUserAvatarFromDataUrl,
  createAvatarUploadSession,
  confirmAvatarUpload,
  deleteAuthenticatedAccount
} from "./auth.service.js";
import { isSpacesConfigured } from "../../lib/spaces.js";
import { completeUserProfile, loginWithSocialProvider } from "./social-auth.service.js";
import {
  requestPhoneOtp,
  requestEmailVerificationByEmail,
  resendEmailVerification,
  sendEmailVerification,
  verifyEmailToken,
  verifyPhoneOtp
} from "./verification.service.js";
import {
  changePasswordSchema,
  completeProfileSchema,
  customerRegisterSchema,
  forgotPasswordSchema,
  loginSchema,
  phoneOtpRequestSchema,
  phoneOtpVerifySchema,
  resetPasswordSchema,
  socialLoginSchema,
  workerRegisterSchema
} from "@gigflow/shared";

export const authRouter = Router();

function authSensitiveKey(req: { ip?: string; header: (name: string) => string | undefined }): string {
  if (env.NODE_ENV !== "production") {
    const ns = req.header("x-duts-test-ns") ?? "";
    if (/^[a-zA-Z0-9:_-]{1,80}$/.test(ns)) return `authns:${ns}`;
  }
  return `authip:${ipKeyGenerator(req.ip ?? "127.0.0.1")}`;
}

const authSensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === "production" ? 20 : 80,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: authSensitiveKey,
  store: new RedisStore({
    prefix: env.NODE_ENV === "production" ? "rl:auth:" : process.env.RATE_LIMIT_KEY_PREFIX || "rl:auth:",
    sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<number>
  })
});

authRouter.get("/config", (_req, res) => {
  res.json({
    firebaseConfigured: isFirebaseConfigured(),
    socialProviders: {
      google: isFirebaseConfigured(),
      apple: isFirebaseConfigured()
    }
  });
});

authRouter.get("/verify-email", async (req, res, next) => {
  try {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    await verifyEmailToken(token);
    const target = `${env.MOBILE_PUBLIC_URL}/?emailVerified=1`;
    res.redirect(target);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-email/request", authSensitiveLimiter, validateBody(forgotPasswordSchema), async (req, res, next) => {
  try {
    const result = await requestEmailVerificationByEmail(req.body.email);
    res.json({
      ...result,
      message: "If that email needs verification, a new link has been sent."
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/register/customer", validateBody(customerRegisterSchema), async (req, res, next) => {
  try {
    const session = await registerCustomer(req.body);
    res.status(201).json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/register/worker", validateBody(workerRegisterSchema), async (req, res, next) => {
  try {
    const session = await registerWorker(req.body);
    res.status(201).json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/login", authSensitiveLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const session = await login(req.body);
    res.json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/social", validateBody(socialLoginSchema), async (req, res, next) => {
  try {
    const session = await loginWithSocialProvider(req.body);
    res.json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/forgot-password", authSensitiveLimiter, validateBody(forgotPasswordSchema), async (req, res, next) => {
  try {
    const result = await requestPasswordReset(req.body.email);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/reset-password", authSensitiveLimiter, validateBody(resetPasswordSchema), async (req, res, next) => {
  try {
    const session = await resetPassword(req.body.token, req.body.password, req.body.confirmPassword);
    res.json(session);
  } catch (error) {
    next(error);
  }
});

const devSessionSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(100),
  role: z.nativeEnum(UserRole).default(UserRole.CLIENT)
});

authRouter.post("/session", validateBody(devSessionSchema), async (req, res, next) => {
  try {
    const session = await createDevSession(req.body);
    res.status(201).json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", requireLogoutAuth, async (req, res, next) => {
  try {
    const header = req.header("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (token) {
      const decoded = jwt.decode(token) as { exp?: number; sub?: string } | null;
      const expiresAtMs = decoded?.exp ? decoded.exp * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000;
      await denyAccessToken(token, expiresAtMs);
      await disconnectSocketsForAccessToken(token);
      if (decoded?.sub) {
        const pushToken = typeof req.body?.pushToken === "string" ? req.body.pushToken : "";
        if (pushToken) {
          const { unregisterDevicePushToken } = await import("../notifications/push.service.js");
          await unregisterDevicePushToken(decoded.sub, pushToken);
        }
      }
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

authRouter.delete("/me", requireDeleteAuth, async (req, res, next) => {
  try {
    const result = await deleteAuthenticatedAccount(req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.use(requireAuth);

authRouter.get("/me", async (req, res, next) => {
  try {
    const user = await getAuthenticatedUser(req.auth!.userId);
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  phoneNumber: z.string().trim().min(7).max(24).nullable().optional(),
  avatarUrl: z
    .string()
    .url("Avatar must be a valid URL")
    .max(2048, "Avatar URL is too long")
    .refine((value) => !value.toLowerCase().startsWith("data:"), {
      message: "Use the photo upload endpoint for profile pictures"
    })
    .nullable()
    .optional()
});

const avatarUploadSchema = z.object({
  imageDataUrl: z
    .string()
    .min(32, "Profile photo is required")
    .max(1_200_000, "Image is too large. Try a smaller photo.")
    .refine((value) => /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(value), {
      message: "Upload a JPEG, PNG, or WebP photo."
    })
});

const avatarConfirmSchema = z.object({
  objectKey: z.string().min(8).max(400)
});

authRouter.patch("/me", validateBody(updateProfileSchema), async (req, res, next) => {
  try {
    const user = await updateAuthenticatedProfile(req.auth!.userId, req.body);
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

authRouter.get("/me/avatar/upload-url", async (req, res, next) => {
  try {
    if (!isSpacesConfigured()) {
      res.status(503).json({
        success: false,
        error: "STORAGE_NOT_CONFIGURED",
        message: "Direct photo upload is temporarily unavailable."
      });
      return;
    }
    const session = await createAvatarUploadSession(req.auth!.userId);
    res.json(session);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/me/avatar/confirm", validateBody(avatarConfirmSchema), async (req, res, next) => {
  try {
    const user = await confirmAvatarUpload(req.auth!.userId, req.body.objectKey);
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/me/avatar", validateBody(avatarUploadSchema), async (req, res, next) => {
  try {
    const user = await updateUserAvatarFromDataUrl(req.auth!.userId, req.body.imageDataUrl);
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/change-password", validateBody(changePasswordSchema), async (req, res, next) => {
  try {
    const result = await changePassword(req.auth!.userId, req.body);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout-all", async (req, res, next) => {
  try {
    const result = await logoutAllSessions(req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-email/resend", authSensitiveLimiter, async (req, res, next) => {
  try {
    const result = await resendEmailVerification(req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-email/send", async (req, res, next) => {
  try {
    const user = await getAuthenticatedUser(req.auth!.userId);
    const result = await sendEmailVerification(user.id, user.email);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-phone/request", validateBody(phoneOtpRequestSchema), async (req, res, next) => {
  try {
    const result = await requestPhoneOtp(req.auth!.userId, req.body.phoneNumber);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/verify-phone/confirm", validateBody(phoneOtpVerifySchema), async (req, res, next) => {
  try {
    const result = await verifyPhoneOtp(req.auth!.userId, req.body.phoneNumber, req.body.code);
    const user = await getAuthenticatedUser(req.auth!.userId);
    res.json({ ...result, user });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/complete-profile", validateBody(completeProfileSchema), async (req, res, next) => {
  try {
    const user = await completeUserProfile(req.auth!.userId, req.body);
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

