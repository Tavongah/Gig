import { create } from "zustand";

/**
 * Device-local request search. This does not change server courier availability.
 */
type BigieSearchMode = "any" | "along";

type BigieSearchState = {
  searching: boolean;
  mode: BigieSearchMode;
  tripId: string | null;
  setSearching: (searching: boolean) => void;
  setMode: (mode: BigieSearchMode) => void;
  setTripId: (tripId: string | null) => void;
};

export const useBigieSearch = create<BigieSearchState>((set) => ({
  searching: false,
  mode: "any",
  tripId: null,
  setSearching: (searching) => set({ searching }),
  setMode: (mode) => set({ mode }),
  setTripId: (tripId) => set({ tripId })
}));
