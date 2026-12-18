import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useBigieSearch } from "../stores/bigie-search.store";
import { useDeviceOnline } from "./useDeviceOnline";

const POLL_MS = 10_000;

/** Polls eligible local jobs only while this device is searching and online. */
export function useBigieLocalSearch(token: string | undefined, userId: string | undefined, approved: boolean) {
  const searching = useBigieSearch((state) => state.searching);
  const setSearching = useBigieSearch((state) => state.setSearching);
  const online = useDeviceOnline();
  const paused = online === false;
  const live = Boolean(token && userId && approved && searching && !paused);
  const query = useQuery({
    queryKey: ["bigie-helper-shell-jobs", userId],
    enabled: live,
    queryFn: () => api.bigieHelperJobs(token!),
    refetchInterval: live ? POLL_MS : false
  });
  return { searching, setSearching, online, paused, query };
}
