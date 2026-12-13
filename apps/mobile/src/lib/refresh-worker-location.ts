import { api } from "./api";
import { friendlyLocationError, getCurrentCoordinates } from "./location";

/**
 * One foreground fix. Used when a Bigie goes online, opens available jobs, or accepts.
 * No background watch.
 */
export async function refreshWorkerLocation(
  token: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const coords = await getCurrentCoordinates();
    const resolved = await api.reverseGeocode(coords.latitude, coords.longitude, token);
    await api.updateWorkerLocation(
      {
        latitude: coords.latitude,
        longitude: coords.longitude,
        formattedAddress: resolved.location.formattedAddress
      },
      token
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, message: friendlyLocationError(error) };
  }
}
