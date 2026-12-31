import { useState } from "react";
import { Text, View } from "react-native";
import type { LocationConfirmation } from "@gigflow/shared";
import { api, type BigieTaskDto } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";
import { ErrorMessage } from "../ErrorMessage";
import { AssistField, errorText } from "./CustomsDeclaration";

type Place = BigieTaskDto["location"] | undefined;

function area(place: Place): string {
  return [...new Set([place?.label, place?.city].filter(Boolean))].join(", ");
}

/** Lets the customer and the assigned Bigie agree the exact places before collection. */
export function MeetingPlaceCard({
  token,
  taskId,
  role,
  pickup,
  delivery,
  confirmation,
  onSaved
}: {
  token: string;
  taskId: string;
  role: "customer" | "helper";
  pickup: Place;
  delivery: Place;
  confirmation?: LocationConfirmation | null;
  onSaved?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(pickup?.line ?? "");
  const [to, setTo] = useState(delivery?.line ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirmation?.open) return null;

  const mine = role === "customer" ? confirmation.customerConfirmedAt : confirmation.helperConfirmedAt;
  const theirs = role === "customer" ? confirmation.helperConfirmedAt : confirmation.customerConfirmedAt;
  const other = role === "customer" ? "Your Bigie" : "The customer";

  async function save() {
    const a = from.trim();
    const b = to.trim();
    if (a.length === 1 || b.length === 1) return setError("Add a little more detail.");
    setBusy(true);
    setError(null);
    try {
      await api.bigieConfirmLocation(token, taskId, { ...(a ? { pickup: a } : {}), ...(b && delivery ? { delivery: b } : {}) });
      setEditing(false);
      onSaved?.();
    } catch (err) {
      setError(errorText(err, "The meeting place was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DutsCard className="gap-3 p-4" testID="meeting-place-card">
      <Text className="text-lg font-black text-ink">Exact meeting places</Text>
      <Text className="text-sm leading-5" style={{ color: mine && theirs ? DUTS.success : DUTS.muted }}>
        {mine && theirs ? "You both confirmed." : mine ? `You confirmed. Waiting for ${other.charAt(0).toLowerCase()}${other.slice(1)}.` : theirs ? `${other} confirmed. Please check and confirm.` : "Agree where to collect and deliver before collection."}
      </Text>
      {editing ? (
        <>
          <AssistField label={`Pickup in ${area(pickup)}`} value={from} onChangeText={setFrom} maxLength={200} placeholder="Street, stand number or landmark" />
          {delivery ? <AssistField label={`Delivery in ${area(delivery)}`} value={to} onChangeText={setTo} maxLength={200} placeholder="Street, stand number or landmark" /> : null}
          <ErrorMessage message={error} />
          <AppButton label="Confirm meeting places" loading={busy} disabled={busy} onPress={() => void save()} />
          <AppButton label="Cancel" variant="secondary" size="md" onPress={() => setEditing(false)} />
        </>
      ) : (
        <>
          {role === "customer" ? (
            <View className="gap-1">
              <Text className="text-sm leading-5 text-ink">Pickup: {[pickup?.line, area(pickup)].filter(Boolean).join(", ")}</Text>
              {delivery ? <Text className="text-sm leading-5 text-ink">Delivery: {[delivery.line, area(delivery)].filter(Boolean).join(", ")}</Text> : null}
            </View>
          ) : null}
          <AppButton
            label={mine ? "Change meeting places" : "Confirm meeting places"}
            variant="secondary"
            size="md"
            onPress={() => {
              setFrom(pickup?.line ?? "");
              setTo(delivery?.line ?? "");
              setEditing(true);
            }}
          />
        </>
      )}
    </DutsCard>
  );
}
