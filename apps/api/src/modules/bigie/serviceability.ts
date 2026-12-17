const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const SKEW_MS = 2 * 60 * 1000;

type Place = {
  label?: string | null;
  line?: string | null;
  city?: string | null;
  country?: string | null;
  lat?: number | null;
  lng?: number | null;
};

function hasText(place: Place | null | undefined): boolean {
  if (!place) return false;
  const text = (place.label ?? "").trim() || (place.line ?? "").trim();
  return Boolean(text && (place.city ?? "").trim() && (place.country ?? "").trim());
}

function hasCoordinates(place: Place | null | undefined): boolean {
  return place?.lat != null && place?.lng != null && Number.isFinite(place.lat) && Number.isFinite(place.lng);
}

/** A written address is valid without coordinates. Mixed or incomplete places stay on the coordinate check. */
export function classifyServiceability(
  pickup: Place | null | undefined,
  destination: Place | null | undefined
): "COORDINATE" | "MANUAL" | "INCOMPLETE" {
  const ends = destination ? [pickup, destination] : [pickup];
  if (ends.some((place) => !place)) return "INCOMPLETE";
  const coordinates = ends.map((place) => hasCoordinates(place));
  if (coordinates.every(Boolean)) return "COORDINATE";
  if (coordinates.some(Boolean)) return "INCOMPLETE";
  if (ends.every((place) => hasText(place))) return "MANUAL";
  return "INCOMPLETE";
}

/** Walking stays available for a light parcel in one city. It is not used for a heavy parcel or another city. */
export function walkingUnsuitable(input: {
  method?: string | null;
  weightBand?: string | null;
  pickupCity?: string | null;
  destinationCity?: string | null;
}): boolean {
  if (input.method !== "WALKER") return false;
  if (input.weightBand === "HEAVY") return true;
  const pickup = input.pickupCity?.trim().toLowerCase() ?? "";
  const destination = input.destinationCity?.trim().toLowerCase() ?? "";
  return Boolean(pickup && destination && pickup !== destination);
}

export function scheduleFields(input: {
  timingMode?: string | null;
  scheduledStart?: string | Date | null;
  scheduledEnd?: string | Date | null;
}):
  | { timingMode: "ASAP" | "SCHEDULED"; scheduledStart: Date | null; scheduledEnd: Date | null }
  | { error: string } {
  if (input.timingMode !== "SCHEDULED") {
    return { timingMode: "ASAP", scheduledStart: null, scheduledEnd: null };
  }
  const start = input.scheduledStart ? new Date(input.scheduledStart) : null;
  const end = input.scheduledEnd ? new Date(input.scheduledEnd) : null;
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { error: "Choose a pickup window with a start and an end." };
  }
  if (end.getTime() <= start.getTime()) return { error: "The pickup window must end after it starts." };
  if (end.getTime() - start.getTime() > WINDOW_MS) return { error: "The pickup window is too long." };
  if (start.getTime() < Date.now() - SKEW_MS) return { error: "That pickup window has already passed." };
  return { timingMode: "SCHEDULED", scheduledStart: start, scheduledEnd: end };
}
