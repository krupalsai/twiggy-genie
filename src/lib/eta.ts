// Delivery ETA: slowest dish prep + travel time restaurant -> user.
// Brief: "Delivery ETA = prep_minutes + travel time from lat/lng".

export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const RIDER_SPEED_KMH = 25;
const HANDOVER_BUFFER_MIN = 5;

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function travelMinutes(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  return Math.ceil((haversineKm(from, to) / RIDER_SPEED_KMH) * 60) + HANDOVER_BUFFER_MIN;
}

export function etaMinutes(
  prepMinutesList: number[],
  restaurant: { lat: number; lng: number },
  user: { lat: number; lng: number },
): number {
  const prep = prepMinutesList.length ? Math.max(...prepMinutesList) : 0;
  return prep + travelMinutes(restaurant, user);
}
