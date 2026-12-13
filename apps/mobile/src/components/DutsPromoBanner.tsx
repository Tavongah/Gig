import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { DUTS, DUTS_RADIUS } from "../lib/theme";

export function DutsPromoBanner({
  title,
  subtitle,
  cta,
  onPress,
  tone = "purple"
}: {
  title: string;
  subtitle?: string;
  cta?: string;
  onPress: () => void;
  tone?: "purple" | "mint";
}) {
  const bg = tone === "mint" ? DUTS.saBg : DUTS.purple;
  const titleColor = tone === "mint" ? DUTS.ink : "#FFFFFF";
  const subColor = tone === "mint" ? DUTS.muted : "rgba(255,255,255,0.9)";
  const ctaBg = tone === "mint" ? DUTS.purple : "#FFFFFF";
  const ctaColor = tone === "mint" ? "#FFFFFF" : DUTS.purple;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      className="mt-4"
      style={({ pressed }) => ({ opacity: pressed ? 0.94 : 1 })}
    >
      <View
        className="px-4 py-3.5"
        style={{ backgroundColor: bg, borderRadius: DUTS_RADIUS.lg, overflow: "hidden" }}
      >
        <Text className="text-base font-extrabold" style={{ color: titleColor }}>
          {title}
        </Text>
        {subtitle ? (
          <Text className="mt-0.5 text-xs font-semibold" style={{ color: subColor }}>
            {subtitle}
          </Text>
        ) : null}
        {cta ? (
          <View
            className="mt-2.5 self-start px-3 py-1.5"
            style={{ backgroundColor: ctaBg, borderRadius: DUTS_RADIUS.pill }}
          >
            <Text className="text-xs font-extrabold" style={{ color: ctaColor }}>
              {cta}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export function TonePanel({
  children,
  tone
}: {
  children: ReactNode;
  tone: "mint" | "cream" | "blue" | "lilac";
}) {
  const bg =
    tone === "mint" ? DUTS.saBg : tone === "cream" ? DUTS.bigieBg : tone === "blue" ? DUTS.sellerBg : DUTS.shopBg;
  return (
    <View className="overflow-hidden" style={{ backgroundColor: bg, borderRadius: DUTS_RADIUS.lg }}>
      {children}
    </View>
  );
}
