import path from "node:path";
import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { assertApiHostAllowed } from "./src/lib/api-host-guard.cjs";

loadEnv({ path: path.resolve(__dirname, "../../.env") });
loadEnv({ path: path.resolve(__dirname, ".env") });

const appEnv = process.env.EXPO_PUBLIC_APP_ENV ?? "development";
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000/v1";
const easProfile = (process.env.EAS_BUILD_PROFILE ?? "").trim();
const appVariant = (process.env.APP_VARIANT ?? "").trim();
const isPrivateDevClient =
  easProfile === "development" ||
  easProfile === "device-testing" ||
  appVariant === "development";
const androidPackage = isPrivateDevClient ? "com.gigflow.android.dev" : "com.gigflow.android";
const appName = isPrivateDevClient ? "DUTS Dev" : "DUTS";
const appScheme = isPrivateDevClient ? "gigflow-dev" : "gigflow";
if (appEnv === "device") {
  let apiHost = "";
  try {
    apiHost = new URL(apiUrl).hostname;
  } catch {
    apiHost = "";
  }
  const blockedHost =
    !process.env.EXPO_PUBLIC_API_URL ||
    apiHost === "localhost" ||
    apiHost === "127.0.0.1" ||
    apiHost === "api.duts.tech";
  if (blockedHost) {
    throw new Error(
      "The device-testing profile needs EXPO_PUBLIC_API_URL set to a reachable non-production DUTS API. Localhost and https://api.duts.tech are not allowed."
    );
  }
}

// Ordinary `expo start` is development and is not covered by the device guard.
// Reject non-loopback hosts at config time as well as before fetch. Release
// envs (production, staging, pilot, preview) may still use api.duts.tech.
assertApiHostAllowed({
  apiUrl,
  appEnv,
  allowRemoteApi: process.env.EXPO_PUBLIC_ALLOW_REMOTE_API
});
const googleServicesJson = "./firebase/google-services.json";
const googleServicesPlist = "./firebase/GoogleService-Info.plist";
const hasIosFirebase = existsSync(path.resolve(__dirname, googleServicesPlist));
const hasAndroidFirebase = existsSync(path.resolve(__dirname, googleServicesJson));

export default {
  expo: {
    name: appName,
    slug: "gigflow",
    owner: "tdutumas-team",
    scheme: isPrivateDevClient
      ? appScheme
      : [appScheme, "com.googleusercontent.apps.988911956885-dh611iibt30ha6itclrh4r7enjr2rut4"],
    version: "1.0.0",
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    icon: "./assets/icon.png",
    splash: {
      image: "./assets/splash-icon.png",
      resizeMode: "contain",
      backgroundColor: "#6F11C0"
    },
    web: {
      bundler: "metro",
      favicon: "./assets/favicon.png"
    },
    assetBundlePatterns: ["**/*"],
    ios: {
      supportsTablet: false,
      bundleIdentifier: "com.gigflow.ios",
      usesAppleSignIn: true,
      icon: "./assets/icon.png",
      infoPlist: {
        NSLocationWhenInUseUsageDescription:
          "DUTS uses your location to set package pickup and drop-off points, show nearby work, and confirm courier arrival at pickup and delivery.",
        NSCameraUsageDescription: "DUTS uses your camera so you can take a profile picture.",
        NSPhotoLibraryUsageDescription: "DUTS uses your photos so you can set a profile picture.",
        NSPhotoLibraryAddUsageDescription: "DUTS saves cropped profile photos to your library when needed.",
        NSMotionUsageDescription:
          "DUTS does not track your motion activity. This description is required because the included location component can access motion sensors.",
        ITSAppUsesNonExemptEncryption: false,
        UIBackgroundModes: ["remote-notification"]
      },
      ...(hasIosFirebase ? { googleServicesFile: googleServicesPlist } : {})
    },
    android: {
      package: androidPackage,
      versionCode: 1,
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#6F11C0"
      },
      permissions: [
        "ACCESS_COARSE_LOCATION",
        "ACCESS_FINE_LOCATION",
        "INTERNET",
        "ACCESS_NETWORK_STATE",
        "CAMERA",
        "READ_MEDIA_IMAGES",
        "READ_EXTERNAL_STORAGE"
      ],
      ...(isPrivateDevClient ? {} : { blockedPermissions: ["android.permission.SYSTEM_ALERT_WINDOW"] }),
      ...(hasAndroidFirebase && androidPackage === "com.gigflow.android"
        ? { googleServicesFile: googleServicesJson }
        : {})
    },
    plugins: [
      "expo-dev-client",
      "expo-font",
      "expo-apple-authentication",
      "expo-web-browser",
      "@react-native-community/datetimepicker",
      [
        "expo-notifications",
        {
          icon: "./assets/icon.png",
          color: "#6F11C0",
          sounds: [],
          mode: "production"
        }
      ],
      [
        "expo-image-picker",
        {
          photosPermission: "DUTS uses your photos so you can set a profile picture.",
          cameraPermission: "DUTS uses your camera so you can take a profile picture.",
          microphonePermission: false
        }
      ],
      [
        "expo-location",
        {
          locationWhenInUsePermission:
            "DUTS uses your location for package pickup/drop-off, nearby work, and to confirm courier arrival at pickup and delivery.",
          locationAlwaysPermission: false,
          locationAlwaysAndWhenInUsePermission: false,
          motionUsagePermission:
            "DUTS does not track your motion activity. This description is required because the included location component can access motion sensors.",
          isIosBackgroundLocationEnabled: false,
          isAndroidBackgroundLocationEnabled: false
        }
      ]
    ],
    extra: {
      apiUrl,
      appEnv,
      webUrl: process.env.EXPO_PUBLIC_WEB_URL ?? "",
      supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? "info@duts.tech",
      supportPhone: process.env.EXPO_PUBLIC_SUPPORT_PHONE ?? "+12036769717",
      supportHours:
        process.env.EXPO_PUBLIC_SUPPORT_HOURS ??
        "Monday – Saturday · 8:00 AM – 8:00 PM (Eastern Time)",
      firebaseApiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? "",
      firebaseAuthDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
      firebaseProjectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? "",
      firebaseAppId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? "",
      googleIosClientId: "988911956885-dh611iibt30ha6itclrh4r7enjr2rut4.apps.googleusercontent.com",
      googleWebClientId: "988911956885-g1pui1gdn5rmrnecg206cgmhlr4h9udg.apps.googleusercontent.com",
      googleIosUrlScheme: "com.googleusercontent.apps.988911956885-dh611iibt30ha6itclrh4r7enjr2rut4",
      alcoholCommerceEnabled: ["true", "1"].includes(
        (process.env.EXPO_PUBLIC_ALCOHOL_COMMERCE_ENABLED ?? "").trim().toLowerCase()
      ),
      smartBasketEnabled: !["false", "0", "no", "off"].includes(
        (process.env.EXPO_PUBLIC_SMART_BASKET_ENABLED ?? "true").trim().toLowerCase()
      ),
      multiShopCheckoutEnabled: ["true", "1"].includes(
        (process.env.EXPO_PUBLIC_MULTI_SHOP_CHECKOUT_ENABLED ?? "").trim().toLowerCase()
      ),
      unlistedItemRequestEnabled: ["true", "1"].includes(
        (process.env.EXPO_PUBLIC_UNLISTED_ITEM_REQUEST_ENABLED ?? "").trim().toLowerCase()
      ),
      eas: {
        projectId: process.env.EAS_PROJECT_ID || "7b30aedd-9b50-43d0-af22-3fee6842c372"
      }
    }
  }
};
