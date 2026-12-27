import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/** Public config is the source of truth. Missing or failed config keeps Bigie off. */
export function useBigieFlag() {
  const query = useQuery({
    queryKey: ["commerce-public-config"],
    queryFn: () => api.commercePublicConfig(),
    staleTime: 30_000
  });
  return {
    ready: query.isFetched,
    enabled: query.data?.bigieEnabled === true
  };
}

export function bigieLinkScreens(
  enabled: boolean,
  options?: { helperScreens?: boolean }
): Record<string, string | { path: string; parse?: Record<string, (value: string) => string> }> {
  if (!enabled) return {};
  const screens: Record<string, string | { path: string; parse?: Record<string, (value: string) => string> }> = {
    BigieChat: "bigie",
    BigieRequests: "requests",
    BigieBuy: "BigieBuy",
    BigieTrips: {
      path: "BigieTrips",
      parse: {
        mode: (value: string) => value,
        scope: (value: string) => value
      }
    },
    BigieProductRequest: {
      path: "BigieProductRequest",
      parse: {
        scope: (value: string) => value,
        tripId: (value: string) => value,
        originCountry: (value: string) => value,
        originCity: (value: string) => value,
        destinationCountry: (value: string) => value,
        destinationCity: (value: string) => value
      }
    },
    BigieEarnings: "BigieEarnings",
    BigieMessages: "BigieMessages"
  };
  if (options?.helperScreens) {
    screens.HelperApply = "HelperApply";
    screens.BigieHelper = "BigieHelper";
  }
  return screens;
}
