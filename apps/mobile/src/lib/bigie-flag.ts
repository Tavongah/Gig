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

export function bigieLinkScreens(enabled: boolean): { BigieChat?: string; BigieRequests?: string } {
  if (!enabled) return {};
  return { BigieChat: "bigie", BigieRequests: "requests" };
}
