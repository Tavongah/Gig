import { Text } from "react-native";
import { DutsCard } from "../DutsCard";
import { DUTS } from "../../lib/theme";

export function ComingSoonCard({ title, detail }: { title: string; detail: string }) {
  return (
    <DutsCard className="gap-2 p-4">
      <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
        Coming soon
      </Text>
      <Text className="text-lg font-black text-ink">{title}</Text>
      <Text className="text-sm leading-6 text-muted">{detail}</Text>
    </DutsCard>
  );
}
