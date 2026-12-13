import { create } from "zustand";
import { api, type ApiSession, type ApiUser } from "../lib/api";
import { authStorage } from "../lib/auth-storage";
import { defaultActiveRole } from "../lib/auth";
import { registerSessionInvalidationHandler } from "../lib/session-invalidation";

interface SessionState {
  session: ApiSession | null;
  profile: ApiUser | null;
  activeRole: "CLIENT" | "WORKER";
  onboardingComplete: boolean;
  hydrated: boolean;
  /** Bumps on sign-in and invalidation so in-flight old-session writes cannot apply. */
  sessionEpoch: number;
  bootstrap: () => Promise<void>;
  setSession: (session: ApiSession) => void;
  setProfile: (profile: ApiUser) => void;
  setActiveRole: (role: "CLIENT" | "WORKER") => void;
  setOnboardingComplete: (complete: boolean) => void;
  signOut: () => Promise<void>;
  /** Clears local session after password change/reset without snapshotting cart. */
  clearSessionAfterCredentialChange: () => Promise<void>;
}

let invalidating = false;

export const useSessionStore = create<SessionState>((set, get) => ({
  session: null,
  profile: null,
  activeRole: "CLIENT",
  onboardingComplete: false,
  hydrated: false,
  sessionEpoch: 0,
  bootstrap: async () => {
    const token = await authStorage.getToken();
    if (!token) {
      set({ hydrated: true });
      return;
    }

    try {
      const { user } = await api.getMe(token);
      set({
        session: { token, user },
        profile: user,
        activeRole: defaultActiveRole(user),
        onboardingComplete: Boolean(user.profileCompleted),
        hydrated: true
      });
    } catch {
      await authStorage.clearToken();
      set({ session: null, profile: null, hydrated: true, sessionEpoch: get().sessionEpoch + 1 });
    }
  },
  setSession: (session) => {
    void authStorage.setToken(session.token);
    set({
      session,
      profile: session.user,
      onboardingComplete: Boolean(session.user.profileCompleted),
      activeRole: defaultActiveRole(session.user),
      sessionEpoch: get().sessionEpoch + 1
    });
  },
  setProfile: (profile) => {
    const current = get().session;
    if (!current?.token || current.user.id !== profile.id) return;
    set({
      profile,
      session: { ...current, user: profile },
      onboardingComplete: Boolean(profile.profileCompleted)
    });
  },
  setActiveRole: (activeRole) => set({ activeRole }),
  setOnboardingComplete: (onboardingComplete) => set({ onboardingComplete }),
  signOut: async () => {
    const userId = get().session?.user.id;
    if (userId) {
      try {
        const { saveAccountCartSnapshot } = await import("./commerce-cart.store");
        await saveAccountCartSnapshot(userId);
      } catch {
        // keep sign-out going even if cart snapshot fails
      }
    }
    const token = get().session?.token;
    if (token) {
      try {
        const { unregisterPushNotifications } = await import("../lib/push");
        await unregisterPushNotifications(token);
      } catch {
        // ignore push cleanup errors
      }
      try {
        await api.logout(token);
      } catch {
        // ignore network errors on logout
      }
    }
    await authStorage.clearToken();
    if (typeof window !== "undefined" && typeof window.history?.replaceState === "function") {
      window.history.replaceState(null, "", "/");
    }
    set({
      session: null,
      profile: null,
      activeRole: "CLIENT",
      onboardingComplete: false,
      sessionEpoch: get().sessionEpoch + 1
    });
  },
  clearSessionAfterCredentialChange: async () => {
    if (invalidating) return;
    invalidating = true;
    const token = get().session?.token;
    try {
      const { releaseWorkingCartAfterInvalidation } = await import("./commerce-cart.store");
      await releaseWorkingCartAfterInvalidation();
    } catch {
      // keep invalidation going even if cart reset fails
    }
    if (token) {
      try {
        await api.logout(token);
      } catch {
        // token is already invalid after sessionVersion bump
      }
    }
    try {
      await authStorage.clearToken();
      if (typeof window !== "undefined" && typeof window.history?.replaceState === "function") {
        window.history.replaceState(null, "", "/");
      }
      set({
        session: null,
        profile: null,
        activeRole: "CLIENT",
        onboardingComplete: false,
        sessionEpoch: get().sessionEpoch + 1
      });
    } finally {
      invalidating = false;
    }
  }
}));

registerSessionInvalidationHandler((failedToken) => {
  const current = useSessionStore.getState();
  if (!current.session?.token || current.session.token !== failedToken) return;
  void current.clearSessionAfterCredentialChange();
});
