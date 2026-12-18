/**
 * One description of which Stripe methods a screen may show.
 * Courier gig card checkout reuses the existing hosted Checkout session.
 * Apple Pay, Google Pay, and PaymentSheet stay off until the device,
 * merchant configuration, and native sheet are all present.
 * Bigie delivery fees, purchase budgets, commissions, and reimbursements
 * are not card charges.
 */

export type CheckoutPurpose = "COURIER_GIG" | "BIGIE_DELIVERY" | "PURCHASE_BUDGET" | "COMMISSION" | "REIMBURSEMENT";

export type CheckoutPlatform = "ios" | "android" | "web";

export type CheckoutWalletId = "card" | "apple_pay" | "google_pay" | "payment_sheet";

export type CheckoutWallet = {
  id: CheckoutWalletId;
  available: boolean;
  reason: string;
};

export function checkoutWalletAvailability(input: {
  purpose: CheckoutPurpose;
  platform: CheckoutPlatform;
  stripeConfigured: boolean;
  publishableKeyPresent: boolean;
  applePayEnabled: boolean;
  googlePayEnabled: boolean;
  paymentSheetEnabled: boolean;
  appleMerchantIdPresent: boolean;
  paymentSheetNativePresent: boolean;
}): CheckoutWallet[] {
  if (input.purpose !== "COURIER_GIG") {
    const reason = "This amount is settled outside card checkout.";
    return [
      { id: "card", available: false, reason },
      { id: "apple_pay", available: false, reason },
      { id: "google_pay", available: false, reason },
      { id: "payment_sheet", available: false, reason }
    ];
  }

  const cardReady = input.stripeConfigured && input.publishableKeyPresent;
  const sheetReady = input.paymentSheetEnabled && input.paymentSheetNativePresent && cardReady;
  const appleReady =
    sheetReady && input.applePayEnabled && input.appleMerchantIdPresent && input.platform === "ios";
  const googleReady = sheetReady && input.googlePayEnabled && input.platform === "android";

  return [
    {
      id: "card",
      available: cardReady,
      reason: cardReady ? "Hosted Stripe Checkout can charge a courier gig." : "Stripe is not configured."
    },
    {
      id: "apple_pay",
      available: appleReady,
      reason: appleReady
        ? "Apple Pay can be offered in the payment sheet."
        : "Apple Pay stays hidden until the merchant id, the payment sheet, and an iPhone are all configured."
    },
    {
      id: "google_pay",
      available: googleReady,
      reason: googleReady
        ? "Google Pay can be offered in the payment sheet."
        : "Google Pay stays hidden until the payment sheet and an Android device are both configured."
    },
    {
      id: "payment_sheet",
      available: sheetReady,
      reason: sheetReady
        ? "The native payment sheet is configured."
        : "This build does not include the native Stripe payment sheet."
    }
  ];
}
