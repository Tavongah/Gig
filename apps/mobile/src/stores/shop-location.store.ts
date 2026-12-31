import { create } from "zustand";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getCurrentCoordinates } from "../lib/location";
import { cleanPlaceText, isZimbabwe, manualAddressLabel, splitZimbabweAddress } from "@gigflow/shared";
import { listAddresses, type SavedAddress } from "../lib/addresses-store";

const KEY = "duts.shop.deliveryLocation";

export type ShopLocation = {
  latitude: number;
  longitude: number;
  label: string;
  locationMode?: "GPS" | "TYPED_PILOT";
};

/** A written Zimbabwean address without coordinates. DUTS arranges delivery for it. */
export type ManualShopAddress = { address: string; city: string; label: string };

export function manualShopAddress(address: string, city: string): ManualShopAddress | null {
  const town = cleanPlaceText(city, 80);
  if (town.length < 2) return null;
  const place = cleanPlaceText(address, 160);
  return { address: place, city: town, label: manualAddressLabel(place, town) };
}

export function manualFromSaved(saved: SavedAddress): ManualShopAddress | null {
  if (saved.country && !isZimbabwe(saved.country)) return null;
  const split = splitZimbabweAddress(saved.formattedAddress);
  return manualShopAddress(saved.addressLine1 || split.place, saved.city || split.city);
}

type LocState = {
  location: ShopLocation | null;
  /** Set only while `location` is empty. */
  manualAddress: ManualShopAddress | null;
  setManualAddress: (address: ManualShopAddress) => Promise<void>;
  hydrated: boolean;
  hydrate: (userId?: string) => Promise<void>;
  setLocation: (loc: ShopLocation) => Promise<void>;
  useDeviceLocation: () => Promise<ShopLocation>;
  useSavedAddress: (userId: string) => Promise<ShopLocation | null>;
};

export const useShopLocationStore = create<LocState>((set, get) => ({
  location: null,
  manualAddress: null,
  hydrated: false,

  hydrate: async (userId) => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ShopLocation & { manual?: Partial<ManualShopAddress> };
        const manual = parsed?.manual ? manualShopAddress(String(parsed.manual.address ?? ""), String(parsed.manual.city ?? "")) : null;
        if (manual) {
          set({ location: null, manualAddress: manual, hydrated: true });
          return;
        }
        if (
          typeof parsed?.latitude === "number" &&
          typeof parsed?.longitude === "number" &&
          Number.isFinite(parsed.latitude) &&
          Number.isFinite(parsed.longitude)
        ) {
          set({ location: parsed, manualAddress: null, hydrated: true });
          return;
        }
      }
    } catch {
      /* ignore */
    }

    if (userId) {
      const fromAddress = await get().useSavedAddress(userId);
      if (fromAddress) {
        set({ hydrated: true });
        return;
      }
    }

    set({ hydrated: true });
  },

  setLocation: async (loc) => {
    set({ location: loc, manualAddress: null });
    await AsyncStorage.setItem(KEY, JSON.stringify(loc));
  },

  setManualAddress: async (address) => {
    set({ location: null, manualAddress: address });
    await AsyncStorage.setItem(KEY, JSON.stringify({ manual: address }));
  },

  useDeviceLocation: async () => {
    const coords = await getCurrentCoordinates();
    const loc: ShopLocation = {
      latitude: coords.latitude,
      longitude: coords.longitude,
      label: "Current location",
      locationMode: "GPS"
    };
    await get().setLocation(loc);
    return loc;
  },

  useSavedAddress: async (userId) => {
    const addresses = await listAddresses(userId);
    const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
    if (!preferred) return null;
    if (preferred.latitude == null || preferred.longitude == null) {
      const manual = manualFromSaved(preferred);
      if (manual) await get().setManualAddress(manual);
      return null;
    }
    if (!Number.isFinite(preferred.latitude) || !Number.isFinite(preferred.longitude)) return null;
    const loc: ShopLocation = {
      latitude: preferred.latitude,
      longitude: preferred.longitude,
      label: preferred.label || preferred.formattedAddress || "Saved address",
      locationMode: "GPS"
    };
    await get().setLocation(loc);
    return loc;
  }
}));
