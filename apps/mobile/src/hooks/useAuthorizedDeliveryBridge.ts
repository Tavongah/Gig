import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useSessionStore } from "../stores/session.store";
import { useSocketEvents } from "./useSocket";

/**
 * Keeps authorized active-delivery updates alive while the customer shops.
 * Does not start location tracking, nearby discovery, or presence publishing.
 * Subscriptions stop when courier approval is not APPROVED or the account is globally suspended.
 */
export function useAuthorizedDeliveryBridge(): void {
  const session = useSessionStore((state) => state.session);
  const profile = useSessionStore((state) => state.profile);
  const queryClient = useQueryClient();
  const user = profile ?? session?.user;
  const approved =
    user?.workerProfile?.courierApprovalStatus === "APPROVED" && user.accountStatus !== "SUSPENDED";

  useQuery({
    queryKey: ["my-gigs", "WORKER"],
    queryFn: () => api.myGigs(session!.token, "WORKER"),
    enabled: Boolean(session && approved),
    refetchInterval: false
  });

  useSocketEvents(
    useMemo(() => {
      const events: Record<string, (...args: unknown[]) => void> = {};
      if (!approved) return events;
      const invalidate = () => {
        void queryClient.invalidateQueries({ queryKey: ["my-gigs", "WORKER"] });
        void queryClient.invalidateQueries({ queryKey: ["gig"] });
      };
      events["gig:matched"] = invalidate;
      events["gig:assigned"] = invalidate;
      events["gig:status"] = invalidate;
      events.worker_selected = invalidate;
      return events;
    }, [approved, queryClient])
  );
}
