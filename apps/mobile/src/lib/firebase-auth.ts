import Constants from "expo-constants";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import {
  AuthRequest,
  exchangeCodeAsync,
  ResponseType
} from "expo-auth-session";
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithCredential,
  signInWithPopup
} from "firebase/auth";

WebBrowser.maybeCompleteAuthSession();

type FirebaseExtras = {
  firebaseApiKey?: string;
  firebaseAuthDomain?: string;
  firebaseProjectId?: string;
  firebaseAppId?: string;
  googleIosClientId?: string;
  googleWebClientId?: string;
  googleIosUrlScheme?: string;
};

function getExtras(): FirebaseExtras {
  return (Constants.expoConfig?.extra ?? {}) as FirebaseExtras;
}

export function isFirebaseClientConfigured(): boolean {
  const extra = getExtras();
  return Boolean(
    extra.firebaseApiKey &&
      extra.firebaseAuthDomain &&
      extra.firebaseProjectId &&
      extra.firebaseAppId
  );
}

export function useFirebaseConfigured(): boolean {
  return isFirebaseClientConfigured();
}

export async function completePendingRedirectSignIn(): Promise<{
  idToken: string;
  provider: "google" | "apple";
} | null> {
  return null;
}

export function readPendingSocialAuth(): { provider: "google" | "apple"; intendedRole: "CLIENT" | "WORKER" } | null {
  return null;
}

export function clearPendingSocialAuth(): void {
  /* native apps do not use the web redirect helper */
}

function getFirebaseAuth() {
  const extra = getExtras();
  if (!isFirebaseClientConfigured()) {
    throw new Error("Firebase is not configured for this build.");
  }

  const config = {
    apiKey: extra.firebaseApiKey,
    authDomain: extra.firebaseAuthDomain,
    projectId: extra.firebaseProjectId,
    appId: extra.firebaseAppId
  };

  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  return getAuth(app);
}

function mapFirebaseAuthError(error: unknown, providerLabel: string): Error {
  const code =
    typeof error === "object" && error && "code" in error ? String((error as { code: string }).code) : "";

  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return new Error(`${providerLabel} sign-in was canceled.`);
  }
  if (code === "auth/popup-blocked") {
    return new Error(`${providerLabel} sign-in popup was blocked. Allow popups for this site and try again.`);
  }
  if (code === "auth/unauthorized-domain") {
    return new Error(
      "This domain is not authorized for Firebase sign-in. Add app.duts.tech under Authentication → Settings → Authorized domains."
    );
  }
  if (code === "auth/network-request-failed") {
    return new Error("Unable to reach the sign-in service. Check your internet connection and try again.");
  }
  if (code === "auth/invalid-credential" || code === "auth/user-token-expired" || code === "auth/invalid-user-token") {
    return new Error(`${providerLabel} sign-in expired. Try again.`);
  }
  if (code === "auth/user-disabled") {
    return new Error("This account has been disabled. Contact support.");
  }
  if (code === "auth/account-exists-with-different-credential") {
    return new Error("An account already exists with this email. Sign in with the original method.");
  }
  if (error instanceof Error && error.message) {
    return error;
  }
  return new Error(`${providerLabel} sign-in failed.`);
}

async function signInWithWebPopup(provider: GoogleAuthProvider | OAuthProvider, providerLabel: string): Promise<string> {
  try {
    const result = await signInWithPopup(getFirebaseAuth(), provider);
    return result.user.getIdToken();
  } catch (error) {
    throw mapFirebaseAuthError(error, providerLabel);
  }
}

async function signInWithGoogleNative(): Promise<string> {
  const extra = getExtras();
  const iosClientId = extra.googleIosClientId?.trim();
  const webClientId = extra.googleWebClientId?.trim();
  const urlScheme = extra.googleIosUrlScheme?.trim();
  if (!iosClientId || !webClientId || !urlScheme) {
    throw new Error("Google sign-in is not configured for this iOS build.");
  }

  const redirectUri = `${urlScheme}:/oauthredirect`;
  const request = new AuthRequest({
    clientId: iosClientId,
    redirectUri,
    responseType: ResponseType.Code,
    scopes: ["openid", "profile", "email"],
    usePKCE: true,
    extraParams: {
      prompt: "select_account",
      access_type: "online"
    }
  });

  let result;
  try {
    result = await request.promptAsync(Google.discovery);
  } catch (error) {
    throw mapFirebaseAuthError(error, "Google");
  }

  if (result.type === "cancel" || result.type === "dismiss") {
    throw new Error("Google sign-in was canceled.");
  }
  if (result.type !== "success" || !result.params.code) {
    throw new Error("Google sign-in failed.");
  }

  let googleIdToken: string | undefined;
  try {
    const tokenResponse = await exchangeCodeAsync(
      {
        clientId: iosClientId,
        code: result.params.code,
        redirectUri,
        extraParams: {
          code_verifier: request.codeVerifier ?? ""
        }
      },
      Google.discovery
    );
    googleIdToken = tokenResponse.idToken;
    if (!googleIdToken && !tokenResponse.accessToken) {
      throw new Error("Google sign-in did not return an identity token.");
    }
    const credential = GoogleAuthProvider.credential(googleIdToken ?? null, tokenResponse.accessToken ?? null);
    const signedIn = await signInWithCredential(getFirebaseAuth(), credential);
    return signedIn.user.getIdToken();
  } catch (error) {
    throw mapFirebaseAuthError(error, "Google");
  }
}

export async function signInWithApplePopup(_intendedRole?: "CLIENT" | "WORKER"): Promise<string> {
  if (Platform.OS === "web") {
    const provider = new OAuthProvider("apple.com");
    provider.addScope("email");
    provider.addScope("name");
    return signInWithWebPopup(provider, "Apple");
  }

  if (Platform.OS !== "ios") {
    throw new Error("Apple Sign-In is available on iPhone and iPad.");
  }

  const available = await AppleAuthentication.isAvailableAsync();
  if (!available) {
    throw new Error("Apple Sign-In is not available on this device.");
  }

  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);

  let appleCredential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    appleCredential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL
      ],
      nonce: hashedNonce
    });
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    if (code === "ERR_REQUEST_CANCELED") {
      throw new Error("Apple Sign-In was canceled.");
    }
    throw error instanceof Error ? error : new Error("Apple Sign-In failed.");
  }

  if (!appleCredential.identityToken) {
    throw new Error("Apple Sign-In did not return an identity token.");
  }

  const provider = new OAuthProvider("apple.com");
  const credential = provider.credential({
    idToken: appleCredential.identityToken,
    rawNonce
  });

  try {
    const result = await signInWithCredential(getFirebaseAuth(), credential);
    return result.user.getIdToken();
  } catch (error) {
    throw mapFirebaseAuthError(error, "Apple");
  }
}

export async function signInWithGooglePopup(_intendedRole?: "CLIENT" | "WORKER"): Promise<string> {
  if (Platform.OS === "web") {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return signInWithWebPopup(provider, "Google");
  }

  if (Platform.OS === "ios") {
    return signInWithGoogleNative();
  }

  throw new Error("Google sign-in on Android is not available yet. Use email, or open app.duts.tech in a browser.");
}
