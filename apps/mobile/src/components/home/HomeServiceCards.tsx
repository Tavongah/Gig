import { useState } from "react";
import { Image, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { HOME_PHOTOS } from "./home-photos";
import { HOME_PURPLE } from "./home-slides";

type Card = {
  key: string;
  eyebrow?: string;
  title: string;
  subtitle: string;
  background: string;
  photo: (typeof HOME_PHOTOS)[keyof typeof HOME_PHOTOS];
  onPress: () => void;
  wide?: boolean;
  onDark?: boolean;
};

function PhotoCard({ card, height }: { card: Card; height?: number }) {
  const onDark = Boolean(card.onDark);
  const ink = onDark ? "#FFFFFF" : "#1A1028";
  const action = onDark ? "#FFFFFF" : HOME_PURPLE;
  const [width, setWidth] = useState(0);
  const sideBySide = Boolean(card.wide && (height || width >= 560));
  const [hovered, setHovered] = useState(false);
  const photoHeight = Math.round(Math.max(width, 140) * (card.wide ? 0.56 : 0.7));
  const titleSize = card.wide ? (width > 0 && width < 520 ? 22 : 26) : width > 0 && width < 180 ? 14 : 16;
  const titleLine = card.wide ? (width > 0 && width < 520 ? 28 : 32) : width > 0 && width < 180 ? 18 : 21;
  const subtitleLine = card.wide ? 20 : width > 0 && width < 180 ? 16 : 18;
  const minHeight = sideBySide
    ? height ?? 210
    : photoHeight + titleLine * 2 + subtitleLine * 2 + (card.wide ? 20 : 16) + 26;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.eyebrow ? `${card.eyebrow}. ` : ""}${card.title}. ${card.subtitle}`}
      onPress={card.onPress}
      onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.width);
        if (next > 0 && next !== width) setWidth(next);
      }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width: "100%",
        alignSelf: "stretch",
        height: sideBySide ? height : undefined,
        minHeight,
        borderRadius: 20,
        overflow: "hidden",
        backgroundColor: card.background,
        opacity: pressed ? 0.94 : 1,
        transform: hovered && Platform.OS === "web" && !pressed ? [{ translateY: -2 }] : undefined
      })}
    >
      <View
        pointerEvents="none"
        style={{
          width: "100%",
          flex: sideBySide ? 1 : undefined,
          backgroundColor: card.background,
          flexDirection: sideBySide ? "row" : "column",
          alignItems: sideBySide ? "stretch" : undefined
        }}
      >
      {sideBySide ? null : (
        <View pointerEvents="none" style={{ height: photoHeight, width: "100%", backgroundColor: "rgba(0,0,0,0.06)" }}>
          <Image
            source={card.photo}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={{ width: "100%", height: "100%" }}
          />
        </View>
      )}
      <View
        pointerEvents="none"
        style={{
          flex: sideBySide ? 1 : undefined,
          justifyContent: sideBySide ? "center" : undefined,
          paddingHorizontal: card.wide ? 20 : width > 0 && width < 180 ? 10 : 12,
          paddingTop: sideBySide ? 16 : 10,
          paddingBottom: sideBySide ? 16 : 12,
          minWidth: 0,
          backgroundColor: card.background
        }}
      >
        {card.eyebrow ? (
          <Text pointerEvents="none" numberOfLines={1} style={{ color: onDark ? "#E8D5FF" : HOME_PURPLE, fontSize: 12, fontWeight: "700", marginBottom: 4 }}>
            {card.eyebrow}
          </Text>
        ) : null}
        <Text
          pointerEvents="none"
          numberOfLines={card.wide ? 3 : 2}
          style={{
            color: ink,
            fontSize: titleSize,
            lineHeight: titleLine,
            fontWeight: "700",
            minHeight: card.wide ? undefined : titleLine * 2
          }}
        >
          {card.title}
        </Text>
        <Text
          pointerEvents="none"
          numberOfLines={2}
          style={{
            marginTop: 4,
            color: action,
            fontSize: card.wide ? 15 : width > 0 && width < 180 ? 12 : 13,
            lineHeight: subtitleLine,
            fontWeight: "600",
            minHeight: subtitleLine * 2,
            ...(Platform.OS === "web" ? ({ whiteSpace: "normal" } as object) : {})
          }}
        >
          {card.subtitle}
        </Text>
      </View>
      {sideBySide ? (
        <View pointerEvents="none" style={{ width: "46%", alignSelf: "stretch" }}>
          <Image
            source={card.photo}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={{ width: "100%", height: "100%" }}
          />
        </View>
      ) : null}
      </View>
    </Pressable>
  );
}

export function HomeServiceCards({
  onShop,
  onBigie,
  onRequest,
  onImports,
  onDiaspora,
  mode = "stack",
  cardHeight,
  featureHeight
}: {
  onShop: () => void;
  onBigie: () => void;
  onRequest: () => void;
  onImports: () => void;
  onDiaspora: () => void;
  mode?: "stack" | "grid" | "feature";
  cardHeight?: number;
  featureHeight?: number;
}) {
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = mode !== "grid" && (width < 300 || fontScale >= 1.4);
  const columns = singleColumn ? 1 : 2;
  const gap = !singleColumn && width < 430 ? 8 : 12;
  const cards: Card[] = [
    {
      key: "shop",
      title: "Shop on DUTS",
      subtitle: "Discover local stores →",
      background: "#E8D5FF",
      photo: HOME_PHOTOS.shopper,
      onPress: onShop
    },
    {
      key: "bigie",
      title: "Send with Bigie",
      subtitle: "Request a delivery →",
      background: "#FFD080",
      photo: HOME_PHOTOS.courier,
      onPress: onBigie
    },
    {
      key: "request",
      title: "Can't find it?",
      subtitle: "Request it →",
      background: "#C4E5FF",
      photo: HOME_PHOTOS.search,
      onPress: onRequest
    },
    {
      key: "imports",
      title: "Shop in South Africa",
      subtitle: "Explore imports →",
      background: "#C4EBCB",
      photo: HOME_PHOTOS.imports,
      onPress: onImports
    }
  ];
  const diaspora: Card = {
    key: "diaspora",
    eyebrow: "DUTS Diaspora",
    title: "Connecting Zimbabwe to the world.",
    subtitle: "Explore international Bigie →",
    background: "#42117C",
    photo: HOME_PHOTOS.diaspora,
    onPress: onDiaspora,
    wide: true,
    onDark: true
  };
  const rows = columns === 1 ? cards.map((card) => [card]) : [cards.slice(0, 2), cards.slice(2, 4)];

  if (mode === "feature") {
    return (
      <View style={{ marginTop: featureHeight ? 0 : 12, width: "100%" }}>
        <PhotoCard card={diaspora} height={featureHeight} />
      </View>
    );
  }

  return (
    <View style={{ marginTop: mode === "grid" ? 0 : 8, gap, width: "100%" }}>
      {rows.map((row) => (
        <View
          key={row.map((card) => card.key).join("-")}
          style={{ flexDirection: "row", gap, width: "100%", alignItems: "stretch" }}
        >
          {row.map((card) => (
            <View key={card.key} style={{ flex: 1, minWidth: 0 }}>
              <PhotoCard card={card} height={cardHeight} />
            </View>
          ))}
        </View>
      ))}
      {mode === "stack" ? (
        <View style={{ width: "100%" }}>
          <PhotoCard card={diaspora} />
        </View>
      ) : null}
    </View>
  );
}
