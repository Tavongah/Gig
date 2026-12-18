import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { nextHiddenIds, parseHiddenIds } from "../lib/bigie-request-card";

const storageKey = (userId: string) => `duts.bigie.hidden-requests.${userId}`;

/**
 * Requests hidden on this phone. Nothing is sent to the customer or the server.
 */
type HiddenRequestState = {
  userId: string | null;
  ids: string[];
  hydrate: (userId: string) => Promise<void>;
  hide: (taskId: string) => Promise<void>;
};

export const useHiddenBigieRequests = create<HiddenRequestState>((set, get) => ({
  userId: null,
  ids: [],
  async hydrate(userId) {
    if (get().userId === userId) return;
    const ids = parseHiddenIds(await AsyncStorage.getItem(storageKey(userId)));
    set({ userId, ids });
  },
  async hide(taskId) {
    const userId = get().userId;
    if (!userId) return;
    const ids = nextHiddenIds(get().ids, taskId);
    set({ ids });
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(ids));
  }
}));
