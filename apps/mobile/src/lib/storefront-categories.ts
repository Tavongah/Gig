import Constants from "expo-constants";
import {
  allLiveCatalogCategories,
  canPurchaseStorefrontCategory,
  comingSoonCategories,
  featuredLiveCategories,
  isAlcoholRestrictedCategory,
  matchComingSoonFromSearch,
  parseAlcoholCommerceEnabled,
  parseSmartBasketEnabled,
  resolveStorefrontCategory,
  storefrontCategoryIcon,
  type ResolvedStorefrontCategory
} from "@gigflow/shared";
import type { StorefrontIconName } from "./storefront-ui";

export type { ResolvedStorefrontCategory };

/** Display catalog labels such as GROCERY as Grocery. Mixed-case names stay as stored. */
export function presentCategoryLabel(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed !== trimmed.toUpperCase() || !/[A-Z]/.test(trimmed)) return trimmed;
  return trimmed.toLowerCase().replace(/(^|[^a-z0-9])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

export function isSmartBasketEnabled() {
  const extra = Constants.expoConfig?.extra as { smartBasketEnabled?: boolean | string } | undefined;
  return parseSmartBasketEnabled(
    extra?.smartBasketEnabled ?? process.env.EXPO_PUBLIC_SMART_BASKET_ENABLED
  );
}

export function isAlcoholCommerceEnabled() {
  const extra = Constants.expoConfig?.extra as { alcoholCommerceEnabled?: boolean | string } | undefined;
  return parseAlcoholCommerceEnabled(
    extra?.alcoholCommerceEnabled ?? process.env.EXPO_PUBLIC_ALCOHOL_COMMERCE_ENABLED
  );
}

export function alcoholPurchaseAllowed(category?: string | null) {
  return canPurchaseStorefrontCategory(category, isAlcoholCommerceEnabled());
}

export function categoryIonicon(name: string): StorefrontIconName {
  return storefrontCategoryIcon(name) as StorefrontIconName;
}

export function shopByCategories(catalogNames: string[]) {
  return featuredLiveCategories(catalogNames);
}

export function moreOnDutsCategories(catalogNames: string[]) {
  return comingSoonCategories(catalogNames);
}

export function headerChipCategories(catalogNames: string[], desktop: boolean) {
  const featured = featuredLiveCategories(catalogNames);
  return featured.slice(0, desktop ? 6 : 5);
}

export function liveCatalogDestinations(catalogNames: string[]) {
  return allLiveCatalogCategories(catalogNames);
}

export function destinationFor(input: string | undefined | null, catalogNames: string[] = []) {
  return resolveStorefrontCategory(input, catalogNames);
}

export function comingSoonFromQuery(q: string, catalogNames: string[] = []) {
  return matchComingSoonFromSearch(q, catalogNames);
}

export { isAlcoholRestrictedCategory, resolveStorefrontCategory };
