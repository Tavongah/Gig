import "./global.css";

import { useEffect, useMemo, useRef } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getStateFromPath, NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  useFonts
} from "@expo-google-fonts/inter";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { DUTS } from "./src/lib/theme";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { enableScreens } from "react-native-screens";
import { GuestAppNavigator } from "./src/navigation/GuestAppNavigator";
import { AppNavigator } from "./src/navigation/AppNavigator";
import { ErrorBoundary } from "./src/components/ErrorBoundary";
import { useSessionStore } from "./src/stores/session.store";
import { api } from "./src/lib/api";
import { usePushRegistration } from "./src/hooks/usePushRegistration";
import { SuspendedScreen } from "./src/screens/auth/SuspendedScreen";
import { needsEmailVerification, needsProfileCompletion } from "./src/lib/auth";
import { EmailVerificationScreen } from "./src/screens/auth/EmailVerificationScreen";
import { CompleteProfileScreen } from "./src/screens/auth/CompleteProfileScreen";
import { appLinkingPrefixes, consumeAuthReturnPath, getRestoredInitialURL, rememberAuthReturnPath } from "./src/lib/linking";
import { bigieLinkScreens, useBigieFlag } from "./src/lib/bigie-flag";
import { disconnectSocket } from "./src/hooks/useSocket";
import { claimCartAfterLogin, hydrateCommerceCart } from "./src/stores/commerce-cart.store";
import { hydrateDesiredBasket } from "./src/stores/desired-basket.store";
import { WebCartConfirm } from "./src/components/WebCartConfirm";

const resetPasswordLink = {
  path: "reset-password",
  parse: {
    token: (value: string) => value
  }
};

const guestLinking = {
  prefixes: appLinkingPrefixes,
  config: {
    screens: {
      MainTabs: {
        path: "",
        screens: {
          Home: "",
          Search: "search",
          Cart: "cart",
          SignIn: {
            path: "login",
            screens: {
              Login: "",
              RegisterSelection: "register",
              CustomerRegister: "register/customer",
              WorkerRegister: "register/worker",
              ForgotPassword: "forgot-password",
              ResetPassword: "reset-password",
              PrivacyPolicy: "privacy",
              TermsOfService: "terms"
            }
          }
        }
      },
      GetApp: "get-app",
      ProductSearch: "products",
      MarketplaceCategory: "category/:slug",
      AllCategories: "categories",
      ProductDetail: "product",
      ShopSouthAfrica: "shop-south-africa",
      CrossBorderPay: "pay/:token",
      CrossBorderTrack: "track-sa/:token",
      ShopDetail: "shop/:merchantId",
      GuestCheckoutChoice: "order",
      BasketMatch: "select-shop",
      ForgotPassword: "forgot-password",
      ResetPassword: resetPasswordLink
    }
  }
};

const appLinking = {
  prefixes: appLinkingPrefixes,
  config: {
    screens: {
      MainTabs: {
        path: "",
        screens: {
          Home: "",
          Search: "search",
          Orders: "orders",
          Cart: "cart",
          Account: {
            path: "account",
            screens: {
              AccountHome: "",
              CourierCenter: "courier",
              CourierNearby: "courier/nearby",
              CourierEarnings: "courier/earnings"
            }
          }
        }
      },
      GetApp: "get-app",
      ProductSearch: "products",
      MarketplaceCategory: "category/:slug",
      AllCategories: "categories",
      ProductDetail: "product",
      ShopSouthAfrica: "shop-south-africa",
      CrossBorderPay: "pay/:token",
      CrossBorderTrack: "track-sa/:token",
      ShopDetail: "shop/:merchantId",
      ShopLocation: "deliver-to",
      GuestCheckoutChoice: "order",
      BasketMatch: "select-shop",
      ForgotPassword: "forgot-password",
      ResetPassword: resetPasswordLink,
      DeliveryJob: {
        path: "delivery/:gigId",
        parse: {
          gigId: (value: string) => value
        }
      },
      PaymentSuccess: {
        path: "payment-success",
        parse: {
          gigId: (value: string) => value
        }
      },
      PaymentFailed: {
        path: "payment-failed",
        parse: {
          gigId: (value: string) => value
        }
      },
      WorkerStripeConnect: "connect-return"
    }
  }
};

if (Platform.OS === "web") {
  enableScreens(false);
}

const queryClient = new QueryClient();

const styles = StyleSheet.create({
  root: Platform.select({
    web: { flex: 1, height: "100%", width: "100%", backgroundColor: DUTS.background },
    default: { flex: 1, width: "100%", backgroundColor: DUTS.background }
  })
});

function LoadingShell() {
  return (
    <View style={[styles.root, { alignItems: "center", justifyContent: "center" }]}>
      <ActivityIndicator size="large" color={DUTS.purple} />
    </View>
  );
}

function Shell() {
  const session = useSessionStore((state) => state.session);
  const hydrated = useSessionStore((state) => state.hydrated);
  const { enabled: bigieEnabled, ready: bigieReady } = useBigieFlag();
  const guestLinkingConfig = useMemo(
    () => ({
      ...guestLinking,
      config: { screens: { ...guestLinking.config.screens, ...bigieLinkScreens(bigieEnabled) } }
    }),
    [bigieEnabled]
  );
  const appLinkingConfig = useMemo(
    () => ({
      ...appLinking,
      getInitialURL: getRestoredInitialURL,
      config: { screens: { ...appLinking.config.screens, ...bigieLinkScreens(bigieEnabled, { helperScreens: true }) } }
    }),
    [bigieEnabled]
  );
  const bootstrap = useSessionStore((state) => state.bootstrap);
  const navigationRef = useNavigationContainerRef();
  const hadSession = useRef<boolean | null>(null);
  const hadUserId = useRef<string | null>(null);
  usePushRegistration();

  useEffect(() => {
    void (async () => {
      await hydrateCommerceCart();
      await hydrateDesiredBasket();
      await bootstrap();
    })();
  }, [bootstrap]);

  useEffect(() => {
    if (!hydrated) return;
    const now = Boolean(session);
    const userId = session?.user.id ?? null;
    if (hadUserId.current && userId && hadUserId.current !== userId) {
      queryClient.clear();
    }
    if (hadSession.current === true && !now) {
      queryClient.clear();
      disconnectSocket();
    }
    if (hadSession.current === false && now && session?.user.id) {
      void claimCartAfterLogin(session.user.id, session.token);
    }
    hadSession.current = now;
    hadUserId.current = userId;
  }, [hydrated, session, session?.user.id]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("emailVerified") !== "1") return;
    const token = session?.token;
    if (!token) return;
    void api.getMe(token).then(({ user }) => {
      useSessionStore.getState().setProfile(user);
      window.history.replaceState({}, "", window.location.pathname);
    });
  }, [session?.token]);

  useEffect(() => {
    if (session?.user.accountStatus === "DELETED") {
      void useSessionStore.getState().signOut();
    }
  }, [session?.user.accountStatus]);

  if (!hydrated || !bigieReady) {
    return <LoadingShell />;
  }

  if (!session) {
    rememberAuthReturnPath();
  }

  if (!session) {
    return (
      <NavigationContainer key="guest" linking={guestLinkingConfig}>
        <GuestAppNavigator />
      </NavigationContainer>
    );
  }

  const user = session.user;

  if (user.accountStatus === "DELETED") {
    return (
      <NavigationContainer key="guest" linking={guestLinkingConfig}>
        <GuestAppNavigator />
      </NavigationContainer>
    );
  }

  if (user.accountStatus === "SUSPENDED") {
    return <SuspendedScreen />;
  }

  if (needsEmailVerification(user)) {
    return <EmailVerificationScreen />;
  }

  if (needsProfileCompletion(user)) {
    return <CompleteProfileScreen />;
  }

  return (
    <NavigationContainer
      key="app"
      ref={navigationRef}
      linking={appLinkingConfig}
      onReady={() => {
        const path = consumeAuthReturnPath();
        if (!path) return;
        const state = getStateFromPath(path.replace(/^\//, ""), appLinkingConfig.config);
        if (state) navigationRef.resetRoot(state);
      }}
    >
      <AppNavigator />
    </NavigationContainer>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold
  });

  if (!fontsLoaded) {
    return <LoadingShell />;
  }

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <GestureHandlerRootView style={styles.root}>
          <QueryClientProvider client={queryClient}>
            <View style={styles.root}>
              <Shell />
              {Platform.OS === "web" ? <WebCartConfirm /> : null}
            </View>
          </QueryClientProvider>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
