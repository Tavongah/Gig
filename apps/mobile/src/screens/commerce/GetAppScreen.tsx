import { Linking, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { AndroidAppDownload } from "../../components/AndroidAppDownload";
import { StoreHeader, StorePage } from "../../components/StoreHeader";
import { DUTS } from "../../lib/theme";
import { isIosWebBrowser, isNativeAppRuntime, shouldOfferWebAppDownload } from "../../lib/native-app";
import type { RootStackParamList } from "../../navigation/types";

const SUPPORT_EMAIL = "info@duts.tech";

export function GetAppScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const native = isNativeAppRuntime();
  const iosWeb = isIosWebBrowser();

  return (
    <View className="flex-1 bg-background">
      <StoreHeader compact showCategories={false} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <StorePage>
          <Text className="mt-4 text-2xl font-black text-ink">Get DUTS</Text>
          <Text className="mt-1 text-sm leading-5 text-muted">
            Public beta. Shopping works in the browser. The native app is Android-only.
          </Text>

          {native ? (
            <View className="mt-5 rounded-2xl border border-border bg-card px-4 py-4">
              <Text className="text-base font-extrabold text-ink">You're in the DUTS app</Text>
              <Text className="mt-1 text-sm leading-5 text-muted">
                This device already has DUTS installed. Download prompts stay on the website.
              </Text>
            </View>
          ) : null}

          {shouldOfferWebAppDownload() && iosWeb ? (
            <View className="mt-5 rounded-2xl border border-border bg-card px-4 py-4">
              <Text className="text-base font-extrabold text-ink">iPhone</Text>
              <Text className="mt-1 text-sm leading-5 text-muted">
                There is no iPhone APK. Add DUTS to your Home Screen to use the web app:
              </Text>
              <Text className="mt-3 text-sm leading-5 text-ink">1. Tap Share in Safari</Text>
              <Text className="mt-1 text-sm leading-5 text-ink">2. Tap Add to Home Screen</Text>
              <Text className="mt-1 text-sm leading-5 text-ink">3. Open DUTS from your Home Screen</Text>
            </View>
          ) : null}

          {shouldOfferWebAppDownload() ? (
            <View className="mt-5">
              <AndroidAppDownload />
            </View>
          ) : null}

          <View className="mt-5 rounded-2xl border border-border bg-surface px-4 py-4">
            <Text className="text-sm font-bold uppercase tracking-wider text-muted">Support</Text>
            <Text className="mt-2 text-sm leading-5 text-ink">{SUPPORT_EMAIL}</Text>
            {Platform.OS === "web" ? (
              <Pressable
                onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
                accessibilityRole="link"
                accessibilityLabel="Email DUTS support"
                className="mt-2 min-h-[44px] justify-center"
              >
                <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                  Email support
                </Text>
              </Pressable>
            ) : null}
          </View>

          <Pressable
            onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
            accessibilityRole="button"
            accessibilityLabel="Back to shopping"
            className="mt-6 min-h-[44px] flex-row items-center"
          >
            <Ionicons name="arrow-back" size={18} color={DUTS.purple} />
            <Text className="ml-1 font-bold" style={{ color: DUTS.purple }}>
              Back to shopping
            </Text>
          </Pressable>
        </StorePage>
      </ScrollView>
    </View>
  );
}
