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
  BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY,
  BIGIE_DOCUMENT_UPLOAD_POLICY_COPY,
  BIGIE_MOTORIZED_POLICY_COPY,
  BIGIE_NO_INSURANCE_GUARANTEE_COPY,
  BIGIE_NO_PASSENGER_COPY,
  BIGIE_TRANSPORT_CUSTOMER_OPTIONS,
  BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY,
  BIGIE_VEHICLE_INDEPENDENCE_COPY,
  BIGIE_WALKER_POLICY_COPY,
  bigieTransportLabel,
  type BigieTransportMethod
} from "@gigflow/shared";
import { api, type HelperStatus } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperApply">;

function statusCopy(status: HelperStatus | null): { title: string; body: string } {
  if (status === "PENDING") {
    return {
      title: "Application pending",
      body: "DUTS is reviewing your helper application. You can keep shopping."
    };
  }
  if (status === "APPROVED") {
    return {
      title: "You're approved to help",
      body: "Open Helper Jobs to see open requests and send one price. You can keep shopping."
    };
  }
  if (status === "REJECTED") {
    return {
      title: "Application not approved",
      body: "This helper application was not approved. You can keep shopping."
    };
  }
  if (status === "SUSPENDED") {
    return {
      title: "Helper profile suspended",
      body: "This helper profile is suspended. You can keep shopping."
    };
  }
  return {
    title: "Become a helper",
    body: "Apply with this same account. Shopping, your cart, and orders stay as they are. You can keep shopping while DUTS reviews it."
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
  const apply = useMutation({
    mutationFn: () => api.bigieApplyHelper(session!.token),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["bigie-helper-me"] });
      await queryClient.invalidateQueries({ queryKey: ["account-capabilities"] });
    }
  });
  const [transportError, setTransportError] = useState<string | null>(null);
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

  if (!ready || !session) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const profile = query.data?.profile ?? null;
  const copy = statusCopy(profile?.status ?? null);
  const error = apply.error ?? query.error;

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
          <AppButton label="Apply to help" onPress={() => apply.mutate()} loading={apply.isPending} disabled={apply.isPending} />
        ) : null}
        {profile ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">My Transport Methods</Text>
            <Text className="text-sm leading-5 text-muted">
              Each method is reviewed on its own. Shopping stays available. Suspending one method leaves the others usable.
            </Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_DOCUMENT_UPLOAD_POLICY_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_VEHICLE_INDEPENDENCE_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_WALKER_POLICY_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_MOTORIZED_POLICY_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_NO_INSURANCE_GUARANTEE_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_NO_PASSENGER_COPY}</Text>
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
          <AppButton label="Helper Jobs" onPress={() => navigation.navigate("HelperJobs")} variant="secondary" />
        ) : null}
      </View>
    </Screen>
  );
}
