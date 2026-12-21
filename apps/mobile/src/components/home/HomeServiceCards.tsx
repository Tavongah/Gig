import { useState } from "react";
import { Image, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { useStorefrontLayout } from "../../lib/storefront-ui";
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

function PhotoCard({ card, width, height }: { card: Card; width: number; height?: number }) {
  const onDark = Boolean(card.onDark);
  const ink = onDark ? "#FFFFFF" : "#1A1028";
  const action = onDark ? "#FFFFFF" : HOME_PURPLE;
  const sideBySide = Boolean(card.wide && (height || width >= 560));
  const [hovered, setHovered] = useState(false);
  const photoHeight = Math.round(width * (card.wide ? 0.56 : 0.7));
  const titleSize = card.wide ? (width < 520 ? 22 : 26) : width < 180 ? 14 : 16;
  const titleLine = card.wide ? (width < 520 ? 28 : 32) : width < 180 ? 18 : 21;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.eyebrow ? `${card.eyebrow}. ` : ""}${card.title}. ${card.subtitle}`}
      onPress={card.onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width,
        height: sideBySide ? height : undefined,
        minHeight: sideBySide ? height ?? 210 : photoHeight + titleLine * 2 + (card.wide ? 20 : 16) + 22,
        borderRadius: 20,
        overflow: "hidden",
        backgroundColor: card.background,
        opacity: pressed ? 0.94 : 1,
        transform: hovered && Platform.OS === "web" && !pressed ? [{ translateY: -2 }] : undefined
      })}
    >
      <View
        style={{
          width: "100%",
          flex: sideBySide ? 1 : undefined,
          backgroundColor: card.background,
          flexDirection: sideBySide ? "row" : "column",
          alignItems: sideBySide ? "stretch" : undefined
        }}
      >
      {sideBySide ? null : (
        <View style={{ height: photoHeight, width: "100%", backgroundColor: "rgba(0,0,0,0.06)" }}>
          <Image source={card.photo} resizeMode="cover" accessibilityIgnoresInvertColors style={{ width: "100%", height: "100%" }} />
        </View>
      )}
      <View
        style={{
          flex: sideBySide ? 1 : undefined,
          justifyContent: sideBySide ? "center" : undefined,
          paddingHorizontal: card.wide ? 20 : width < 180 ? 10 : 12,
          paddingTop: sideBySide ? 16 : 10,
          paddingBottom: sideBySide ? 16 : 12,
          minWidth: 0,
          backgroundColor: card.background
        }}
      >
        {card.eyebrow ? (
          <Text numberOfLines={1} style={{ color: onDark ? "#E8D5FF" : HOME_PURPLE, fontSize: 12, fontWeight: "700", marginBottom: 4 }}>
            {card.eyebrow}
          </Text>
        ) : null}
        <Text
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
          numberOfLines={2}
          style={{
            marginTop: 4,
            color: action,
            fontSize: card.wide ? 15 : width < 180 ? 12 : 13,
            lineHeight: card.wide ? 20 : width < 180 ? 16 : 18,
            fontWeight: "600",
            ...(Platform.OS === "web" ? ({ whiteSpace: "normal" } as object) : {})
          }}
        >
          {card.subtitle}
        </Text>
      </View>
      {sideBySide ? (
        <View style={{ width: "46%", alignSelf: "stretch" }}>
          <Image source={card.photo} resizeMode="cover" accessibilityIgnoresInvertColors style={{ width: "100%", height: "100%" }} />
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
  const layout = useStorefrontLayout();
  const [rowWidth, setRowWidth] = useState(0);
  const measuredWidth = rowWidth || (mode === "stack" ? layout.contentWidth : 0);
  const singleColumn = mode !== "grid" && (width < 300 || fontScale >= 1.4);
  const columns = singleColumn ? 1 : 2;
  const gap = !singleColumn && width < 430 ? 8 : 12;
  const cardWidth = measuredWidth
    ? columns === 1
      ? measuredWidth
      : Math.floor((measuredWidth - gap * (columns - 1)) / columns)
    : 0;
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

  if (mode === "feature") {
    return (
      <View onLayout={(event) => setRowWidth(Math.round(event.nativeEvent.layout.width))} style={{ marginTop: featureHeight ? 0 : 12 }}>
        {measuredWidth > 0 ? <PhotoCard card={diaspora} width={measuredWidth} height={featureHeight} /> : null}
      </View>
    );
  }

  return (
    <View
      onLayout={(event) => setRowWidth(Math.round(event.nativeEvent.layout.width))}
      style={{ marginTop: mode === "grid" ? 0 : 8, gap, width: "100%" }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap, width: "100%" }}>
        {cardWidth > 0
          ? cards.map((card) => <PhotoCard key={card.key} card={card} width={cardWidth} height={cardHeight} />)
          : null}
      </View>
      {mode === "stack" && measuredWidth > 0 ? <PhotoCard card={diaspora} width={measuredWidth} /> : null}
    </View>
  );
}
