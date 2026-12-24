/**
 * iOS Google and Apple sign-in stay native, branded, and wired to the existing DUTS social login.
 * Run: npx tsx scripts/test-ios-social-auth.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const nativeAuth = read("src/lib/firebase-auth.ts");
const webAuth = read("src/lib/firebase-auth.web.ts");
const buttons = read("src/components/SocialAuthButtons.tsx");
const icons = read("src/components/SocialProviderIcons.tsx");
const config = read("app.config.ts");
const socialApi = read("../api/src/modules/auth/social-auth.service.ts");

assert.ok(nativeAuth.includes("signInWithGoogleNative"), "iOS Google sign-in uses a native auth session");
assert.ok(nativeAuth.includes("exchangeCodeAsync"), "iOS Google sign-in exchanges the authorization code");
assert.ok(nativeAuth.includes("GoogleAuthProvider.credential"), "Google identity is exchanged for a Firebase credential");
assert.ok(nativeAuth.includes(":/oauthredirect"), "iOS Google redirect uses the reversed client URL scheme");
assert.ok(nativeAuth.includes("usePKCE: true"), "iOS Google sign-in uses PKCE");
assert.ok(nativeAuth.includes("AppleAuthentication.signInAsync"), "Apple sign-in stays on the native Apple sheet");
assert.ok(!nativeAuth.includes("Google sign-in on native apps is not ready yet"), "the native Google placeholder is gone");
assert.ok(nativeAuth.includes("Google sign-in was canceled."), "Google cancellation is handled");
assert.ok(nativeAuth.includes("Apple Sign-In was canceled."), "Apple cancellation is handled");
assert.ok(webAuth.includes("signInWithPopup"), "website Google and Apple sign-in stay on the web handlers");

assert.ok(buttons.includes('Platform.OS === "ios"'), "iOS shows the social sign-in buttons");
assert.ok(buttons.includes("Continue with Google"), "Google button label remains");
assert.ok(buttons.includes("AppleAuthenticationButton"), "iOS uses the official Sign in with Apple button");
assert.ok(buttons.includes("api.socialLogin"), "social buttons still exchange the Firebase token with DUTS");

assert.ok(icons.includes("#FFC107") && icons.includes("#1976D2"), "Google button uses the official multicolour G");
assert.ok(config.includes("googleIosClientId"), "iOS Google client ID is configured");
assert.ok(config.includes("googleWebClientId"), "Firebase web Google client ID is configured");
assert.ok(config.includes("com.googleusercontent.apps.988911956885-dh611iibt30ha6itclrh4r7enjr2rut4"), "iOS Google URL scheme is registered");
assert.ok(config.includes("expo-apple-authentication"), "Sign in with Apple plugin remains");
assert.ok(!config.includes("GOOGLE_CLIENT_SECRET"), "Google client secret is not shipped in the app");

assert.ok(socialApi.includes("EMAIL_IN_USE"), "password accounts are not auto-linked");
assert.ok(socialApi.includes("ACCOUNT_EXISTS"), "unsafe social account linking stays blocked");
assert.ok(socialApi.includes("apple.private.gigflow.local"), "Apple accounts without email stay supported");
assert.ok(socialApi.includes("verifyFirebaseIdToken"), "backend still verifies Firebase identity tokens");

console.log(JSON.stringify({ ok: true }));
