import type { ViewProps } from "react-native";
import { View } from "react-native";
import { DUTS, DUTS_RADIUS, cardShadow } from "../lib/theme";

interface DutsCardProps extends ViewProps {
  elevated?: boolean;
}

export function DutsCard({ children, style, elevated = true, className, ...props }: DutsCardProps) {
  return (
    <View
      className={`bg-card ${className ?? ""}`}
      style={[
        {
          borderRadius: DUTS_RADIUS.lg,
          backgroundColor: DUTS.card,
          borderWidth: 1,
          borderColor: DUTS.border
        },
        elevated ? cardShadow : undefined,
        style
      ]}
      {...props}
    >
      {children}
    </View>
  );
}
