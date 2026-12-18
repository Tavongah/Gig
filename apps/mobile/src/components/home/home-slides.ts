import type { ImageSourcePropType } from "react-native";
import { HOME_PHOTOS } from "./home-photos";

export const HOME_PURPLE = "#6F11C0";

export type HomeSlideAction = "shop" | "bigie" | "request" | "imports" | "diaspora" | "apply";

export type HomeSlide = {
  id: string;
  headline: string;
  description: string;
  button: string;
  photo: ImageSourcePropType;
  background: string;
  /** Light text and a white button, for saturated banner colors. */
  onDark?: boolean;
  action: HomeSlideAction;
};

const ZIMBABWE_SLIDES: HomeSlide[] = [
  {
    id: "marketplace",
    headline: "Shop local. Send anywhere.",
    description: "Discover shops and delivery services across Zimbabwe.",
    button: "Explore DUTS",
    photo: HOME_PHOTOS.shopper,
    background: "#6F11C0",
    onDark: true,
    action: "shop"
  },
  {
    id: "bigie",
    headline: "Send with Bigie.",
    description: "Across town or from city to city.",
    button: "Request a delivery",
    photo: HOME_PHOTOS.courier,
    background: "#FF9F1C",
    action: "bigie"
  },
  {
    id: "request",
    headline: "Can't find it? Request it.",
    description: "Tell us what you're looking for.",
    button: "Request a product",
    photo: HOME_PHOTOS.search,
    background: "#1D7FE0",
    onDark: true,
    action: "request"
  },
  {
    id: "imports",
    headline: "Shop in South Africa.",
    description: "More products. More possibilities.",
    button: "Explore imports",
    photo: HOME_PHOTOS.imports,
    background: "#14924C",
    onDark: true,
    action: "imports"
  },
  {
    id: "diaspora",
    headline: "Home is never too far away.",
    description: "Connecting Zimbabweans around the world.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.diaspora,
    background: "#42117C",
    onDark: true,
    action: "diaspora"
  },
  {
    id: "recruit",
    headline: "Going somewhere? Earn along the way.",
    description: "Become a verified Bigie and deliver along your way.",
    button: "Become a Bigie",
    photo: HOME_PHOTOS.journey,
    background: "#FF5A36",
    onDark: true,
    action: "apply"
  }
];

/** Outside Zimbabwe the international messages lead. They do not open a corridor. */
const DIASPORA_SLIDES: HomeSlide[] = [
  {
    id: "send-home",
    headline: "Sending something to Zimbabwe?",
    description: "Send something home with international Bigie.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.diaspora,
    background: "#42117C",
    onDark: true,
    action: "diaspora"
  },
  {
    id: "from-overseas",
    headline: "Need something from overseas?",
    description: "Request it through international Bigie.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.imports,
    background: "#1D7FE0",
    onDark: true,
    action: "diaspora"
  },
  {
    id: "travelling",
    headline: "Travelling to or from Zimbabwe?",
    description: "Travelling soon? Deliver along the way.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.journey,
    background: "#FF9F1C",
    action: "diaspora"
  },
  {
    id: "earn",
    headline: "Earn money delivering along your way.",
    description: "Become a verified Bigie and earn along your route.",
    button: "Become a Bigie",
    photo: HOME_PHOTOS.courier,
    background: "#6F11C0",
    onDark: true,
    action: "apply"
  }
];

export function slidesForAudience(diaspora: boolean): HomeSlide[] {
  return diaspora ? DIASPORA_SLIDES : ZIMBABWE_SLIDES;
}
