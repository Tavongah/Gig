import { createNativeStackNavigator } from "@react-navigation/native-stack";

import { GuestTabs } from "./GuestTabs";
import { GetAppScreen } from "../screens/commerce/GetAppScreen";
import { ProductSearchScreen } from "../screens/commerce/ProductSearchScreen";
import { ProductDetailScreen } from "../screens/commerce/ProductDetailScreen";
import { ShopDetailScreen } from "../screens/commerce/ShopDetailScreen";
import { MarketplaceCategoryScreen } from "../screens/commerce/MarketplaceCategoryScreen";
import { AllCategoriesScreen } from "../screens/commerce/AllCategoriesScreen";
import { GuestCheckoutChoiceScreen } from "../screens/commerce/GuestCheckoutChoiceScreen";
import { BasketMatchScreen } from "../screens/commerce/BasketMatchScreen";
import { ForgotPasswordScreen } from "../screens/auth/ForgotPasswordScreen";
import { ResetPasswordScreen } from "../screens/auth/ResetPasswordScreen";
import { PrivacyPolicyScreen } from "../screens/support/PrivacyPolicyScreen";
import { TermsOfServiceScreen } from "../screens/support/TermsOfServiceScreen";
import { ShopSouthAfricaScreen } from "../screens/commerce/ShopSouthAfricaScreen";
import { ShopAreaScreen } from "../screens/commerce/ShopAreaScreen";
import { CrossBorderPayScreen } from "../screens/commerce/CrossBorderPayScreen";
import { CrossBorderTrackScreen } from "../screens/commerce/CrossBorderTrackScreen";
import { BigieChatScreen } from "../screens/bigie/BigieChatScreen";
import { BigieProductRequestScreen } from "../screens/bigie/BigieProductRequestScreen";
import { BigieBuyScreen } from "../screens/bigie/BigieBuyScreen";
import { BigieTripsScreen } from "../screens/bigie/BigieTripsScreen";
import { BigieRequestsScreen } from "../screens/bigie/BigieRequestsScreen";
import { BigieEarningsScreen } from "../screens/bigie/BigieEarningsScreen";
import { BigieMessagesScreen } from "../screens/bigie/BigieMessagesScreen";
import type { GuestStackParamList } from "./types";
import { DUTS } from "../lib/theme";

const Stack = createNativeStackNavigator<GuestStackParamList>();

export function GuestAppNavigator() {
  return (
    <Stack.Navigator
      screenOptions={{
        contentStyle: { backgroundColor: DUTS.background },
        headerStyle: { backgroundColor: DUTS.card },
        headerTintColor: DUTS.ink,
        headerTitleStyle: { fontWeight: "800", color: DUTS.ink },
        headerShadowVisible: false
      }}
    >
      <Stack.Screen name="MainTabs" component={GuestTabs} options={{ headerShown: false }} />
      <Stack.Screen name="GetApp" component={GetAppScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ProductSearch" component={ProductSearchScreen} options={{ headerShown: false }} />
      <Stack.Screen name="MarketplaceCategory" component={MarketplaceCategoryScreen} options={{ headerShown: false }} />
      <Stack.Screen name="AllCategories" component={AllCategoriesScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ProductDetail" component={ProductDetailScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ShopDetail" component={ShopDetailScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ShopArea" component={ShopAreaScreen} options={{ title: "Select location" }} />
      <Stack.Screen
        name="GuestCheckoutChoice"
        component={GuestCheckoutChoiceScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="BasketMatch" component={BasketMatchScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ title: "Reset password" }} />
      <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} options={{ title: "Choose new password" }} />
      <Stack.Screen name="PrivacyPolicy" component={PrivacyPolicyScreen} options={{ title: "Privacy Policy" }} />
      <Stack.Screen name="TermsOfService" component={TermsOfServiceScreen} options={{ title: "Terms of Service" }} />
      <Stack.Screen
        name="ShopSouthAfrica"
        component={ShopSouthAfricaScreen}
        options={{ headerShown: false, title: "Shop from South Africa" }}
      />
      <Stack.Screen name="CrossBorderPay" component={CrossBorderPayScreen} options={{ title: "Quotation" }} />
      <Stack.Screen name="CrossBorderTrack" component={CrossBorderTrackScreen} options={{ title: "Tracking" }} />
      <Stack.Screen name="BigieProductRequest" component={BigieProductRequestScreen} options={{ title: "Send a package" }} />
      <Stack.Screen name="BigieChat" component={BigieChatScreen} options={{ title: "Bigie" }} />
      <Stack.Screen name="BigieRequests" component={BigieRequestsScreen} options={{ title: "My deliveries" }} />
      <Stack.Screen name="BigieTrips" component={BigieTripsScreen} options={{ title: "Post a trip" }} />
      <Stack.Screen name="BigieBuy" component={BigieBuyScreen} options={{ title: "My deliveries" }} />
      <Stack.Screen name="BigieEarnings" component={BigieEarningsScreen} options={{ title: "Earnings" }} />
      <Stack.Screen name="BigieMessages" component={BigieMessagesScreen} options={{ title: "Messages" }} />
    </Stack.Navigator>
  );
}
