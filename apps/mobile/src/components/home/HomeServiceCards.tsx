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
};

function PhotoCard({ card, width, height }: { card: Card; width: number; height?: number }) {
  const compactWide = Boolean(card.wide && width < 520);
  const tight = !card.wide && width < 200;
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.eyebrow ? `${card.eyebrow}. ` : ""}${card.title}. ${card.subtitle}`}
      onPress={card.onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width,
        height,
        minHeight: height ?? (card.wide ? (compactWide ? 176 : 188) : tight ? 132 : 156),
        borderRadius: 22,
        overflow: "hidden",
        backgroundColor: card.background,
        borderWidth: 1,
        borderColor: "rgba(26,16,40,0.08)",
        flexDirection: "row",
        alignItems: "center",
        opacity: pressed ? 0.94 : 1,
        transform: hovered && Platform.OS === "web" && !pressed ? [{ translateY: -2 }] : undefined
      })}
    >
      <View style={{ flex: 1, paddingLeft: tight ? 8 : 16, paddingRight: tight ? 4 : 8, paddingVertical: tight ? 8 : height && height < 160 ? 10 : 14, minWidth: 0 }}>
        {card.eyebrow ? (
          <Text numberOfLines={1} style={{ color: HOME_PURPLE, fontSize: 12, fontWeight: "800", marginBottom: 4 }}>
            {card.eyebrow}
          </Text>
        ) : null}
        <Text
          numberOfLines={card.wide ? 4 : tight ? 3 : 3}
          style={{
            color: "#1A1028",
            fontSize: card.wide ? (compactWide ? 22 : 26) : tight ? 12 : 16,
            lineHeight: card.wide ? (compactWide ? 28 : 32) : tight ? 15 : 21,
            fontWeight: "800"
          }}
        >
          {card.title}
        </Text>
        <Text
          numberOfLines={tight ? 3 : 3}
          style={{
            marginTop: tight ? 4 : 6,
            color: HOME_PURPLE,
            fontSize: tight ? 10 : 14,
            lineHeight: tight ? 13 : 18,
            fontWeight: "700",
            ...(Platform.OS === "web" ? ({ whiteSpace: "normal" } as object) : {})
          }}
        >
          {card.subtitle}
        </Text>
      </View>
      <View
        style={{
          width: card.wide ? (compactWide ? "38%" : "40%") : tight ? 46 : "40%",
          alignSelf: "stretch",
          margin: tight ? 6 : 10,
          borderRadius: 16,
          overflow: "hidden",
          backgroundColor: "rgba(255,255,255,0.4)"
        }}
      >
        <Image source={card.photo} resizeMode="cover" accessibilityIgnoresInvertColors style={{ width: "100%", height: "100%" }} />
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
  const [rowWidth, setRowWidth] = useState(0);
  const singleColumn = mode !== "grid" && (width < 300 || fontScale >= 1.4);
  const columns = singleColumn ? 1 : 2;
  const gap = !singleColumn && width < 430 ? 8 : 12;
  const cardWidth = rowWidth
    ? columns === 1
      ? rowWidth
      : Math.floor((rowWidth - gap * (columns - 1)) / columns) - 1
    : 0;
  const cards: Card[] = [
    {
      key: "shop",
      title: "Shop on DUTS",
      subtitle: "Discover local stores →",
      background: "#F4E9FF",
      photo: HOME_PHOTOS.shopper,
      onPress: onShop
    },
    {
      key: "bigie",
      title: "Send with Bigie",
      subtitle: "Request a delivery →",
      background: "#FFF3E4",
      photo: HOME_PHOTOS.courier,
      onPress: onBigie
    },
    {
      key: "request",
      title: "Can't find it?",
      subtitle: "Request it →",
      background: "#E7F2FF",
      photo: HOME_PHOTOS.search,
      onPress: onRequest
    },
    {
      key: "imports",
      title: "Shop in South Africa",
      subtitle: "Explore imports →",
      background: "#E5F6EE",
      photo: HOME_PHOTOS.imports,
      onPress: onImports
    }
  ];
  const diaspora: Card = {
    key: "diaspora",
    eyebrow: "DUTS Diaspora",
    title: "Connecting Zimbabwe to the world.",
    subtitle: "Explore international Bigie →",
    background: "#F7E8FF",
    photo: HOME_PHOTOS.diaspora,
    onPress: onDiaspora,
    wide: true
  };

  if (mode === "feature") {
    return (
      <View onLayout={(event) => setRowWidth(Math.round(event.nativeEvent.layout.width))} style={{ marginTop: featureHeight ? 0 : 12 }}>
        {rowWidth > 0 ? <PhotoCard card={diaspora} width={rowWidth} height={featureHeight} /> : null}
      </View>
    );
  }

  return (
    <View
      onLayout={(event) => setRowWidth(Math.round(event.nativeEvent.layout.width))}
      style={{ marginTop: mode === "grid" ? 0 : 8, gap }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
        {cardWidth > 0
          ? cards.map((card) => <PhotoCard key={card.key} card={card} width={cardWidth} height={cardHeight} />)
          : null}
      </View>
      {mode === "stack" && rowWidth > 0 ? <PhotoCard card={diaspora} width={rowWidth} /> : null}
    </View>
  );
}
