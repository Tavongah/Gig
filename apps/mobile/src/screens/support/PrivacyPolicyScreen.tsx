import { ScrollView, Text } from "react-native";
import { DutsCard } from "../../components/DutsCard";
import { Screen } from "../../components/Screen";
import { APP_NAME } from "../../lib/brand";
import { SUPPORT_EMAIL, formatSupportPhoneDisplay } from "../../lib/support";

export function PrivacyPolicyScreen() {
  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
        <DutsCard className="gap-3 p-5">
          <Text className="text-xl font-black text-ink">Privacy Policy</Text>
          <Text className="text-xs text-muted">Last updated: December 27, 2026</Text>

          <Text className="text-sm leading-5 text-muted">
            {APP_NAME} provides a marketplace that connects customers with local workers, shops, and delivery help. This
            policy matches the privacy policy at duts.tech/privacy.
          </Text>

          <Text className="text-base font-black text-ink">Information we collect</Text>
          <Text className="text-sm leading-5 text-muted">
            Account details you give us: name, email, password, and phone number when you add one. If you use Sign in
            with Apple or another configured social sign-in, we receive the identifier and email those services provide.
            We store a profile photo only if you upload one. Marketplace and delivery details include shop orders, cart
            contents, addresses you enter, pickup and drop-off locations, delivery status, messages, and the price you
            agree with a delivery person. When a delivery is paid in cash, we record that you and the assigned delivery person confirmed the
            amount. DUTS does not receive that cash. Card payments are processed by Stripe. DUTS does not store full card
            numbers. A phone verification code is not included in production responses. If you use WhatsApp to shop, we
            store the phone number and the order conversation needed to complete that request. Identity documents
            are not being collected yet. When you apply as a Bigie and collection opens, DUTS will collect your legal
            name, date of birth, country of residence, identification type, issuing country, document expiry, identity
            document images, and a clear selfie. International delivery also requires a valid passport. An authorized
            administrator will manually review those details to confirm that you are at least 18, are the person on the
            document, and to reduce impersonation and fraud. DUTS does not use facial recognition, biometric liveness
            checks, automated document authentication, or a paid identity service. Manual review does not guarantee
            that a document is authentic. Files are encrypted, scanned for malware, and stored in a private
            DigitalOcean Spaces bucket in the United States, with a separate private backup bucket. The buckets are
            not public and are separate from marketplace images. Only authorized DUTS administrators can open a
            document for the verification review, and that access is recorded. Other customers, shops, and Bigies do
            not receive the document. The operating retention period is 365 days, after which the encrypted file is
            deleted from primary and backup storage. You can decline collection, but DUTS cannot then complete
            identity verification or approve delivery work. Storage outside Zimbabwe waits for the required
            cross-border transfer conditions.
          </Text>

          <Text className="text-base font-black text-ink">How we use information</Text>
          <Text className="text-sm leading-5 text-muted">
            We use this information to create and protect accounts, show shops and products, match a delivery with an
            available Bigie or courier, record the price you accept, confirm cash delivery, verify a Bigie applicant,
            prevent fraud, and answer support requests. We do not sell your personal information.
          </Text>

          <Text className="text-base font-black text-ink">Sharing</Text>
          <Text className="text-sm leading-5 text-muted">
            We share limited information with Stripe for card payments, with Apple and Firebase when you use social
            sign-in, with mapping providers when an address is checked, and with WhatsApp or the configured messaging
            provider when you use those channels. When identity collection is open, DigitalOcean Spaces stores the
            encrypted identity files and ClamAV scans uploaded files before they are accepted. The shop, courier, or
            Bigie involved in your order receives the details needed to complete it. We may disclose information if
            required by law.
          </Text>

          <Text className="text-base font-black text-ink">Location</Text>
          <Text className="text-sm leading-5 text-muted">
            Location is used, when you allow it, to set pickup and drop-off points, show nearby work, and confirm arrival.
            The app asks for location, camera, and photo permission before using them.
          </Text>

          <Text className="text-base font-black text-ink">Retention and deletion</Text>
          <Text className="text-sm leading-5 text-muted">
            You can delete your account in Profile, and on the account status screen. Deletion asks you to confirm twice.
            It signs you out, suspends the account, and replaces the login name, email, phone, password, profile photo,
            address, saved location, social sign-in identifier, and Stripe customer identifier. The account row is not
            erased. Orders, delivery records, cash confirmations, and messages can remain so a completed transaction can
            still be shown and so payment, fraud, and legal records can be kept. You can ask what information DUTS
            holds, ask for a correction when it is false or misleading, object to processing, and ask for false or
            misleading information to be deleted.
          </Text>

          <Text className="text-base font-black text-ink">Children</Text>
          <Text className="text-sm leading-5 text-muted">
            {APP_NAME} is not directed to children under 13. Do not create an account if you are under 13.
          </Text>

          <Text className="text-base font-black text-ink">Contact</Text>
          <Text className="text-sm leading-5 text-muted">
            Privacy questions: {SUPPORT_EMAIL} · {formatSupportPhoneDisplay()}
          </Text>
        </DutsCard>
      </ScrollView>
    </Screen>
  );
}
