import { useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  courierApplySchema,
  MAX_WORKER_TRAVEL_MILES,
  phase1TransportModes,
  transportModeLabels
} from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { DutsCard } from "../../components/DutsCard";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "CourierApply">;
type Phase1Transport = (typeof phase1TransportModes)[number];

function CheckRow({
  label,
  checked,
  onPress,
  testID
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  testID: string;
}) {
  const box = (
    <View
      className={`h-6 w-6 items-center justify-center rounded-md border-2 ${
        checked ? "border-brand bg-brand" : "border-border bg-card"
      }`}
    >
      {checked ? <Text className="text-xs font-black text-white">✓</Text> : null}
    </View>
  );
  if (Platform.OS === "web") {
    return (
      <button
        type="button"
        data-testid={testID}
        aria-pressed={checked}
        role="checkbox"
        aria-checked={checked}
        onClick={onPress}
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 48,
          background: "transparent",
          border: "none",
          padding: 0,
          cursor: "pointer",
          width: "100%",
          textAlign: "left"
        }}
      >
        {box}
        <span style={{ flex: 1, fontSize: 14, color: DUTS.ink }}>{label}</span>
      </button>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      testID={testID}
      className="min-h-[48px] flex-row items-center gap-3"
    >
      {box}
      <Text className="flex-1 text-sm text-ink">{label}</Text>
    </Pressable>
  );
}

function TransportChip({
  mode,
  selected,
  onSelect
}: {
  mode: Phase1Transport;
  selected: boolean;
  onSelect: (mode: Phase1Transport) => void;
}) {
  const label = transportModeLabels[mode];
  const testID = `courier-transport-${mode}`;
  const chipStyle = {
    minHeight: 48,
    justifyContent: "center" as const,
    borderRadius: 9999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: selected ? DUTS.brand : DUTS.surface,
    borderWidth: selected ? 0 : 1,
    borderColor: DUTS.border
  };

  if (Platform.OS === "web") {
    return (
      <button
        type="button"
        data-testid={testID}
        aria-pressed={selected}
        aria-label={label}
        role="radio"
        onClick={() => onSelect(mode)}
        style={{
          ...chipStyle,
          cursor: "pointer",
          display: "flex",
          alignItems: "center"
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: selected ? "#FFFFFF" : DUTS.label
          }}
        >
          {label}
        </span>
      </button>
    );
  }

  return (
    <Pressable
      onPress={() => onSelect(mode)}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      testID={testID}
      style={chipStyle}
    >
      <Text className={`text-xs font-bold ${selected ? "text-white" : "text-label"}`}>{label}</Text>
    </Pressable>
  );
}

/**
 * Same-account courier application. Does not open worker registration and does not sign the customer out.
 * A selected phase-1 transport mode is required and is always sent. There is no silent WALKING default.
 */
export function CourierApplyScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const setProfile = useSessionStore((state) => state.setProfile);
  const categories = useQuery({
    queryKey: ["gig-categories"],
    queryFn: () => api.listCategories()
  });
  const [serviceCategoryIds, setServiceCategoryIds] = useState<string[]>([]);
  const [bio, setBio] = useState("");
  const [city, setCity] = useState("");
  const [serviceArea, setServiceArea] = useState("");
  const [travel, setTravel] = useState("5");
  const [experience, setExperience] = useState("");
  const [hourly, setHourly] = useState("");
  const [minJob, setMinJob] = useState("50");
  const [hasVehicle, setHasVehicle] = useState(false);
  const [idAck, setIdAck] = useState(false);
  const [addressAck, setAddressAck] = useState(false);
  const [rulesAck, setRulesAck] = useState(false);
  const [backgroundAck, setBackgroundAck] = useState(false);
  const [transportMode, setTransportMode] = useState<Phase1Transport | "">("");
  const transportModeRef = useRef<Phase1Transport | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function selectTransport(mode: Phase1Transport): void {
    transportModeRef.current = mode;
    setTransportMode(mode);
    setError(null);
  }

  function toggleCategory(id: string): void {
    setServiceCategoryIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  async function submit(): Promise<void> {
    if (!session) return;
    const selectedMode = transportModeRef.current || transportMode;
    if (!selectedMode) {
      setError("Choose Walking, Bicycle, or Public Transport.");
      return;
    }
    const hourlyRateCents = hourly.trim() ? Math.round(Number(hourly) * 100) : undefined;
    const payload = {
      bio,
      serviceCategoryIds,
      city,
      serviceArea,
      travelDistanceMiles: Number(travel),
      workExperience: experience,
      ...(hourlyRateCents ? { hourlyRateCents } : {}),
      minJobAmountCents: Math.round(Number(minJob || "50") * 100),
      hasVehicle,
      governmentIdAcknowledged: idAck ? true : false,
      proofOfAddressAcknowledged: addressAck ? true : false,
      platformRulesAgreed: rulesAck ? true : false,
      backgroundCheckConsent: backgroundAck ? true : false,
      transportMode: selectedMode
    };
    const parsed = courierApplySchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the application and try again.");
      return;
    }
    if (
      parsed.data.transportMode !== "WALKING" &&
      parsed.data.transportMode !== "BICYCLE" &&
      parsed.data.transportMode !== "PUBLIC_TRANSPORT"
    ) {
      setError("Choose Walking, Bicycle, or Public Transport.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.applyCourier(session.token, parsed.data);
      const { user } = await api.getMe(session.token);
      setProfile(user);
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Account" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't submit the application.");
    } finally {
      setPending(false);
    }
  }

  if (!session) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const mvp = categories.data?.mvp ?? categories.data?.categories ?? [];
  const selectedLabel = transportMode ? transportModeLabels[transportMode] : "Not selected";

  return (
    <Screen>
      <View className="gap-4" testID="courier-apply-form">
        <Text className="text-2xl font-black text-ink">Become a courier</Text>
        <DutsCard className="gap-3 p-5">
          <Text className="text-sm leading-5 text-muted">
            Approved couriers can earn by delivering DUTS orders. This stays on your current account. Shopping and your cart stay as they are.
          </Text>
        </DutsCard>
        <DutsCard className="gap-4 p-5">
          <Text className="text-sm font-semibold text-label">Services offered</Text>
          {categories.isPending ? <ActivityIndicator color={DUTS.purple} /> : null}
          <View className="flex-row flex-wrap gap-2">
            {mvp.map((category) => {
              const selected = serviceCategoryIds.includes(category.id);
              if (Platform.OS === "web") {
                return (
                  <button
                    key={category.id}
                    type="button"
                    data-testid="courier-category"
                    aria-pressed={selected}
                    onClick={() => toggleCategory(category.id)}
                    style={{
                      minHeight: 48,
                      borderRadius: 9999,
                      paddingLeft: 12,
                      paddingRight: 12,
                      paddingTop: 8,
                      paddingBottom: 8,
                      backgroundColor: selected ? DUTS.brand : DUTS.surface,
                      borderWidth: selected ? 0 : 1,
                      borderColor: DUTS.border,
                      borderStyle: "solid",
                      cursor: "pointer"
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 700, color: selected ? "#FFFFFF" : DUTS.label }}>
                      {category.name}
                    </span>
                  </button>
                );
              }
              return (
                <Pressable
                  key={category.id}
                  onPress={() => toggleCategory(category.id)}
                  testID="courier-category"
                  className={`min-h-[48px] justify-center rounded-full px-3 py-2 ${
                    selected ? "bg-brand" : "border border-border bg-surface"
                  }`}
                >
                  <Text className={`text-xs font-bold ${selected ? "text-white" : "text-label"}`}>{category.name}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput testID="courier-city" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={city} onChangeText={setCity} placeholder="City" />
          <TextInput testID="courier-service-area" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={serviceArea} onChangeText={setServiceArea} placeholder="Service area" />
          <TextInput
            testID="courier-travel"
            className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink"
            value={travel}
            onChangeText={setTravel}
            placeholder={`Max travel distance (1–${MAX_WORKER_TRAVEL_MILES} miles)`}
            keyboardType="numeric"
          />
          <TextInput testID="courier-bio" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={bio} onChangeText={setBio} placeholder="Short bio" multiline />
          <TextInput testID="courier-experience" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={experience} onChangeText={setExperience} placeholder="Work experience" multiline />
          <TextInput testID="courier-hourly" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={hourly} onChangeText={setHourly} placeholder="Hourly rate (optional)" keyboardType="numeric" />
          <TextInput testID="courier-min-job" className="rounded-2xl border border-border bg-surface px-4 py-4 text-ink" value={minJob} onChangeText={setMinJob} placeholder="Minimum job amount ($)" keyboardType="numeric" />
          <CheckRow testID="courier-vehicle" label="I have a vehicle" checked={hasVehicle} onPress={() => setHasVehicle((current) => !current)} />
          <Text className="text-sm font-semibold text-label">How you can deliver</Text>
          <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2">
            {phase1TransportModes.map((mode) => (
              <TransportChip
                key={mode}
                mode={mode}
                selected={transportMode === mode}
                onSelect={selectTransport}
              />
            ))}
          </View>
          <Text testID="courier-transport-selected" className="text-sm font-semibold text-ink">
            Selected transport: {selectedLabel}
          </Text>
          <CheckRow testID="courier-ack-id" label="I acknowledge a government ID is required before approval" checked={idAck} onPress={() => setIdAck((current) => !current)} />
          <CheckRow testID="courier-ack-address" label="I acknowledge proof of address is required" checked={addressAck} onPress={() => setAddressAck((current) => !current)} />
          <CheckRow testID="courier-ack-rules" label="I agree to the platform rules" checked={rulesAck} onPress={() => setRulesAck((current) => !current)} />
          <CheckRow testID="courier-ack-background" label="I consent to a background check" checked={backgroundAck} onPress={() => setBackgroundAck((current) => !current)} />
        </DutsCard>
        <ErrorMessage message={error} />
        <AppButton label="Submit application" onPress={() => void submit()} loading={pending} disabled={pending} />
      </View>
    </Screen>
  );
}
