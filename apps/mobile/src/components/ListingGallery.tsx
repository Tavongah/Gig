import { useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { DUTS } from "../lib/theme";

export type GalleryImage = { url: string; isPrimary?: boolean };

export function ListingGallery({ images, name }: { images: GalleryImage[]; name: string }) {
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollView>(null);
  const fromScroll = useRef(false);
  const [frameWidth, setFrameWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState(false);
  const frame = frameWidth > 0 ? frameWidth : Math.min(width - 32, 420);
  const safeIndex = images.length ? Math.min(index, images.length - 1) : 0;
  const current = images[safeIndex];

  useEffect(() => {
    if (fromScroll.current) {
      fromScroll.current = false;
      return;
    }
    scroller.current?.scrollTo({ x: safeIndex * frame, animated: true });
  }, [safeIndex, frame]);

  if (!current) {
    return (
      <View
        className="items-center justify-center rounded-2xl border border-border bg-card"
        style={{ aspectRatio: 1, width: "100%", backgroundColor: "#FFFFFF" }}
      >
        <Ionicons name="image-outline" size={28} color={DUTS.placeholder} />
        <Text className="mt-1 text-sm text-muted">No photo</Text>
      </View>
    );
  }

  return (
    <View className="gap-2">
      <View
        className="overflow-hidden rounded-2xl border border-border bg-card"
        style={{ backgroundColor: "#FFFFFF" }}
        onLayout={(event) => {
          const next = Math.round(event.nativeEvent.layout.width);
          if (next > 0) setFrameWidth(next);
        }}
      >
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={(event) => {
            const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(frame, 1));
            const clamped = Math.max(0, Math.min(images.length - 1, next));
            if (clamped === index) return;
            fromScroll.current = true;
            setIndex(clamped);
          }}
        >
          {images.map((image) => (
            <Pressable
              key={image.url}
              onPress={() => setZoom(true)}
              accessibilityRole="button"
              accessibilityLabel={`Zoom ${name}`}
              style={{ width: frame, aspectRatio: 1 }}
            >
              {failed[image.url] ? (
                <View className="flex-1 items-center justify-center">
                  <Ionicons name="image-outline" size={28} color={DUTS.placeholder} />
                </View>
              ) : (
                <Image
                  source={{ uri: image.url }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="contain"
                  accessibilityLabel={name}
                  onError={() => setFailed((current) => ({ ...current, [image.url]: true }))}
                />
              )}
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {images.length > 1 ? (
        <View className="flex-row items-center justify-center gap-1">
          {images.map((image, dot) => (
            <View
              key={`${image.url}-dot`}
              style={{
                width: dot === safeIndex ? 14 : 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: dot === safeIndex ? DUTS.purple : DUTS.border
              }}
            />
          ))}
        </View>
      ) : null}
      {images.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {images.map((image, thumb) => (
            <Pressable
              key={`${image.url}-thumb`}
              onPress={() => setIndex(thumb)}
              accessibilityRole="button"
              accessibilityLabel={`Photo ${thumb + 1}${image.isPrimary ? ", primary" : ""}`}
              style={{
                width: 52,
                height: 52,
                borderRadius: 8,
                borderWidth: thumb === safeIndex ? 2 : 1,
                borderColor: thumb === safeIndex ? DUTS.purple : DUTS.border,
                overflow: "hidden",
                backgroundColor: "#FFFFFF"
              }}
            >
              <Image source={{ uri: image.url }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <Modal visible={zoom} transparent animationType="fade" onRequestClose={() => setZoom(false)}>
        <Pressable
          onPress={() => setZoom(false)}
          accessibilityRole="button"
          accessibilityLabel="Close photo"
          style={{ flex: 1, backgroundColor: "rgba(17,24,39,0.92)", alignItems: "center", justifyContent: "center", padding: 16 }}
        >
          <Image
            source={{ uri: current.url }}
            style={{ width: "100%", height: "80%" }}
            resizeMode="contain"
            accessibilityLabel={name}
          />
          <Text className="mt-3 text-sm font-bold text-white">Tap to close</Text>
        </Pressable>
      </Modal>
    </View>
  );
}
