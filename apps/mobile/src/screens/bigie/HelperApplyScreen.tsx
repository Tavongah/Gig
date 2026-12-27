import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { AppButton } from "../../components/AppButton";
import { FormInput } from "../../components/FormInput";
import { DutsCard } from "../../components/DutsCard";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import {
  BIGIE_APPLICATION_DOCUMENTS_NEEDED_COPY,
  BIGIE_APPLICATION_RECEIVED_COPY,
  BIGIE_APPLICATION_REVIEW_COPY,
  BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY,
  BIGIE_DOCUMENT_UPLOAD_POLICY_COPY,
  BIGIE_IDENTITY_PRIVACY_NOTICE,
  BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION,
  BIGIE_MOTORIZED_POLICY_COPY,
  BIGIE_TRANSPORT_CUSTOMER_OPTIONS,
  BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY,
  BIGIE_WALKER_POLICY_COPY,
  bigieTransportLabel,
  type BigieTransportMethod
} from "@gigflow/shared";
import { CountryField } from "../../components/bigie/CountryCityFields";
import { IdentityImageField } from "../../components/IdentityImageField";
import { api, type HelperStatus } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperApply">;

function statusCopy(status: HelperStatus | null, documentsComplete = true, uploadsOpen = false): { title: string; body: string } {
  if (status === "PENDING") {
    if (!documentsComplete) {
      return {
        title: "Documents required",
        body: uploadsOpen ? BIGIE_APPLICATION_DOCUMENTS_NEEDED_COPY : BIGIE_APPLICATION_RECEIVED_COPY
      };
    }
    return {
      title: "Awaiting admin review",
      body: BIGIE_APPLICATION_REVIEW_COPY
    };
  }
  if (status === "DRAFT") {
    return {
      title: "Application started",
      body: "Save your details now. Identity photographs are collected only when document collection is open. Approval is still required before any delivery."
    };
  }
  if (status === "CORRECTIONS_REQUIRED") {
    return {
      title: "Corrections required",
      body: "Update the requested details and submit again. You can keep shopping."
    };
  }
  if (status === "APPROVED") {
    return {
      title: "You're approved to help",
      body: "You can post a trip and see open requests. You can keep shopping."
    };
  }
  if (status === "REJECTED") {
    return {
      title: "Application not approved",
      body: "This helper application was not approved. You can correct the details and submit again, or keep shopping."
    };
  }
  if (status === "SUSPENDED") {
    return {
      title: "Helper profile suspended",
      body: "This helper profile is suspended. You can keep shopping."
    };
  }
  return {
    title: "Become a Bigie",
    body: "Apply with this same account. Shopping stays available while DUTS reviews the application."
  };
}

export function HelperApplyScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const queryClient = useQueryClient();
  const { ready, enabled } = useBigieFlag();
  const query = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const uploadsOpen = query.data?.documentUploadsEnabled === true;
  const apply = useMutation({
    mutationFn: () => api.bigieApplyHelper(session!.token),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
      await queryClient.invalidateQueries({ queryKey: ["account-capabilities"] });
    }
  });
  const [transportError, setTransportError] = useState<string | null>(null);
  const [legalName, setLegalName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [residenceCountry, setResidenceCountry] = useState("");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [idExpiresOn, setIdExpiresOn] = useState("");
  const [idType, setIdType] = useState<"NATIONAL_ID" | "PASSPORT" | "DRIVER_LICENSE">("PASSPORT");
  const [identityFront, setIdentityFront] = useState<string | null>(null);
  const [identityBack, setIdentityBack] = useState<string | null>(null);
  const [profilePhoto, setProfilePhoto] = useState<string | null>(null);
  const [passportPage, setPassportPage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [accuracyConfirmed, setAccuracyConfirmed] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [plate, setPlate] = useState("");
  const [vehicleMethod, setVehicleMethod] = useState<BigieTransportMethod>("CAR");
  const addTransport = useMutation({
    mutationFn: (method: BigieTransportMethod) => api.bigieApplyTransport(session!.token, method),
    onSuccess: async () => {
      setTransportError(null);
      await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
      await queryClient.invalidateQueries({ queryKey: ["account-capabilities"] });
    },
    onError: (err: unknown) => {
      setTransportError(err instanceof Error ? err.message : "Couldn't apply for that method.");
    }
  });

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session) {
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
    }
  }, [enabled, navigation, ready, session]);

  useEffect(() => {
    if (query.data?.profile?.privacyAcknowledgedAt) setPrivacyAcknowledged(true);
  }, [query.data?.profile?.privacyAcknowledgedAt]);

  useEffect(() => {
    const profile = query.data?.profile;
    if (!profile) return;
    if (profile.legalName) setLegalName(profile.legalName);
    if (profile.dateOfBirth) setDateOfBirth(profile.dateOfBirth);
    if (profile.residenceCountry) setResidenceCountry(profile.residenceCountry);
    if (profile.idIssuingCountry) setIssuingCountry(profile.idIssuingCountry);
    if (profile.idExpiresOn) setIdExpiresOn(profile.idExpiresOn);
    if (profile.idDocumentType) setIdType(profile.idDocumentType);
  }, [query.data?.profile]);

  if (!ready || !session) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const profile = query.data?.profile ?? null;
  const documentsComplete = profile?.identityDocumentsComplete === true;
  const copy = statusCopy(profile?.status ?? null, documentsComplete, uploadsOpen);
  const error = apply.error ?? query.error;
  const canEditDetails = Boolean(profile && profile.status !== "PENDING" && profile.status !== "APPROVED" && profile.status !== "SUSPENDED");
  const canFinishDocuments = Boolean(profile?.status === "PENDING" && !documentsComplete);

  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">{copy.title}</Text>
        <DutsCard className="gap-3 p-5">
          <Text className="text-sm leading-5 text-muted">{copy.body}</Text>
          {profile?.rejectionReason ? (
            <Text className="text-sm leading-5 text-ink">{profile.rejectionReason}</Text>
          ) : null}
        </DutsCard>
        {query.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
        <ErrorMessage message={error instanceof Error ? error.message : null} />
        {!query.isLoading && !profile ? (
          <AppButton label="Become a Bigie" onPress={() => apply.mutate()} loading={apply.isPending} disabled={apply.isPending} />
        ) : null}
        {profile && profile.status === "APPROVED" ? (
          <AppButton label="Register journey interest" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "international" })} />
        ) : null}
        {canEditDetails ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-sm leading-5 text-muted">{BIGIE_IDENTITY_PRIVACY_NOTICE}</Text>
            <AppButton
              label={privacyAcknowledged ? "Privacy notice acknowledged" : "Acknowledge the privacy notice"}
              variant="secondary"
              onPress={() => setPrivacyAcknowledged((current) => !current)}
            />
            <FormInput label="Legal full name" value={legalName} onChangeText={setLegalName} />
            <FormInput label="Date of birth (YYYY-MM-DD)" value={dateOfBirth} onChangeText={setDateOfBirth} />
            <CountryField label="Country of residence" country={residenceCountry} onCountry={setResidenceCountry} />
            <CountryField label="Document country" country={issuingCountry} onCountry={setIssuingCountry} />
            <FormInput label="Document expiry (YYYY-MM-DD)" value={idExpiresOn} onChangeText={setIdExpiresOn} />
            <AppButton
              label={idType === "PASSPORT" ? "Using a passport" : idType === "NATIONAL_ID" ? "Using a national ID" : "Using a driver's license"}
              variant="secondary"
              onPress={() => setIdType(idType === "PASSPORT" ? "NATIONAL_ID" : idType === "NATIONAL_ID" ? "DRIVER_LICENSE" : "PASSPORT")}
            />
            {uploadsOpen ? (
              <>
                <IdentityImageField label="Identification photograph" value={identityFront} onChange={setIdentityFront} />
                {idType !== "PASSPORT" ? <IdentityImageField label="Other side of the identification" value={identityBack} onChange={setIdentityBack} /> : null}
                <IdentityImageField label="Clear selfie" hint="A recent picture of your face." value={profilePhoto} onChange={setProfilePhoto} />
              </>
            ) : (
              <Text className="text-sm leading-5 text-ink">Identity document collection is not open yet. You can save your details. DUTS will not approve delivery work until identity verification is complete.</Text>
            )}
            <AppButton
              label={accuracyConfirmed ? "Information confirmed as accurate" : "Confirm the information is accurate"}
              variant="secondary"
              onPress={() => setAccuracyConfirmed((current) => !current)}
            />
            {formError ? <Text className="text-sm leading-5 text-ink">{formError}</Text> : null}
            <AppButton
              label="Save draft"
              variant="secondary"
              onPress={() => {
                setFormError(null);
                void (async () => {
                  try {
                    await api.bigieSaveIdentity(session.token, {
                      legalName,
                      dateOfBirth,
                      idDocumentType: idType,
                      idIssuingCountry: issuingCountry,
                      residenceCountry,
                      idExpiresOn,
                      accuracyConfirmed,
                      privacyAcknowledged,
                      privacyNoticeVersion: privacyAcknowledged ? BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION : undefined
                    });
                    if (uploadsOpen && identityFront) await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_FRONT", file: identityFront });
                    if (uploadsOpen && idType !== "PASSPORT" && identityBack) await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_BACK", file: identityBack });
                    if (uploadsOpen && profilePhoto) await api.bigieUploadIdentity(session.token, { kind: "PROFILE_PHOTO", file: profilePhoto });
                    await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                  } catch (err: unknown) {
                    setFormError(err instanceof Error ? err.message : "The draft could not be saved.");
                  }
                })();
              }}
            />
            <AppButton
              label="Submit application"
              disabled={!accuracyConfirmed || !privacyAcknowledged}
              onPress={() => {
                setFormError(null);
                void (async () => {
                  try {
                    await api.bigieSaveIdentity(session.token, {
                      legalName,
                      dateOfBirth,
                      idDocumentType: idType,
                      idIssuingCountry: issuingCountry,
                      residenceCountry,
                      idExpiresOn,
                      accuracyConfirmed: true,
                      privacyAcknowledged: true,
                      privacyNoticeVersion: BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION
                    });
                    if (uploadsOpen && identityFront) await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_FRONT", file: identityFront });
                    if (uploadsOpen && idType !== "PASSPORT" && identityBack) await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_BACK", file: identityBack });
                    if (uploadsOpen && profilePhoto) await api.bigieUploadIdentity(session.token, { kind: "PROFILE_PHOTO", file: profilePhoto });
                    await api.bigieSubmitIdentity(session.token);
                    await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                  } catch (err: unknown) {
                    setFormError(err instanceof Error ? err.message : "The application could not be submitted.");
                  }
                })();
              }}
            />
          </DutsCard>
        ) : null}
        {canFinishDocuments ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">Identification</Text>
            {uploadsOpen ? (
              <>
                <IdentityImageField label="Identification photograph" value={identityFront} onChange={setIdentityFront} />
                {profile?.idDocumentType !== "PASSPORT" ? <IdentityImageField label="Other side of the identification" value={identityBack} onChange={setIdentityBack} /> : null}
                <IdentityImageField label="Clear selfie" hint="A recent picture of your face." value={profilePhoto} onChange={setProfilePhoto} />
                {formError ? <Text className="text-sm leading-5 text-ink">{formError}</Text> : null}
                <AppButton
                  label="Save identification photographs"
                  disabled={!identityFront || !profilePhoto || (profile?.idDocumentType !== "PASSPORT" && !identityBack)}
                  onPress={() => {
                    setFormError(null);
                    void (async () => {
                      try {
                        if (identityFront) await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_FRONT", file: identityFront });
                        if (profile?.idDocumentType !== "PASSPORT" && identityBack) {
                          await api.bigieUploadIdentity(session.token, { kind: "IDENTITY_BACK", file: identityBack });
                        }
                        if (profilePhoto) await api.bigieUploadIdentity(session.token, { kind: "PROFILE_PHOTO", file: profilePhoto });
                        await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                      } catch (err: unknown) {
                        setFormError(err instanceof Error ? err.message : "The identification could not be saved.");
                      }
                    })();
                  }}
                />
              </>
            ) : (
              <Text className="text-sm leading-5 text-ink">{BIGIE_APPLICATION_RECEIVED_COPY}</Text>
            )}
          </DutsCard>
        ) : null}
        {profile?.status === "APPROVED" && !profile.internationalEligibleAt ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">Add a passport</Text>
            <Text className="text-sm leading-5 text-muted">
              International trips need a valid passport. You do not need to repeat the rest of this application.
            </Text>
            {uploadsOpen ? (
              <>
                <IdentityImageField label="Passport photograph page" value={passportPage} onChange={setPassportPage} />
                <AppButton
                  label="Submit passport"
                  variant="secondary"
                  disabled={!passportPage}
                  onPress={() => {
                    if (!passportPage) return;
                    setFormError(null);
                    void api
                      .bigieUploadIdentity(session.token, { kind: "PASSPORT_PAGE", file: passportPage })
                      .then(async () => {
                        await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                      })
                      .catch((err: unknown) => {
                        setFormError(err instanceof Error ? err.message : "The passport could not be saved.");
                      });
                  }}
                />
              </>
            ) : (
              <Text className="text-sm leading-5 text-ink">Identity document collection is not open yet.</Text>
            )}
            {formError ? <Text className="text-sm leading-5 text-ink">{formError}</Text> : null}
          </DutsCard>
        ) : null}
        {profile && profile.status === "APPROVED" ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">My Transport Methods</Text>
            <Text className="text-sm leading-5 text-muted">
              Each method is reviewed on its own. Shopping stays available. Suspending one method leaves the others usable.
            </Text>
            <Text className="text-sm leading-5 text-muted">Each transport method is reviewed separately. Walking, bicycle, and bus still use the identity check above.</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_DOCUMENT_UPLOAD_POLICY_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_WALKER_POLICY_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_MOTORIZED_POLICY_COPY}</Text>
            {(profile.transports ?? []).map((row) => (
              <View key={row.id} className="gap-1">
                <Text className="text-base font-semibold text-ink">
                  {bigieTransportLabel(row.method)} · {row.status.toLowerCase()}
                </Text>
                {row.statusReason ? <Text className="text-sm leading-5 text-ink">{row.statusReason}</Text> : null}
                <Text className="text-sm leading-5 text-muted">
                  Recorded checks, not verified: licence {row.licenceStatus.toLowerCase()}, registration{" "}
                  {row.registrationStatus.toLowerCase()}, insurance {row.insuranceStatus.toLowerCase()}, suitability{" "}
                  {row.suitabilityStatus.toLowerCase()}.
                </Text>
                {(row.vehicles ?? []).map((vehicle) => (
                  <Text key={vehicle.id} className="text-sm leading-5 text-muted">
                    Vehicle last4 {vehicle.plateLast4 ?? "—"} · {vehicle.status.toLowerCase()}
                  </Text>
                ))}
              </View>
            ))}
            {profile.status === "APPROVED" ? (
              <View className="gap-2">
                <Text className="text-sm leading-5 text-muted">
                  Walker does not need a vehicle record. Motorized methods need a vehicle, then DUTS document checks.
                </Text>
                <FormInput label="Plate" value={plate} onChangeText={setPlate} autoCapitalize="characters" />
                <AppButton
                  label="Register car vehicle"
                  variant="secondary"
                  onPress={() => {
                    const method: BigieTransportMethod = "CAR";
                    setVehicleMethod(method);
                    void api
                      .bigieRegisterVehicle(session.token, { method, plate })
                      .then(async () => {
                        setTransportError(null);
                        await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                      })
                      .catch((err: unknown) => {
                        setTransportError(err instanceof Error ? err.message : "Couldn't save that vehicle.");
                      });
                  }}
                />
                <AppButton
                  label="Add synthetic car document check"
                  variant="secondary"
                  onPress={() => {
                    const png =
                      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
                    void api
                      .bigieUploadDocument(session.token, {
                        method: vehicleMethod,
                        kind: "LICENCE",
                        file: png
                      })
                      .then(async () => {
                        setTransportError(null);
                        await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
                      })
                      .catch((err: unknown) => {
                        setTransportError(err instanceof Error ? err.message : "Couldn't save that document check.");
                      });
                  }}
                />
              </View>
            ) : null}
            {BIGIE_TRANSPORT_CUSTOMER_OPTIONS.filter((option) => option.key !== "CHOOSE").map((option) => {
              const method = option.key as BigieTransportMethod;
              const existing = (profile.transports ?? []).some((row) => row.method === method);
              if (existing) return null;
              return (
                <AppButton
                  key={method}
                  label={`Apply · ${option.icon} ${option.label}`}
                  variant="secondary"
                  onPress={() => addTransport.mutate(method)}
                  loading={addTransport.isPending}
                  disabled={addTransport.isPending}
                />
              );
            })}
            {transportError ? <Text className="text-sm leading-5 text-ink">{transportError}</Text> : null}
          </DutsCard>
        ) : null}
        {profile?.status === "APPROVED" ? (
          <>
            <AppButton label="Post a trip" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "international" })} />
            <AppButton label="Helper Jobs" onPress={() => navigation.navigate("HelperJobs")} variant="secondary" />
          </>
        ) : null}
      </View>
    </Screen>
  );
}
