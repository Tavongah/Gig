import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { DUTS, DUTS_RADIUS } from "../lib/theme";
import { BrandLogo } from "./BrandLogo";

interface HeroBannerProps {
  eyebrow?: string;
  showLogo?: boolean;
  title: string;
  subtitle?: string;
  children?: ReactNode;
}

export function HeroBanner({ eyebrow, showLogo, title, subtitle, children }: HeroBannerProps) {
  return (
    <View
      style={{
        borderRadius: DUTS_RADIUS.lg,
        backgroundColor: DUTS.card,
        borderWidth: 1,
        borderColor: DUTS.border
      }}
    >
      <View className="gap-3 p-6">
        {showLogo ? <BrandLogo size={56} /> : null}
        {eyebrow && !showLogo ? (
          <Text className="text-xs font-bold uppercase tracking-[3px]" style={{ color: DUTS.purple }}>
            {eyebrow}
          </Text>
        ) : null}
        <Text className="text-3xl font-black leading-tight" style={{ color: DUTS.ink }}>
          {title}
        </Text>
        {subtitle ? (
          <Text className="text-base leading-6" style={{ color: DUTS.muted }}>
            {subtitle}
          </Text>
        ) : null}
        {children}
      </View>
    </View>
  );
}
