import { Platform } from "react-native";

/**
 * True inside Expo Go, a dev client, or a standalone APK/IPA.
 * False on the public website. Download prompts stay web-only.
 */
export function isNativeAppRuntime(): boolean {
  return Platform.OS !== "web";
}

export function shouldOfferWebAppDownload(): boolean {
  return Platform.OS === "web";
}

export function isIosWebBrowser(): boolean {
  if (Platform.OS !== "web" || typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function isAndroidWebBrowser(): boolean {
  if (Platform.OS !== "web" || typeof navigator === "undefined") return false;
  return /Android/i.test(navigator.userAgent);
}
