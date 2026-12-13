import { Linking, Platform, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import { api } from "../lib/api";
import { DUTS } from "../lib/theme";
import { AppButton } from "./AppButton";

const SUPPORT_EMAIL = "info@duts.tech";

export function useAndroidAppDownload() {
  const query = useQuery({
    queryKey: ["commerce-public-config"],
    queryFn: () => api.commercePublicConfig(),
    staleTime: 30_000
  });
  const android = query.data?.androidDownload;
  const url = android?.url ?? null;
  const available = android?.available === true && Boolean(url) && /^https:\/\//i.test(url ?? "");
  return {
    ready: query.isFetched,
    available,
    url: available ? url : null,
    sha256: available ? android?.sha256 ?? null : null,
    version: android?.version || Constants.expoConfig?.version || "1.0.0",
    comingSoon: !available
  };
}

export function AndroidAppDownload({ compact }: { compact?: boolean }) {
  const download = useAndroidAppDownload();
  if (!download.ready) return null;

  async function openApk() {
    if (!download.url) return;
    await Linking.openURL(download.url);
  }

  return (
    <View
      className="rounded-2xl border border-border bg-card px-4 py-3"
      accessibilityRole="summary"
      accessibilityLabel="Download the DUTS Android app"
    >
      <Text className="text-base font-extrabold text-ink">Download Android App</Text>
      <Text className="mt-1 text-sm leading-5 text-muted">
        DUTS public beta. Shopping works in the browser. The Android app is optional.
      </Text>
      <Text className="mt-1 text-sm leading-5 text-muted">Version {download.version}</Text>
      {compact ? null : (
        <Text className="mt-2 text-sm leading-5 text-muted">
          Android install: open the APK, allow installs from this source if asked, then install. DUTS does not force
          install. Support: {SUPPORT_EMAIL}
        </Text>
      )}
      {download.available ? (
        <>
          <View className="mt-3">
            <AppButton label="Download APK" onPress={() => void openApk()} />
          </View>
          <Text className="mt-2 text-xs leading-4 text-muted">
            SHA-256: {download.sha256 ?? "Checksum will be published with the APK."}
          </Text>
        </>
      ) : (
        <Pressable
          disabled
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          accessibilityLabel="Android download coming soon"
          className="mt-3 min-h-[44px] items-center justify-center rounded-xl px-4 py-2.5"
          style={{ backgroundColor: DUTS.surface }}
        >
          <Text className="text-sm font-extrabold text-muted">Coming soon</Text>
        </Pressable>
      )}
      {Platform.OS === "web" && compact ? (
        <Text className="mt-2 text-xs leading-4 text-muted">Support: {SUPPORT_EMAIL}</Text>
      ) : null}
    </View>
  );
}
