# DUTS release candidate

This candidate is prepared for commercial launch review. It does not authorize a push, deploy, live charge, production document collection, corridor approval, Buy & Deliver intake, or a paid mobile build.

Homepage presentation remains frozen at `3516adb69c97da435db303d91240b84dc6f4dbd7`.

## Included

- Frozen homepage.
- AES-256-GCM private identity storage. Production document collection stays closed.
- Local, city-to-city, and international delivery. International booking stays closed until an approved Zimbabwe corridor exists.
- Cash paid directly to the assigned Bigie. DUTS cash received stays zero.
- Local and city-to-city EcoCash USD through the existing ZB Smile&Pay provider.
- International Stripe Checkout, still gated by `BIGIE_INTERNATIONAL_CHECKOUT=enabled` and `BIGIE_INTERNATIONAL_CHECKOUT_LIVE=armed`.
- Manual settlement of EcoCash and Stripe payments. No automated payout.
- Buy & Deliver process already implemented, with production intake still closed behind owner approval and administrator activation.

## Migration manifest

The checkout contains **85** migration directories. The latest is `20261218350000_bigie_manual_settlement`.

Production head remains `20261218210000_reviewer_demonstration`. Apply these thirteen additive migrations only during an approved deploy:

1. `20261218220000_bigie_trip_privacy_notes`
2. `20261218230000_bigie_offer_route`
3. `20261218240000_bigie_delivery_guidance`
4. `20261218250000_marketplace_bigie_task`
5. `20261218260000_bigie_request_arrangement`
6. `20261218270000_bigie_offer_arrangements`
7. `20261218280000_bigie_manual_reimbursement`
8. `20261218300000_bigie_international_acknowledgement`
9. `20261218310000_bigie_international_checkout`
10. `20261218320000_bigie_identity_verification`
11. `20261218330000_bigie_identity_draft_default`
12. `20261218340000_bigie_local_electronic_payment`
13. `20261218350000_bigie_manual_settlement`

Application rollback does not reverse these migrations.

## Settlement accounting

Admin finance lists each EcoCash and Stripe payment with:

- Gross customer payment
- Amount received after refunds
- Provider processing fee, or `unavailable` when the provider has not supplied a fee
- DUTS commission
- Bigie earnings
- Product budget and product reimbursement
- Refunds
- Disputes
- Actual settled amount and the unique settlement reference

A settlement reference can be recorded only once. A paid EcoCash or Stripe delivery fee blocks cash collection. A pending EcoCash fee also blocks cash collection. Cash paid to the Bigie is not DUTS revenue.

ZB callback documentation includes `merchantFee` and `clientFee`. DUTS still marks a payment paid only after the official status check. Until a verified fee is stored, the admin list shows the provider fee as unavailable.

## Commission activation procedure

Commission policy activation stays closed. Saving a draft does not activate it. `liveChargeEnabled` remains false and payouts stay manual.

When launch approval is given:

1. Save the approved commission policy draft.
2. Set `BIGIE_COMMISSION_ACTIVATION=authorized` only after owner approval.
3. An administrator opens commission activation from Finance.
4. An administrator activates the approved policy.
5. Keep automated payouts and live commission charges closed.

Do not perform steps 2 to 4 without explicit approval.

## Buy & Deliver activation procedure

Production intake stays closed. `buyAndDeliverRequests` remains `false` until `BIGIE_BUY_AND_DELIVER_INTAKE=authorized` and an administrator opens intake. The request screen still blocks **Buy this for me** while intake is closed.

Customers can already describe products that are not listed on DUTS through **Find items that are not listed**. That path is collection or a find request. It does not authorize a Bigie to spend money.

When launch approval is given, activate in this order and stop if any step fails:

1. Confirm EcoCash status checks and, where an international corridor is approved, Stripe Checkout.
2. Confirm admin funding verification, purchase authorization, receipt recording, manual reimbursement, and unused-fund refund.
3. Confirm an unfunded purchase cannot be executed or receipted.
4. Confirm cash and electronic collection cannot both succeed for the same fee.
5. Set `BIGIE_BUY_AND_DELIVER_INTAKE=authorized` only after that confirmation and owner approval.
6. An administrator opens intake from Buy & Deliver. **Buy this for me** then accepts a product request.
7. Keep the existing sequence: customer describes products; Bigie submits an offer; customer accepts the agreed delivery fee; product budget is funded separately; administrator verifies funding and authorizes the purchase; Bigie purchases; receipt is recorded; delivery is completed; DUTS manually reimburses and settles the Bigie; unused funds are refunded.
8. Use EcoCash for local services and Stripe for international services only where the corridor is approved.
9. Do not enable automated payouts.

Do not perform steps 5 or 6 without explicit approval.

## Local bank cards

Official Smile&Pay documentation at `https://smileandpay.zb.co.zw/documentation` publishes a hosted Standard Checkout:

- `POST /payments/initiate-transaction`
- Required fields: `orderReference`, `amount`, `currencyCode`, `itemName`, `itemDescription`, `returnUrl`, `resultUrl`
- Optional `paymentMethod` includes `CARD`
- Success returns `paymentUrl` for the customer to open
- Status is confirmed with `GET /payments/transaction/{orderReference}/status/check`
- Sandbox base: `https://zbnet.zb.co.zw/wallet_sandbox_api/payments-gateway`
- Production base: `https://zbnet.zb.co.zw/wallet_gateway/payments-gateway`

Express Visa/Mastercard checkout is documented as `POST /payments/express-checkout/mpgs` and requires the card number, expiry, and security code. DUTS will not collect card numbers.

Cards stay closed on DUTS until the remaining merchant questions are answered and a hosted implementation is approved. EcoCash and Stripe are not waiting on that work.

Questions for ZB:

1. Is Standard Checkout with `paymentMethod=CARD` enabled on the DUTS live merchant account?
2. If `paymentMethod` is omitted, does the hosted page offer Visa and Mastercard without DUTS collecting card data?
3. After a hosted card payment, does `GET /payments/transaction/{orderReference}/status/check` return the same `PAID` confirmation used for EcoCash?
4. Does the status-check response include `merchantFee` or `clientFee`, or are those fields only on the callback?
5. How should DUTS verify that a callback is authentic before treating it as a hint to run the status check?
6. What is the live settlement timetable for card payments, and where is the merchant fee reported?
7. Are USD card payments supported for this merchant, using currency code `840`?

## Notification readiness

- iOS APNs credentials are present for `com.gigflow.ios`.
- Android FCM is not configured.
- Production `NOTIFICATION_TRANSPORT` remains `mock`.
- Do not send real notifications from this candidate.

## Production deployment and rollback

Do not deploy without explicit approval.

1. Confirm the candidate commit and that production is still serving `5a9e03966aae0f3217a1d41c56c48389d233e0e4`.
2. Confirm the known rollback image `gigflow-api:rollback-a1d2cd107593083f3f24fd3a665bdde6c4472f76` is unchanged.
3. `deploy.sh` tags the running image as `gigflow-api:rollback-<current-release>` before building.
4. The script builds while the current API keeps serving, takes a backup, then applies migrations.
5. The migration gate requires 85 successful migrations ending at `20261218350000_bigie_manual_settlement`.
6. After a healthy start, `/health` and `/ready` must succeed.
7. If the new API fails, restore the preserved rollback image. Do not reverse the database as part of application rollback.
8. Keep `BIGIE_DOCUMENT_UPLOADS_ENABLED` unset. Keep international checkout flags unset until separately approved. Keep Buy & Deliver intake closed.

## Physical testing checklist

Physical device testing has not been confirmed.

- [ ] Frozen homepage on a phone-width screen
- [ ] Local delivery request, offer, accept, cash confirmation
- [ ] City-to-city delivery visibility and offer
- [ ] EcoCash payment stays pending until status check
- [ ] Paid EcoCash blocks cash collection
- [ ] International request stays closed without an approved corridor
- [ ] Stripe Checkout only after the international flags are armed
- [ ] Identity application with synthetic documents only
- [ ] Admin settlement, refund, and dispute screens
- [ ] Buy & Deliver remains unavailable
- [ ] Push notification on iOS after transport is switched from mock
- [ ] Android notification after FCM is configured

## iOS and Android release instructions

Do not start a paid EAS build, replace the Android APK, or submit to Apple without explicit approval.

iOS:

- Bundle `com.gigflow.ios`
- Team `DUSL7Z8ZQH`
- App Store Connect app `6790204265`
- Production profile uses `https://api.duts.tech/v1`
- Do not submit existing build 46

Android:

- Package `com.gigflow.android`
- Production profile builds an app bundle
- Internal APK profile is `production-apk`
- Production API URL is `https://api.duts.tech/v1`

## Still closed

- Production deploy
- Live charges
- Production identity document collection
- International corridor approval
- Buy & Deliver production intake
- Local bank card checkout
- Automated payouts
- Paid mobile builds and store submission
