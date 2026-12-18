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
  action: HomeSlideAction;
};

const ZIMBABWE_SLIDES: HomeSlide[] = [
  {
    id: "marketplace",
    headline: "Shop local. Send anywhere.",
    description: "Discover shops and delivery services across Zimbabwe.",
    button: "Explore DUTS",
    photo: HOME_PHOTOS.shopper,
    background: "#F4E9FF",
    action: "shop"
  },
  {
    id: "bigie",
    headline: "Send with Bigie.",
    description: "Across town or from city to city.",
    button: "Request a delivery",
    photo: HOME_PHOTOS.courier,
    background: "#FFF3E4",
    action: "bigie"
  },
  {
    id: "request",
    headline: "Can't find it? Request it.",
    description: "Tell us what you're looking for.",
    button: "Request a product",
    photo: HOME_PHOTOS.search,
    background: "#E7F2FF",
    action: "request"
  },
  {
    id: "imports",
    headline: "Shop in South Africa.",
    description: "More products. More possibilities.",
    button: "Explore imports",
    photo: HOME_PHOTOS.imports,
    background: "#E5F6EE",
    action: "imports"
  },
  {
    id: "diaspora",
    headline: "Home is never too far away.",
    description: "Connecting Zimbabweans around the world.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.diaspora,
    background: "#F7E8FF",
    action: "diaspora"
  },
  {
    id: "recruit",
    headline: "Going somewhere? Earn along the way.",
    description: "Become a verified Bigie and deliver along your way.",
    button: "Become a Bigie",
    photo: HOME_PHOTOS.journey,
    background: "#FFF0E6",
    action: "apply"
  }
];

/** Outside Zimbabwe the international messages lead. They do not open a corridor. */
const DIASPORA_SLIDES: HomeSlide[] = [
  {
    id: "send-home",
    headline: "Sending something to Zimbabwe?",
    description: "Use international Bigie where a corridor is approved.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.diaspora,
    background: "#F7E8FF",
    action: "diaspora"
  },
  {
    id: "from-overseas",
    headline: "Need something from overseas?",
    description: "Request it through international Bigie.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.imports,
    background: "#E7F2FF",
    action: "diaspora"
  },
  {
    id: "travelling",
    headline: "Travelling to or from Zimbabwe?",
    description: "A journey can be published only on an approved corridor.",
    button: "Explore international Bigie",
    photo: HOME_PHOTOS.journey,
    background: "#FFF3E4",
    action: "diaspora"
  },
  {
    id: "earn",
    headline: "Earn money delivering along your way.",
    description: "Become a verified Bigie. Approval is required before delivery work.",
    button: "Become a Bigie",
    photo: HOME_PHOTOS.courier,
    background: "#F4E9FF",
    action: "apply"
  }
];

export function slidesForAudience(diaspora: boolean): HomeSlide[] {
  return diaspora ? DIASPORA_SLIDES : ZIMBABWE_SLIDES;
}
