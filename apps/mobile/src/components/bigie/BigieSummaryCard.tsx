import { Text, View } from "react-native";
import { BIGIE_NO_BUILTIN_CHAT_COPY, BIGIE_SUMMARY_INTRO, bigieSummaryRows, type BigieCollected } from "@gigflow/shared";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";
import { BigieOptionChips } from "./BigieOptionChips";

export function BigieSummaryCard({
  fields,
  edits,
  confirming,
  confirmed,
  onConfirm,
  onEdit,
  onRequests
}: {
  fields: BigieCollected;
  edits: Array<{ key: string; label: string }>;
  confirming?: boolean;
  confirmed?: boolean;
  onConfirm: () => void;
  onEdit: (key: string) => void;
  onRequests: () => void;
}) {
  const rows = bigieSummaryRows(fields);
  return (
    <DutsCard className="gap-3 p-4">
      <Text className="text-base font-black text-ink">Request summary</Text>
      <Text className="text-sm leading-5 text-muted">{BIGIE_SUMMARY_INTRO}</Text>
      <Text className="text-sm leading-5 text-muted">{BIGIE_NO_BUILTIN_CHAT_COPY}</Text>
      {rows.map((row) => (
        <View key={row.key} className="gap-1">
          <Text className="text-xs font-bold uppercase tracking-wider text-label">{row.label}</Text>
          <Text className="text-base leading-6 text-ink">{row.value}</Text>
        </View>
      ))}
      {confirmed ? (
        <AppButton label="My deliveries" variant="secondary" onPress={onRequests} />
      ) : (
        <AppButton label="Confirm Request" loading={confirming} disabled={confirming} onPress={onConfirm} />
      )}
      {confirmed ? null : <BigieOptionChips options={edits} onSelect={onEdit} disabled={confirming} />}
    </DutsCard>
  );
}
