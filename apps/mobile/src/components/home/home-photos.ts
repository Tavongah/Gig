import type { ImageSourcePropType } from "react-native";

/** Original marketing photographs stored with the app. No remote image URLs. */
export const HOME_PHOTOS = {
  shopper: require("../../../assets/home/shopper.jpg"),
  courier: require("../../../assets/home/courier.jpg"),
  search: require("../../../assets/home/search.jpg"),
  imports: require("../../../assets/home/imports.jpg"),
  diaspora: require("../../../assets/home/diaspora.jpg"),
  journey: require("../../../assets/home/journey.jpg"),
  groceries: require("../../../assets/home/groceries.jpg"),
  electronics: require("../../../assets/home/electronics.jpg"),
  fashion: require("../../../assets/home/fashion.jpg"),
  home: require("../../../assets/home/home.jpg"),
  beauty: require("../../../assets/home/beauty.jpg"),
  drinks: require("../../../assets/home/drinks.jpg"),
  snacks: require("../../../assets/home/snacks.jpg")
} as const;

export type HomePhotoKey = keyof typeof HOME_PHOTOS;

export function categoryPhoto(name: string): ImageSourcePropType {
  const hay = name.toLowerCase();
  if (/(electronic|phone|computer|laptop)/.test(hay)) return HOME_PHOTOS.electronics;
  if (/(fashion|shoe|cloth|apparel|wear)/.test(hay)) return HOME_PHOTOS.fashion;
  if (/(beauty|personal|cosmetic)/.test(hay)) return HOME_PHOTOS.beauty;
  if (/(drink|juice|beverage)/.test(hay)) return HOME_PHOTOS.drinks;
  if (/(snack|biscuit|bakery|bread)/.test(hay)) return HOME_PHOTOS.snacks;
  if (/(household|furniture|appliance|\bhome\b)/.test(hay)) return HOME_PHOTOS.home;
  return HOME_PHOTOS.groceries;
}
