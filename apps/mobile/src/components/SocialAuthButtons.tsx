import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as AppleAuthentication from "expo-apple-authentication";
import { api } from "../lib/api";
import { defaultActiveRole } from "../lib/auth";
import {
  clearPendingSocialAuth,
  completePendingRedirectSignIn,
  isFirebaseClientConfigured,
  readPendingSocialAuth,
  signInWithApplePopup,
  signInWithGooglePopup
} from "../lib/firebase-auth";
import { DUTS } from "../lib/theme";
import { useSessionStore } from "../stores/session.store";
import { AppleIcon, GoogleIcon } from "./SocialProviderIcons";

interface SocialAuthButtonsProps {
  intendedRole?: "CLIENT" | "WORKER";
  disabled?: boolean;
  layout?: "row" | "stack";
}

function SocialAuthButton({
  label,
  icon,
  onPress,
  disabled,
  loading,
  compact
}: {
  label: string;
  icon: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
}) {
  const isDisabled = disabled || loading;

  return (
    <Pressable
      disabled={isDisabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      className={`min-h-[48px] flex-row items-center justify-center gap-2 rounded-2xl border border-border bg-card px-3 py-3.5 active:opacity-90 ${
        compact ? "flex-1" : "w-full"
      } ${isDisabled ? "opacity-60" : ""}`}
    >
      {loading ? (
        <ActivityIndicator size="small" color={DUTS.purple} />
      ) : (
        <View className="shrink-0">{icon}</View>
      )}
      <Text
        className={`font-semibold text-ink ${compact ? "text-[11px] leading-4" : "text-sm"}`}
        numberOfLines={2}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SocialAuthButtons({
  intendedRole = "CLIENT",
  disabled = false,
  layout = "row"
}: SocialAuthButtonsProps) {
  const setSession = useSessionStore((state) => state.setSession);
  const setActiveRole = useSessionStore((state) => state.setActiveRole);
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [completingRedirect, setCompletingRedirect] = useState(Platform.OS === "web");
  const configQuery = useQuery({
    queryKey: ["auth-config"],
    queryFn: () => api.getAuthConfig()
  });

  const socialMutation = useMutation({
    mutationFn: async (provider: "google" | "apple") => {
      const idToken =
        provider === "google"
          ? await signInWithGooglePopup(intendedRole)
          : await signInWithApplePopup(intendedRole);
      return api.socialLogin({ provider, idToken, intendedRole });
    },
    onSuccess: (session) => {
      clearPendingSocialAuth();
      setSession(session);
      setActiveRole(defaultActiveRole(session.user));
    }
  });

  useEffect(() => {
    if (Platform.OS !== "web") {
      setCompletingRedirect(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const pending = await completePendingRedirectSignIn();
        if (!pending || cancelled) return;
        const stored = readPendingSocialAuth();
        clearPendingSocialAuth();
        const session = await api.socialLogin({
          provider: pending.provider,
          idToken: pending.idToken,
          intendedRole: stored?.intendedRole ?? intendedRole
        });
        if (cancelled) return;
        setSession(session);
        setActiveRole(defaultActiveRole(session.user));
      } catch (error) {
        if (!cancelled) {
          setRedirectError(error instanceof Error ? error.message : "Sign-in failed. Try again.");
        }
      } finally {
        if (!cancelled) setCompletingRedirect(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Complete a Firebase redirect exactly once when this screen mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clientReady = isFirebaseClientConfigured();
  const serverReady = Boolean(configQuery.data?.firebaseConfigured);
  const firebaseReady = clientReady && serverReady;
  const isPending = socialMutation.isPending || completingRedirect;
  const pendingProvider = socialMutation.variables;
  const authError = redirectError ?? socialMutation.error?.message ?? null;
  const showGoogle = Platform.OS === "web" || Platform.OS === "ios";
  const showApple = Platform.OS === "web" || Platform.OS === "ios";
  const stacked = Platform.OS === "ios" || layout === "stack";

  if (!showGoogle && !showApple) {
    return null;
  }

  const buttons = (
    <>
      {showGoogle ? (
        <SocialAuthButton
          compact={!stacked}
          label="Continue with Google"
          icon={<GoogleIcon size={20} />}
          onPress={() => {
            setRedirectError(null);
            socialMutation.mutate("google");
          }}
          disabled={disabled || !firebaseReady || isPending}
          loading={completingRedirect || (isPending && pendingProvider === "google")}
        />
      ) : null}
      {showApple && Platform.OS === "ios" ? (
        <View className={!firebaseReady || disabled || isPending ? "opacity-60" : undefined}>
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={16}
            style={{ width: "100%", height: 48 }}
            onPress={() => {
              if (disabled || !firebaseReady || isPending) return;
              setRedirectError(null);
              socialMutation.mutate("apple");
            }}
          />
        </View>
      ) : null}
      {showApple && Platform.OS !== "ios" ? (
        <SocialAuthButton
          compact={!stacked}
          label="Continue with Apple"
          icon={<AppleIcon size={20} />}
          onPress={() => {
            setRedirectError(null);
            socialMutation.mutate("apple");
          }}
          disabled={disabled || !firebaseReady || isPending}
          loading={completingRedirect || (isPending && pendingProvider === "apple")}
        />
      ) : null}
    </>
  );

  return (
    <View className="gap-3">
      <View className={stacked ? "gap-3" : "flex-row gap-3"}>{buttons}</View>
      {__DEV__ && !firebaseReady ? (
        <Text className="text-center text-xs leading-5 text-muted">
          {!clientReady && !serverReady
            ? "Add Firebase keys to apps/mobile/.env and apps/api/.env, then restart Expo and the API. See FIREBASE_SETUP.md."
            : !clientReady
              ? "Add EXPO_PUBLIC_FIREBASE_* keys to apps/mobile/.env and restart Expo. See FIREBASE_SETUP.md."
              : "Add FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY to apps/api/.env and restart the API."}
        </Text>
      ) : null}
      {authError ? <Text className="text-sm text-danger">{authError}</Text> : null}
    </View>
  );
}
