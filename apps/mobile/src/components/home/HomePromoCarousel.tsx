import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useStorefrontLayout } from "../../lib/storefront-ui";
import { HOME_PURPLE, type HomeSlide, type HomeSlideAction } from "./home-slides";

const ROTATE_MS = 5000;
const HOLD_MS = 8000;

export function homeBannerHeight(width: number) {
  if (width >= 1280) return 268;
  if (width >= 1024) return 236;
  if (width >= 768) return 208;
  return Math.round(Math.max(164, Math.min(188, width * 0.5)));
}

export function HomePromoCarousel({
  slides,
  onAction,
  flush = false
}: {
  slides: HomeSlide[];
  onAction: (action: HomeSlideAction) => void;
  flush?: boolean;
}) {
  const scroller = useRef<ScrollView>(null);
  const holdUntil = useRef(0);
  const indexRef = useRef(0);
  const animateRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [slideWidth, setSlideWidth] = useState(0);
  const { width: windowWidth } = useWindowDimensions();
  const layout = useStorefrontLayout();
  const bannerWidth = slideWidth || (flush ? 0 : layout.contentWidth);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (alive) setReduceMotion(value);
    });
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    const app = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => {
      alive = false;
      motion.remove();
      app.remove();
    };
  }, []);

  useEffect(() => {
    indexRef.current = 0;
    setIndex(0);
  }, [slides]);

  useEffect(() => {
    if (!bannerWidth) return;
    indexRef.current = index;
    scroller.current?.scrollTo({
      x: index * bannerWidth,
      animated: animateRef.current && !reduceMotion
    });
    animateRef.current = false;
  }, [index, bannerWidth, reduceMotion]);

  useEffect(() => {
    if (reduceMotion || paused || !appActive || slides.length < 2) return;
    const timer = setInterval(() => {
      if (Date.now() < holdUntil.current) return;
      animateRef.current = true;
      setIndex((current) => (current + 1) % slides.length);
    }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [reduceMotion, paused, appActive, slides.length]);

  function hold() {
    holdUntil.current = Date.now() + HOLD_MS;
  }

  function go(next: number) {
    if (!slides.length) return;
    const wrapped = (next + slides.length) % slides.length;
    hold();
    animateRef.current = true;
    setIndex(wrapped);
  }

  function settle(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (!bannerWidth) return;
    const next = Math.round(event.nativeEvent.contentOffset.x / bannerWidth);
    const clamped = Math.max(0, Math.min(slides.length - 1, next));
    if (clamped === indexRef.current) return;
    hold();
    indexRef.current = clamped;
    setIndex(clamped);
  }

  const height = homeBannerHeight(windowWidth);
  const showArrows = windowWidth >= 1024;
  const cramped = bannerWidth > 0 && bannerWidth < 700;
  const slide = slides[index] ?? slides[0];

  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel="Promotions"
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "increment") go(index + 1);
        if (event.nativeEvent.actionName === "decrement") go(index - 1);
      }}
      onLayout={(event) => {
        const width = Math.round(event.nativeEvent.layout.width);
        if (width !== slideWidth) setSlideWidth(width);
      }}
      style={{ marginTop: flush ? 0 : 16, width: "100%" }}
    >
      <View style={{ height, borderRadius: 24, overflow: "hidden", width: "100%" }}>
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          decelerationRate="fast"
          snapToInterval={bannerWidth || undefined}
          snapToAlignment="start"
          disableIntervalMomentum
          onMomentumScrollEnd={settle}
          onScrollEndDrag={settle}
          style={{ height }}
        >
          {bannerWidth > 0
            ? slides.map((item, itemIndex) => {
            const near = Math.abs(itemIndex - index) <= 1;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.button}
                onPress={() => onAction(item.action)}
                style={{
                  width: bannerWidth,
                  height,
                  backgroundColor: item.background,
                  flexDirection: "row",
                  alignItems: "center",
                  overflow: "hidden"
                }}
              >
                <View pointerEvents="none" style={{ flex: 1, paddingLeft: showArrows ? 64 : windowWidth >= 768 ? 28 : 16, paddingRight: showArrows ? 16 : 8, minWidth: 0 }}>
                  <Text
                    pointerEvents="none"
                    numberOfLines={3}
                    style={{
                      color: item.onDark ? "#FFFFFF" : "#1A1028",
                      fontSize: cramped ? 22 : windowWidth >= 1024 ? 32 : windowWidth >= 768 ? 26 : 20,
                      lineHeight: cramped ? 28 : windowWidth >= 1024 ? 38 : windowWidth >= 768 ? 32 : 25,
                      fontWeight: "700"
                    }}
                  >
                    {item.headline}
                  </Text>
                  <Text
                    pointerEvents="none"
                    numberOfLines={3}
                    style={{
                      marginTop: 6,
                      color: item.onDark ? "rgba(255,255,255,0.92)" : "#3D3550",
                      fontSize: windowWidth >= 768 ? 16 : 13,
                      lineHeight: windowWidth >= 768 ? 22 : 18,
                      fontWeight: "500"
                    }}
                  >
                    {item.description}
                  </Text>
                  <View
                    pointerEvents="none"
                    style={{
                      alignSelf: "flex-start",
                      marginTop: 12,
                      minHeight: 44,
                      paddingHorizontal: 16,
                      borderRadius: 999,
                      backgroundColor: item.onDark ? "#FFFFFF" : HOME_PURPLE,
                      alignItems: "center",
                      justifyContent: "center"
                    }}
                  >
                    <Text pointerEvents="none" style={{ color: item.onDark ? HOME_PURPLE : "#FFFFFF", fontWeight: "700", fontSize: 14 }}>{item.button}</Text>
                  </View>
                </View>
                <View
                  pointerEvents="none"
                  style={{
                    width: cramped ? "34%" : windowWidth >= 768 ? "42%" : "38%",
                    height: height - (windowWidth >= 768 ? 28 : 16),
                    marginRight: windowWidth >= 768 ? 14 : 8,
                    borderRadius: 18,
                    overflow: "hidden"
                  }}
                >
                  {near ? (
                    <Image
                      source={item.photo}
                      resizeMode="cover"
                      accessibilityIgnoresInvertColors
                      style={{ width: "100%", height: "100%" }}
                      {...(Platform.OS === "web"
                        ? ({ loading: itemIndex === 0 ? "eager" : "lazy" } as object)
                        : {})}
                    />
                  ) : null}
                </View>
              </Pressable>
            );
          })
            : null}
        </ScrollView>
        {showArrows && slides.length > 1 ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous promotion"
              onPress={() => go(index - 1)}
              style={{
                position: "absolute",
                left: 10,
                top: height / 2 - 22,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "rgba(255,255,255,0.92)",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <Ionicons name="chevron-back" size={20} color={HOME_PURPLE} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next promotion"
              onPress={() => go(index + 1)}
              style={{
                position: "absolute",
                right: 10,
                top: height / 2 - 22,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "rgba(255,255,255,0.92)",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <Ionicons name="chevron-forward" size={20} color={HOME_PURPLE} />
            </Pressable>
          </>
        ) : null}
      </View>
      <View style={{ minHeight: 44, marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
        {slides.map((item, itemIndex) => {
          const selected = item.id === slide?.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Show ${item.headline}`}
              accessibilityState={{ selected }}
              onPress={() => go(itemIndex)}
              hitSlop={6}
              style={{ minWidth: 28, minHeight: 44, alignItems: "center", justifyContent: "center" }}
            >
              <View
                style={{
                  width: selected ? 18 : 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: selected ? HOME_PURPLE : "#D9D0E6"
                }}
              />
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            reduceMotion ? "Promotions stay still" : paused ? "Resume promotions" : "Pause promotions"
          }
          accessibilityState={{ disabled: reduceMotion }}
          disabled={reduceMotion}
          onPress={() => setPaused((value) => !value)}
          style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", marginLeft: 4 }}
        >
          <Ionicons
            name={reduceMotion || paused ? "play" : "pause"}
            size={16}
            color={reduceMotion ? "#858B99" : HOME_PURPLE}
          />
        </Pressable>
      </View>
    </View>
  );
}
