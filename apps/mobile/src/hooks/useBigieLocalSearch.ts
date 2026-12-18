import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useBigieSearch } from "../stores/bigie-search.store";
import { useDeviceOnline } from "./useDeviceOnline";

const POLL_MS = 10_000;

/** Polls eligible local jobs only while this device is searching and online. */
export function useBigieLocalSearch(token: string | undefined, userId: string | undefined, approved: boolean) {
  const searching = useBigieSearch((state) => state.searching);
  const setSearching = useBigieSearch((state) => state.setSearching);
  const mode = useBigieSearch((state) => state.mode);
  const tripId = useBigieSearch((state) => state.tripId);
  const setMode = useBigieSearch((state) => state.setMode);
  const setTripId = useBigieSearch((state) => state.setTripId);
  const online = useDeviceOnline();
  const paused = online === false;
  const alongReady = mode !== "along" || Boolean(tripId);
  const live = Boolean(token && userId && approved && searching && !paused && alongReady);
  const query = useQuery({
    queryKey: ["bigie-helper-shell-jobs", userId, mode, tripId],
    enabled: live,
    queryFn: () => api.bigieHelperJobs(token!, null, undefined, mode === "along" ? tripId : null),
    refetchInterval: live ? POLL_MS : false
  });
  return { searching, setSearching, mode, tripId, setMode, setTripId, online, paused, query };
}
