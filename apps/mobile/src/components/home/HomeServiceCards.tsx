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

function PhotoCard({ card, width }: { card: Card; width: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.eyebrow ? `${card.eyebrow}. ` : ""}${card.title}. ${card.subtitle}`}
      onPress={card.onPress}
      style={({ pressed }) => ({
        width,
        minHeight: card.wide ? 176 : 148,
        borderRadius: 22,
        overflow: "hidden",
        backgroundColor: card.background,
        flexDirection: "row",
        alignItems: "center",
        opacity: pressed ? 0.94 : 1
      })}
    >
      <View style={{ flex: 1, paddingLeft: 16, paddingRight: 8, paddingVertical: 14, minWidth: 0 }}>
        {card.eyebrow ? (
          <Text numberOfLines={1} style={{ color: HOME_PURPLE, fontSize: 12, fontWeight: "800", marginBottom: 4 }}>
            {card.eyebrow}
          </Text>
        ) : null}
        <Text numberOfLines={3} style={{ color: "#1A1028", fontSize: card.wide ? 22 : 16, lineHeight: card.wide ? 28 : 21, fontWeight: "800" }}>
          {card.title}
        </Text>
        <Text
          numberOfLines={2}
          style={{
            marginTop: 6,
            color: HOME_PURPLE,
            fontSize: 14,
            lineHeight: 18,
            fontWeight: "700",
            ...(Platform.OS === "web" ? ({ whiteSpace: "normal" } as object) : {})
          }}
        >
          {card.subtitle}
        </Text>
      </View>
      <View
        style={{
          width: card.wide ? "42%" : "46%",
          alignSelf: "stretch",
          margin: 10,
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
  onDiaspora
}: {
  onShop: () => void;
  onBigie: () => void;
  onRequest: () => void;
  onImports: () => void;
  onDiaspora: () => void;
}) {
  const { width } = useWindowDimensions();
  const [rowWidth, setRowWidth] = useState(0);
  const columns = width >= 1100 ? 4 : width >= 560 ? 2 : 1;
  const gap = 12;
  const cardWidth = rowWidth
    ? columns === 1
      ? rowWidth
      : Math.floor((rowWidth - gap * (columns - 1)) / columns)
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

  return (
    <View style={{ marginTop: 8, gap }}>
      <View
        onLayout={(event) => setRowWidth(Math.round(event.nativeEvent.layout.width))}
        style={{ flexDirection: "row", flexWrap: "wrap", gap }}
      >
        {cardWidth > 0
          ? cards.map((card) => <PhotoCard key={card.key} card={card} width={cardWidth} />)
          : null}
      </View>
      {rowWidth > 0 ? <PhotoCard card={diaspora} width={rowWidth} /> : null}
    </View>
  );
}
