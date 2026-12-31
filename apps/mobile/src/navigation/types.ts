export type RootStackParamList = {
  MainTabs:
    | {
        screen?: keyof ClientTabParamList | keyof GuestTabParamList;
        params?: {
          screen?: string;
          params?: { customerOnly?: boolean };
        };
      }
    | undefined;
  PostGig: { serviceCategoryId?: string; preferredWorkerId?: string } | undefined;
  DeliveryRequest: undefined;
  DeliveryPins: {
    gigId: string;
    pickupPin: string;
    deliveryPin: string;
    replay?: boolean;
  };
  DeliveryJob: { gigId: string };
  GigDetail: { gigId: string };
  WorkerMatching: { gigId: string };
  GigTracking: { gigId: string };
  GigSelectWorkers: { gigId: string };
  GigWorkerSummary: { gigId: string; workerId: string };
  GigPayment: { gigId: string; workerId?: string };
  GigCompletionReview: { gigId: string };
  PaymentSuccess: { gigId?: string } | undefined;
  PaymentFailed: { gigId?: string } | undefined;
  WorkerStripeConnect: undefined;
  WorkerWorkPreferences: undefined;
  WorkerDeliverySetup: undefined;
  EditProfile: undefined;
  Addresses: undefined;
  PaymentMethods: undefined;
  Notifications: undefined;
  Security: undefined;
  ChangePassword: undefined;
  IdentityVerification: undefined;
  MyGigsActivity: undefined;
  PaymentHistory: undefined;
  Receipts: undefined;
  RatingsReviews: undefined;
  Safety: undefined;
  Faq: undefined;
  AboutDuts: undefined;
  PrivacyPolicy: undefined;
  ReviewDemonstration: undefined;
  TermsOfService: undefined;
  Chat: { gigId: string; title: string };
  Review: { gigId: string; workerName: string };
  GetApp: undefined;
  ProductSearch: { q?: string; category?: string } | undefined;
  RequestUnlistedItem: { q?: string } | undefined;
  UnlistedItemQuote: { requestId: string; approvalId: string };
  WorkerFindItem: { requestId: string };
  MarketplaceCategory: { slug: string };
  AllCategories: undefined;
  ProductDetail: { catalogProductId?: string; productId?: string; sellerOfferId?: string };
  ShopDetail: { merchantId: string };
  ShopLocation: { next?: "checkout" } | undefined;
  ShopArea: undefined;
  GuestCheckoutChoice: undefined;
  BasketMatch: undefined;
  CommerceCheckout: undefined;
  CommerceOrderDetail: { orderId: string };
  ShopSouthAfrica: undefined;
  CrossBorderPay: { token: string };
  CrossBorderTrack: { token: string };
  BigieProductRequest: { q?: string; scope?: "local" | "international"; tripId?: string; originCountry?: string; originCity?: string; destinationCountry?: string; destinationCity?: string; savedAddressId?: string } | undefined;
  BigieChat: { taskId?: string; scope?: "local" | "international" } | undefined;
  BigieRequests: undefined;
  BigieTrips: { mode?: "publish" | "find" | "mine"; scope?: "local" | "international" } | undefined;
  BigieBuy: { mode?: "buy" | "deliveries"; scope?: "local" | "international" } | undefined;
  HelperApply: undefined;
  CourierApply: undefined;
  HelperJobs: undefined;
  BigieHelper: undefined;
  HelperJob: { taskId: string; tripId?: string };
  HelperAccepted: undefined;
  BigieActiveDelivery: { taskId: string };
  HelperCashEarnings: undefined;
  BigieEarnings: undefined;
  BigieMessages: undefined;
  HelperOffers: undefined;
  ForgotPassword: undefined;
  ResetPassword: { token?: string } | undefined;
};

export type AccountStackParamList = {
  AccountHome: undefined;
  CourierCenter: undefined;
  CourierNearby: undefined;
  CourierEarnings: undefined;
};

export type ClientTabParamList = {
  Home: undefined;
  Search: undefined;
  Orders: undefined;
  Cart: undefined;
  Account: import("@react-navigation/native").NavigatorScreenParams<AccountStackParamList> | undefined;
};

export type GuestTabParamList = {
  Home: undefined;
  Search: undefined;
  Cart: undefined;
  SignIn: undefined;
};

export type GuestStackParamList = RootStackParamList;

export type WorkerTabParamList = {
  Home: undefined;
  NearbyGigs: undefined;
  Support: undefined;
  Earnings: undefined;
  Profile: undefined;
};
