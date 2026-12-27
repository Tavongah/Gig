import { createNativeStackNavigator } from "@react-navigation/native-stack";

import { ClientTabs } from "./ClientTabs";
import { GetAppScreen } from "../screens/commerce/GetAppScreen";
import { GigDetailScreen } from "../screens/shared/GigDetailScreen";
import { WorkerMatchingScreen } from "../screens/worker/WorkerMatchingScreen";
import { GigTrackingScreen } from "../screens/shared/GigTrackingScreen";
import { GigPaymentScreen } from "../screens/shared/GigPaymentScreen";
import { GigSelectWorkersScreen } from "../screens/shared/GigSelectWorkersScreen";
import { GigWorkerSummaryScreen } from "../screens/shared/GigWorkerSummaryScreen";
import { GigCompletionReviewScreen } from "../screens/shared/GigCompletionReviewScreen";
import { PaymentSuccessScreen } from "../screens/shared/PaymentSuccessScreen";
import { PaymentFailedScreen } from "../screens/shared/PaymentFailedScreen";
import { WorkerStripeConnectScreen } from "../screens/worker/WorkerStripeConnectScreen";
import { WorkerWorkPreferencesScreen } from "../screens/worker/WorkerWorkPreferencesScreen";
import { EditProfileScreen } from "../screens/shared/EditProfileScreen";
import { ChatScreen } from "../screens/shared/ChatScreen";
import { ReviewScreen } from "../screens/shared/ReviewScreen";
import { ClientPostScreen } from "../screens/client/ClientPostScreen";
import { DeliveryRequestScreen } from "../screens/client/DeliveryRequestScreen";
import { DeliveryPinsScreen } from "../screens/client/DeliveryPinsScreen";
import { DeliveryJobScreen } from "../screens/shared/DeliveryJobScreen";
import { WorkerDeliverySetupScreen } from "../screens/worker/WorkerDeliverySetupScreen";
import { AddressesScreen } from "../screens/profile/AddressesScreen";
import { PaymentMethodsScreen } from "../screens/profile/PaymentMethodsScreen";
import { NotificationsScreen } from "../screens/profile/NotificationsScreen";
import { SecurityScreen } from "../screens/profile/SecurityScreen";
import { ChangePasswordScreen } from "../screens/profile/ChangePasswordScreen";
import { IdentityVerificationScreen } from "../screens/profile/IdentityVerificationScreen";
import { MyGigsActivityScreen } from "../screens/profile/MyGigsActivityScreen";
import { PaymentHistoryScreen } from "../screens/profile/PaymentHistoryScreen";
import { ReceiptsScreen } from "../screens/profile/ReceiptsScreen";
import { RatingsReviewsScreen } from "../screens/profile/RatingsReviewsScreen";
import { SafetyScreen } from "../screens/support/SafetyScreen";
import { FaqScreen } from "../screens/support/FaqScreen";
import { AboutDutsScreen } from "../screens/support/AboutDutsScreen";
import { PrivacyPolicyScreen } from "../screens/support/PrivacyPolicyScreen";
import { ReviewDemonstrationScreen } from "../screens/commerce/ReviewDemonstrationScreen";
import { TermsOfServiceScreen } from "../screens/support/TermsOfServiceScreen";
import { ProductSearchScreen } from "../screens/commerce/ProductSearchScreen";
import { RequestUnlistedItemScreen } from "../screens/commerce/RequestUnlistedItemScreen";
import { UnlistedItemQuoteScreen } from "../screens/commerce/UnlistedItemQuoteScreen";
import { WorkerFindItemScreen } from "../screens/worker/WorkerFindItemScreen";
import { MarketplaceCategoryScreen } from "../screens/commerce/MarketplaceCategoryScreen";
import { AllCategoriesScreen } from "../screens/commerce/AllCategoriesScreen";
import { ProductDetailScreen } from "../screens/commerce/ProductDetailScreen";
import { ShopDetailScreen } from "../screens/commerce/ShopDetailScreen";
import { ShopLocationScreen } from "../screens/commerce/ShopLocationScreen";
import { ShopAreaScreen } from "../screens/commerce/ShopAreaScreen";
import { CommerceCheckoutScreen } from "../screens/commerce/CommerceCheckoutScreen";
import { GuestCheckoutChoiceScreen } from "../screens/commerce/GuestCheckoutChoiceScreen";
import { BasketMatchScreen } from "../screens/commerce/BasketMatchScreen";
import { CommerceOrderDetailScreen } from "../screens/commerce/CommerceOrderDetailScreen";
import { ShopSouthAfricaScreen } from "../screens/commerce/ShopSouthAfricaScreen";
import { CrossBorderPayScreen } from "../screens/commerce/CrossBorderPayScreen";
import { CrossBorderTrackScreen } from "../screens/commerce/CrossBorderTrackScreen";
import { BigieChatScreen } from "../screens/bigie/BigieChatScreen";
import { BigieProductRequestScreen } from "../screens/bigie/BigieProductRequestScreen";
import { BigieBuyScreen } from "../screens/bigie/BigieBuyScreen";
import { BigieTripsScreen } from "../screens/bigie/BigieTripsScreen";
import { BigieRequestsScreen } from "../screens/bigie/BigieRequestsScreen";
import { HelperApplyScreen } from "../screens/bigie/HelperApplyScreen";
import { CourierApplyScreen } from "../screens/shared/CourierApplyScreen";
import { HelperJobScreen } from "../screens/bigie/HelperJobScreen";
import { HelperJobsScreen } from "../screens/bigie/HelperJobsScreen";
import { HelperOffersScreen } from "../screens/bigie/HelperOffersScreen";
import { HelperAcceptedScreen } from "../screens/bigie/HelperAcceptedScreen";
import { BigieActiveDeliveryScreen } from "../screens/bigie/helper/BigieActiveDeliveryScreen";
import { HelperCashEarningsScreen } from "../screens/bigie/HelperCashEarningsScreen";
import { BigieEarningsScreen } from "../screens/bigie/BigieEarningsScreen";
import { BigieMessagesScreen } from "../screens/bigie/BigieMessagesScreen";
import { BigieHelperTabs } from "./BigieHelperTabs";
import type { RootStackParamList } from "./types";
import { APP_NAME } from "../lib/brand";
import { DUTS } from "../lib/theme";

const Stack = createNativeStackNavigator<RootStackParamList>();

function RoleTabs() {
  // Unified customer shell. WorkerTabs is not the default homepage.
  // Approved couriers open Courier Center from Account; ClientTabs stay mounted.
  return <ClientTabs key="client" />;
}

export function AppNavigator() {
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
      <Stack.Screen name="MainTabs" component={RoleTabs} options={{ headerShown: false }} />
      <Stack.Screen name="PostGig" component={ClientPostScreen} options={{ title: "Request Help" }} />
      <Stack.Screen name="DeliveryRequest" component={DeliveryRequestScreen} options={{ title: "Send a Package" }} />
      <Stack.Screen name="DeliveryPins" component={DeliveryPinsScreen} options={{ title: "Delivery codes" }} />
      <Stack.Screen name="DeliveryJob" component={DeliveryJobScreen} options={{ title: "Delivery" }} />
      <Stack.Screen name="GigDetail" component={GigDetailScreen} options={{ title: "Details" }} />
      <Stack.Screen name="WorkerMatching" component={WorkerMatchingScreen} options={{ title: "Matching" }} />
      <Stack.Screen
        name="WorkerDeliverySetup"
        component={WorkerDeliverySetupScreen}
        options={{ title: "Courier setup" }}
      />
      <Stack.Screen name="GigSelectWorkers" component={GigSelectWorkersScreen} options={{ title: "Choose your worker" }} />
      <Stack.Screen name="GigWorkerSummary" component={GigWorkerSummaryScreen} options={{ title: "Worker summary" }} />
      <Stack.Screen name="GigPayment" component={GigPaymentScreen} options={{ title: "Confirm booking" }} />
      <Stack.Screen name="GigCompletionReview" component={GigCompletionReviewScreen} options={{ title: "Review completion" }} />
      <Stack.Screen name="PaymentSuccess" component={PaymentSuccessScreen} options={{ title: "Payment success" }} />
      <Stack.Screen name="PaymentFailed" component={PaymentFailedScreen} options={{ title: "Payment failed" }} />
      <Stack.Screen name="GigTracking" component={GigTrackingScreen} options={{ title: "Live tracking" }} />
      <Stack.Screen name="WorkerStripeConnect" component={WorkerStripeConnectScreen} options={{ title: "Stripe payouts" }} />
      <Stack.Screen name="WorkerWorkPreferences" component={WorkerWorkPreferencesScreen} options={{ title: "Work preferences" }} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} options={{ title: "Personal information" }} />
      <Stack.Screen name="Addresses" component={AddressesScreen} options={{ title: "Addresses" }} />
      <Stack.Screen name="PaymentMethods" component={PaymentMethodsScreen} options={{ title: "Payment methods" }} />
      <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: "Notifications" }} />
      <Stack.Screen name="Security" component={SecurityScreen} options={{ title: "Security" }} />
      <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: "Password" }} />
      <Stack.Screen name="IdentityVerification" component={IdentityVerificationScreen} options={{ title: "Identity verification" }} />
      <Stack.Screen name="MyGigsActivity" component={MyGigsActivityScreen} options={{ title: "Activity" }} />
      <Stack.Screen name="PaymentHistory" component={PaymentHistoryScreen} options={{ title: "Payment history" }} />
      <Stack.Screen name="Receipts" component={ReceiptsScreen} options={{ title: "Receipts" }} />
      <Stack.Screen name="RatingsReviews" component={RatingsReviewsScreen} options={{ title: "Ratings & reviews" }} />
      <Stack.Screen name="Safety" component={SafetyScreen} options={{ title: "Safety" }} />
      <Stack.Screen name="Faq" component={FaqScreen} options={{ title: "FAQ" }} />
      <Stack.Screen name="AboutDuts" component={AboutDutsScreen} options={{ title: `About ${APP_NAME}` }} />
      <Stack.Screen name="PrivacyPolicy" component={PrivacyPolicyScreen} options={{ title: "Privacy Policy" }} />
      <Stack.Screen name="ReviewDemonstration" component={ReviewDemonstrationScreen} options={{ title: "Review demonstration" }} />
      <Stack.Screen name="TermsOfService" component={TermsOfServiceScreen} options={{ title: "Terms of Service" }} />
      <Stack.Screen name="Chat" component={ChatScreen} options={({ route }) => ({ title: route.params.title })} />
      <Stack.Screen name="Review" component={ReviewScreen} options={{ title: "Leave a review" }} />
      <Stack.Screen name="GetApp" component={GetAppScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ProductSearch" component={ProductSearchScreen} options={{ headerShown: false }} />
      <Stack.Screen name="RequestUnlistedItem" component={RequestUnlistedItemScreen} options={{ headerShown: false }} />
      <Stack.Screen name="UnlistedItemQuote" component={UnlistedItemQuoteScreen} options={{ headerShown: false }} />
      <Stack.Screen name="WorkerFindItem" component={WorkerFindItemScreen} options={{ title: "Find item" }} />
      <Stack.Screen name="MarketplaceCategory" component={MarketplaceCategoryScreen} options={{ headerShown: false }} />
      <Stack.Screen name="AllCategories" component={AllCategoriesScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ProductDetail" component={ProductDetailScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ShopDetail" component={ShopDetailScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ShopLocation" component={ShopLocationScreen} options={{ title: "Delivery" }} />
      <Stack.Screen name="ShopArea" component={ShopAreaScreen} options={{ title: "Select location" }} />
      <Stack.Screen
        name="GuestCheckoutChoice"
        component={GuestCheckoutChoiceScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="BasketMatch" component={BasketMatchScreen} options={{ headerShown: false }} />
      <Stack.Screen name="CommerceCheckout" component={CommerceCheckoutScreen} options={{ title: "Checkout" }} />
      <Stack.Screen
        name="CommerceOrderDetail"
        component={CommerceOrderDetailScreen}
        options={{ title: "Order" }}
      />
      <Stack.Screen name="ShopSouthAfrica" component={ShopSouthAfricaScreen} options={{ headerShown: false, title: "Shop from South Africa" }} />
      <Stack.Screen name="CrossBorderPay" component={CrossBorderPayScreen} options={{ title: "Quotation" }} />
      <Stack.Screen name="CrossBorderTrack" component={CrossBorderTrackScreen} options={{ title: "Tracking" }} />
      <Stack.Screen name="BigieProductRequest" component={BigieProductRequestScreen} options={{ title: "Send a package" }} />
      <Stack.Screen name="BigieChat" component={BigieChatScreen} options={{ title: "Bigie" }} />
      <Stack.Screen name="BigieRequests" component={BigieRequestsScreen} options={{ title: "My deliveries" }} />
      <Stack.Screen name="BigieTrips" component={BigieTripsScreen} options={{ title: "Post a trip" }} />
      <Stack.Screen name="BigieBuy" component={BigieBuyScreen} options={{ title: "My deliveries" }} />
      <Stack.Screen name="HelperApply" component={HelperApplyScreen} options={{ title: "Helper application" }} />
      <Stack.Screen name="CourierApply" component={CourierApplyScreen} options={{ title: "Courier application" }} />
      <Stack.Screen name="HelperJobs" component={HelperJobsScreen} options={{ title: "Helper Jobs" }} />
      <Stack.Screen name="BigieHelper" component={BigieHelperTabs} options={{ headerShown: false, title: "Bigie" }} />
      <Stack.Screen name="HelperJob" component={HelperJobScreen} options={{ title: "Helper job" }} />
      <Stack.Screen name="HelperOffers" component={HelperOffersScreen} options={{ title: "My Offers" }} />
      <Stack.Screen name="HelperAccepted" component={HelperAcceptedScreen} options={{ title: "My Accepted Tasks" }} />
      <Stack.Screen name="BigieActiveDelivery" component={BigieActiveDeliveryScreen} options={{ title: "Delivery" }} />
      <Stack.Screen name="HelperCashEarnings" component={HelperCashEarningsScreen} options={{ title: "Cash deliveries" }} />
      <Stack.Screen name="BigieEarnings" component={BigieEarningsScreen} options={{ title: "Earnings" }} />
      <Stack.Screen name="BigieMessages" component={BigieMessagesScreen} options={{ title: "Messages" }} />
    </Stack.Navigator>
  );
}
