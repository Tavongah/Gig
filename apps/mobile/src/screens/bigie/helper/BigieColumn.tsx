import type { ReactNode } from "react";
import { View } from "react-native";

export function BigieColumn({ children }: { children: ReactNode }) {
  return (
    <View className="w-full gap-5 self-center" style={{ maxWidth: 560 }}>
      {children}
    </View>
  );
}
