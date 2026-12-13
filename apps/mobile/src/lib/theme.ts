import type { ViewStyle } from "react-native";

/**
 * Official DUTS customer-facing tokens.
 * Minimalist purple-and-white marketplace. Logo rainbow stays on the mark only.
 */
export const DUTS = {
  purple: "#7939E9",
  brand: "#7939E9",
  background: "#FFFFFF",
  surface: "#F2F2F5",
  card: "#FFFFFF",
  heroTint: "#F2F2F5",
  ink: "#111827",
  muted: "#858B99",
  label: "#111827",
  border: "#E5E7EB",
  disabledBg: "#E5E7EB",
  disabledText: "#858B99",
  placeholder: "#858B99",
  error: "#DC2626",
  success: "#008B72",
  verifiedBg: "#E4F6EF",
  verifiedText: "#008B72",
  inputBg: "#F2F2F5",
  navInactive: "#858B99",

  shopBg: "#F0E8FF",
  shopIcon: "#7939E9",
  saBg: "#E4F6EF",
  saIcon: "#008B72",
  bigieBg: "#FFF1DF",
  bigieIcon: "#E67B19",
  sellerBg: "#E8F1FF",
  sellerIcon: "#2873D7",

  orange: "#E67B19",
  pink: "#FF3D81",
  blue: "#2873D7",
  teal: "#008B72"
} as const;

export const DUTS_RADIUS = {
  sm: 10,
  md: 14,
  lg: 18,
  pill: 999
} as const;

export const DUTS_GRADIENT = [
  DUTS.orange,
  DUTS.pink,
  DUTS.purple,
  DUTS.blue,
  DUTS.teal
] as const;

export const DUTS_GRADIENT_LOCATIONS = [0, 0.25, 0.5, 0.75, 1] as const;

export const SHORTCUT_TONES = {
  shop: { bg: DUTS.shopBg, icon: DUTS.shopIcon },
  sa: { bg: DUTS.saBg, icon: DUTS.saIcon },
  bigie: { bg: DUTS.bigieBg, icon: DUTS.bigieIcon },
  sell: { bg: DUTS.sellerBg, icon: DUTS.sellerIcon }
} as const;

const SERVICE_ACCENT: Record<string, string> = {
  "moving assistance": DUTS.purple,
  cleaning: DUTS.teal,
  "house cleaning": DUTS.teal,
  "room cleaning": DUTS.blue,
  "lawn cutting": DUTS.teal,
  "short-term labor": DUTS.orange,
  "car detailing": DUTS.blue,
  "furniture assembly": DUTS.purple,
  "junk removal": DUTS.orange,
  "event help": DUTS.pink
};

export function serviceAccentColor(name: string): string {
  return SERVICE_ACCENT[name.toLowerCase()] ?? DUTS.brand;
}

/** Thin border card. Shadows stay barely visible. */
export const cardShadow: ViewStyle = {
  borderRadius: DUTS_RADIUS.lg,
  borderWidth: 1,
  borderColor: DUTS.border,
  shadowColor: "#111827",
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.03,
  shadowRadius: 6,
  elevation: 1
};

export const softShadow: ViewStyle = {
  borderRadius: DUTS_RADIUS.md,
  shadowColor: "#111827",
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.02,
  shadowRadius: 4,
  elevation: 0
};

export const primaryButtonStyle: ViewStyle = {
  backgroundColor: DUTS.purple,
  borderRadius: DUTS_RADIUS.md,
  minHeight: 44,
  justifyContent: "center",
  alignItems: "center"
};
