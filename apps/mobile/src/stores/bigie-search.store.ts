import { create } from "zustand";

/**
 * Device-local request search. This does not change server courier availability.
 */
type BigieSearchState = {
  searching: boolean;
  setSearching: (searching: boolean) => void;
};

export const useBigieSearch = create<BigieSearchState>((set) => ({
  searching: false,
  setSearching: (searching) => set({ searching })
}));
