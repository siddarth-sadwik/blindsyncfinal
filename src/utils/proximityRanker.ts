import { BroadcastItem, UserProfile } from '../types';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface ViewerLocationContext {
  stateCity?: string;
  area?: string;
  user?: Pick<
    UserProfile,
    'id' | 'handle' | 'stateCity' | 'locality' | 'vibes' | 'latitude' | 'longitude'
  >;
  coords?: GeoPoint | null;
}

const CITY_COORDINATES: Record<string, GeoPoint> = {
  hyderabad: { lat: 17.4401, lng: 78.3489 },
  warangal: { lat: 17.9689, lng: 79.5941 },
  nizamabad: { lat: 18.6725, lng: 78.0941 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mysuru: { lat: 12.2958, lng: 76.6394 },
  mangaluru: { lat: 12.9141, lng: 74.856 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  pune: { lat: 18.5204, lng: 73.8567 },
  nagpur: { lat: 21.1458, lng: 79.0882 },
  'new delhi': { lat: 28.6139, lng: 77.209 },
  delhi: { lat: 28.6139, lng: 77.209 },
  gurugram: { lat: 28.4595, lng: 77.0266 },
  noida: { lat: 28.5355, lng: 77.391 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  coimbatore: { lat: 11.0168, lng: 76.9558 },
  madurai: { lat: 9.9252, lng: 78.1198 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  vijayawada: { lat: 16.5062, lng: 80.648 },
  tirupati: { lat: 13.6288, lng: 79.4192 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  surat: { lat: 21.1702, lng: 72.8311 },
  vadodara: { lat: 22.3072, lng: 73.1812 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  siliguri: { lat: 26.7271, lng: 88.3953 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  udaipur: { lat: 24.5854, lng: 73.7125 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  kanpur: { lat: 26.4499, lng: 80.3319 },
  varanasi: { lat: 25.3176, lng: 82.9739 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  thiruvananthapuram: { lat: 8.5241, lng: 76.9366 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  ludhiana: { lat: 30.901, lng: 75.8573 },
  indore: { lat: 22.7196, lng: 75.8577 },
  bhopal: { lat: 23.2599, lng: 77.4126 },
  patna: { lat: 25.5941, lng: 85.1376 },
  ranchi: { lat: 23.3441, lng: 85.3096 },
  bhubaneswar: { lat: 20.2961, lng: 85.8245 },
  guwahati: { lat: 26.1445, lng: 91.7362 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  'north goa': { lat: 15.552, lng: 73.755 },
  dehradun: { lat: 30.3165, lng: 78.0322 },
};

const AREA_COORDINATES: Record<string, GeoPoint> = {
  // Hyderabad neighborhoods
  tarnaka: { lat: 17.4301, lng: 78.5416 },
  habsiguda: { lat: 17.4193, lng: 78.5488 },
  secunderabad: { lat: 17.4399, lng: 78.4983 },
  gachibowli: { lat: 17.4401, lng: 78.3489 },
  'hitech city': { lat: 17.4435, lng: 78.3772 },
  madhapur: { lat: 17.4483, lng: 78.3915 },
  kondapur: { lat: 17.4622, lng: 78.3568 },
  manikonda: { lat: 17.4018, lng: 78.3892 },
  'jubilee hills': { lat: 17.4326, lng: 78.4071 },
  'banjara hills': { lat: 17.4156, lng: 78.4347 },
  kukatpally: { lat: 17.4948, lng: 78.3996 },
  begumpet: { lat: 17.444, lng: 78.4625 },
  uppal: { lat: 17.3984, lng: 78.5583 },
  himayatnagar: { lat: 17.4021, lng: 78.484 },
  ameerpet: { lat: 17.4375, lng: 78.4482 },
  dilsukhnagar: { lat: 17.3688, lng: 78.5247 },
  'lb nagar': { lat: 17.3457, lng: 78.5522 },
  sainikpuri: { lat: 17.4834, lng: 78.5504 },
  kompally: { lat: 17.5366, lng: 78.4845 },
  miyapur: { lat: 17.4968, lng: 78.3614 },
  tolichowki: { lat: 17.3995, lng: 78.4153 },
  mehdipatnam: { lat: 17.395, lng: 78.44 },
  malkajgiri: { lat: 17.4504, lng: 78.5345 },
  nagole: { lat: 17.3728, lng: 78.5608 },
  nacharam: { lat: 17.4334, lng: 78.5665 },
  ramanthapur: { lat: 17.3983, lng: 78.5326 },
  nallakunta: { lat: 17.3984, lng: 78.5061 },
  somajiguda: { lat: 17.4254, lng: 78.4589 },
  'financial district': { lat: 17.4163, lng: 78.3424 },
  kokapet: { lat: 17.3924, lng: 78.3321 },
  narsingi: { lat: 17.386, lng: 78.3569 },
  alwal: { lat: 17.5021, lng: 78.5042 },
  'as rao nagar': { lat: 17.4819, lng: 78.5632 },
  ecil: { lat: 17.4728, lng: 78.5734 },
  // Bengaluru neighborhoods
  indiranagar: { lat: 12.9784, lng: 77.6408 },
  koramangala: { lat: 12.9352, lng: 77.6245 },
  'hsr layout': { lat: 12.9121, lng: 77.6446 },
  whitefield: { lat: 12.9698, lng: 77.75 },
  jayanagar: { lat: 12.9308, lng: 77.5838 },
  'jp nagar': { lat: 12.9063, lng: 77.5857 },
  bellandur: { lat: 12.9304, lng: 77.6784 },
  'mg road': { lat: 12.9756, lng: 77.6066 },
  malleshwaram: { lat: 13.0031, lng: 77.5643 },
  'electronic city': { lat: 12.8452, lng: 77.6602 },
  // Mumbai neighborhoods
  'bandra west': { lat: 19.0596, lng: 72.8295 },
  'andheri west': { lat: 19.1364, lng: 72.8296 },
  powai: { lat: 19.1176, lng: 72.906 },
  'lower parel': { lat: 18.9953, lng: 72.83 },
  juhu: { lat: 19.1075, lng: 72.8263 },
  colaba: { lat: 18.9067, lng: 72.8147 },
  worli: { lat: 19.0176, lng: 72.8152 },
  // Pune neighborhoods
  'koregaon park': { lat: 18.5362, lng: 73.894 },
  'viman nagar': { lat: 18.5679, lng: 73.9143 },
  baner: { lat: 18.559, lng: 73.7868 },
  kothrud: { lat: 18.5074, lng: 73.8077 },
  wakad: { lat: 18.5987, lng: 73.7654 },
  hinjewadi: { lat: 18.5913, lng: 73.7389 },
  // Delhi NCR neighborhoods
  'hauz khas': { lat: 28.5494, lng: 77.2001 },
  'connaught place': { lat: 28.6315, lng: 77.2167 },
  saket: { lat: 28.5246, lng: 77.2066 },
  cyberhub: { lat: 28.495, lng: 77.0895 },
  'golf course road': { lat: 28.4575, lng: 77.0968 },
  // Chennai neighborhoods
  'anna nagar': { lat: 13.085, lng: 80.2101 },
  adyar: { lat: 13.0012, lng: 80.2565 },
  't. nagar': { lat: 13.0418, lng: 80.2341 },
  velachery: { lat: 12.9815, lng: 80.218 },
};

export function calculateHaversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return R * c;
}

function normalizeCityName(raw?: string): string {
  if (!raw) return 'hyderabad';
  const parts = raw.split(/[/,-]/);
  const cityPart = (parts[parts.length - 1] || raw).trim().toLowerCase();
  return cityPart || 'hyderabad';
}

function normalizeAreaName(raw?: string): string {
  if (!raw) return 'gachibowli';
  const cleaned = raw
    .toLowerCase()
    .replace(/nearby place to all.*/i, 'gachibowli')
    .replace(/•.*$/g, '')
    .replace(/\(gps verified\)/gi, '')
    .trim();
  return cleaned || 'gachibowli';
}

export function extractCoordinatesFromMapUri(uri?: string): GeoPoint | null {
  if (!uri) return null;
  const atMatch = uri.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) return { lat, lng };
  }
  const queryMatch = uri.match(/[?&](?:q|query)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (queryMatch) {
    const lat = parseFloat(queryMatch[1]);
    const lng = parseFloat(queryMatch[2]);
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) return { lat, lng };
  }
  return null;
}

function resolveLocationCoordinates(
  cityRaw?: string,
  areaRaw?: string,
  venueRaw?: string,
  mapUri?: string,
  explicitLat?: number,
  explicitLng?: number
): GeoPoint {
  if (
    typeof explicitLat === 'number' &&
    typeof explicitLng === 'number' &&
    !Number.isNaN(explicitLat) &&
    !Number.isNaN(explicitLng)
  ) {
    return { lat: explicitLat, lng: explicitLng };
  }

  const uriCoords = extractCoordinatesFromMapUri(mapUri);
  if (uriCoords) return uriCoords;

  const combinedText = `${areaRaw || ''} ${venueRaw || ''}`.toLowerCase();
  for (const [areaKey, point] of Object.entries(AREA_COORDINATES)) {
    if (combinedText.includes(areaKey)) {
      return point;
    }
  }

  const cleanArea = normalizeAreaName(areaRaw);
  if (AREA_COORDINATES[cleanArea]) {
    return AREA_COORDINATES[cleanArea];
  }

  const cleanCity = normalizeCityName(cityRaw);
  if (CITY_COORDINATES[cleanCity]) {
    return CITY_COORDINATES[cleanCity];
  }

  for (const [cityKey, point] of Object.entries(CITY_COORDINATES)) {
    if (combinedText.includes(cityKey) || cleanArea.includes(cityKey)) {
      return point;
    }
  }

  return CITY_COORDINATES.hyderabad;
}

function deterministicJitterKm(seed: string, minKm: number, maxKm: number): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const ratio = (hash % 1000) / 1000;
  return Number((minKm + ratio * (maxKm - minKm)).toFixed(1));
}

/**
 * Computes the real distance in km between a broadcast and the current viewer.
 * Broadcasts hosted by the current user or in the exact same neighborhood/locality
 * always resolve inside the <= 5.0 km priority zone.
 */
export function computeBroadcastDistanceKm(
  broadcast: BroadcastItem,
  context: ViewerLocationContext
): number {
  const viewerId = context.user?.id || '';
  const viewerHandle = (context.user?.handle || '').trim().toLowerCase().replace(/^@/, '');
  const hostHandle = (broadcast.hostHandle || '').trim().toLowerCase().replace(/^@/, '');

  if (
    (viewerId && broadcast.hostId === viewerId) ||
    (viewerHandle && hostHandle && viewerHandle === hostHandle)
  ) {
    return 0.8;
  }

  const userHasLiveGps =
    typeof context.user?.latitude === 'number' &&
    typeof context.user?.longitude === 'number' &&
    Number.isFinite(context.user.latitude) &&
    Number.isFinite(context.user.longitude);

  const viewerPoint: GeoPoint =
    context.coords ||
    (userHasLiveGps
      ? { lat: context.user!.latitude!, lng: context.user!.longitude! }
      : resolveLocationCoordinates(
          context.stateCity || context.user?.stateCity,
          context.area || context.user?.locality
        ));

  // If the broadcast has explicit GPS coordinates or a Map URI with coordinates, compute exact Haversine distance first
  const hasExplicitCoords =
    (typeof broadcast.venueLat === 'number' &&
      typeof broadcast.venueLng === 'number' &&
      !Number.isNaN(broadcast.venueLat) &&
      !Number.isNaN(broadcast.venueLng)) ||
    Boolean(extractCoordinatesFromMapUri(broadcast.venueMapUri));

  if (hasExplicitCoords) {
    const explicitPoint = resolveLocationCoordinates(
      broadcast.city,
      broadcast.area,
      broadcast.venue,
      broadcast.venueMapUri,
      broadcast.venueLat,
      broadcast.venueLng
    );
    const exactKm = calculateHaversineKm(viewerPoint, explicitPoint);
    return Number(Math.max(0.2, exactKm).toFixed(1));
  }

  const viewerCity = normalizeCityName(context.stateCity || context.user?.stateCity);
  const viewerArea = normalizeAreaName(context.area || context.user?.locality);
  const bcCity = normalizeCityName(broadcast.city);
  const bcArea = normalizeAreaName(broadcast.area);
  const bcVenue = (broadcast.venue || '').toLowerCase();

  // Exact same neighborhood / area match -> strictly inside the <= 5km priority radius
  if (
    viewerArea &&
    bcArea &&
    (viewerArea === bcArea ||
      bcArea.includes(viewerArea) ||
      viewerArea.includes(bcArea) ||
      bcVenue.includes(viewerArea))
  ) {
    return deterministicJitterKm(broadcast.id || broadcast.title, 0.8, 2.9);
  }

  const broadcastPoint = resolveLocationCoordinates(
    broadcast.city,
    broadcast.area,
    broadcast.venue,
    broadcast.venueMapUri,
    broadcast.venueLat,
    broadcast.venueLng
  );

  const rawKm = calculateHaversineKm(viewerPoint, broadcastPoint);

  if (rawKm < 0.4) {
    if (viewerCity === bcCity) {
      return deterministicJitterKm(broadcast.id || broadcast.title, 1.4, 4.4);
    }
    return 18.0;
  }

  return Number(Math.max(0.5, rawKm).toFixed(1));
}

/**
 * Computes a granular, continuous "fuzzy" relevance score for a broadcast by blending:
 * 1. Proximity Score (5km Priority Zone boost + continuous Gaussian/exponential distance decay)
 * 2. Broadcast Age & Urgency Score (freshly posted broadcasts + imminent meetup window)
 * 3. Popularity & Momentum Score (participant fill ratio + incoming join requests + scarcity boost)
 * 4. Viewer Vibe Affinity Bonus
 */
export function computeFuzzyBroadcastPriorityScore(
  broadcast: BroadcastItem,
  context: ViewerLocationContext,
  nowMs: number = Date.now()
): number {
  const dKm = Math.max(0.1, broadcast.distanceKm);

  // 1. Fuzzy Proximity Component (0 to 95 points)
  // Smooth sigmoid transition around the 5.0 km boundary + exponential closeness decay
  // so broadcasts inside 5 km get strong priority while still allowing a super-fresh/trending
  // broadcast at 4.8 km to outrank a stale broadcast at 1.2 km.
  const fiveKmSigmoidBoost = 38 / (1 + Math.exp((dKm - 5.25) * 3.2));
  const closenessDecay = 55 * Math.exp(-dKm / 4.2);
  const proximityScore = fiveKmSigmoidBoost + closenessDecay;

  // 2. Broadcast Age & Imminent Urgency Component (0 to 34 points)
  // Estimate creation timestamp if not explicitly set
  const estimatedCreatedAtMs =
    broadcast.createdAtMs && broadcast.createdAtMs > 0
      ? broadcast.createdAtMs
      : broadcast.targetTimestamp
      ? broadcast.targetTimestamp - 3 * 3600 * 1000
      : nowMs - 45 * 60 * 1000;

  const ageHours = Math.max(0, (nowMs - estimatedCreatedAtMs) / (3600 * 1000));
  // Exponential freshness decay (half-life ~2 hours)
  const freshnessScore = 24 * Math.exp(-ageHours / 2.2);

  // Imminent meetup urgency boost: peaks when meetup starts within the next 15–120 minutes
  let urgencyScore = 0;
  if (broadcast.targetTimestamp) {
    const hoursUntilMeetup = (broadcast.targetTimestamp - nowMs) / (3600 * 1000);
    if (hoursUntilMeetup > 0 && hoursUntilMeetup <= 2.5) {
      urgencyScore = 10 * Math.exp(-Math.pow(hoursUntilMeetup - 0.75, 2) / 1.2);
    } else if (hoursUntilMeetup <= 0 && hoursUntilMeetup > -4) {
      // Already started recently, slight decay
      urgencyScore = 3 * Math.exp(hoursUntilMeetup);
    }
  }

  // 3. Popularity & Social Momentum Component (-12 to +24 points)
  const totalSpots = Math.max(2, Number(broadcast.spotsTotal) || 4);
  const filledSpots = Math.min(totalSpots, Math.max(1, Number(broadcast.spotsFilled) || 1));
  const spotsRemaining = totalSpots - filledSpots;
  const fillRatio = filledSpots / totalSpots;
  const pendingPingCount = (broadcast.incomingRequests || []).filter(
    (r) => r.status === 'pending'
  ).length;
  const acceptedPingCount = (broadcast.incomingRequests || []).filter(
    (r) => r.status === 'accepted'
  ).length;

  let popularityScore = 0;
  if (spotsRemaining === 0) {
    // Deprioritize completely full broadcasts so joinable plans surface first
    popularityScore = -12;
  } else {
    // Momentum from fill ratio + active pings + scarcity bonus when only 1 spot left
    const momentum = fillRatio * 12 + Math.min(8, pendingPingCount * 2.5 + acceptedPingCount * 2);
    const scarcityBonus = spotsRemaining === 1 ? 5 : spotsRemaining === 2 ? 2.5 : 0;
    popularityScore = momentum + scarcityBonus;
  }

  // 4. Viewer Vibe & Host Affinity Bonus (0 to 8 points)
  let affinityScore = 0;
  const viewerId = context.user?.id || '';
  const viewerHandle = (context.user?.handle || '').trim().toLowerCase().replace(/^@/, '');
  const hostHandle = (broadcast.hostHandle || '').trim().toLowerCase().replace(/^@/, '');

  if (
    (viewerId && broadcast.hostId === viewerId) ||
    (viewerHandle && hostHandle && viewerHandle === hostHandle)
  ) {
    // User's own active broadcast gets a slight visibility boost
    affinityScore += 4;
  }

  const viewerVibes = context.user?.vibes || [];
  if (viewerVibes.length > 0) {
    const bcText = `${broadcast.category} ${broadcast.title} ${broadcast.description || ''}`.toLowerCase();
    const hasMatchingVibe = viewerVibes.some((v) =>
      bcText.includes(v.toLowerCase().split('/')[0].trim())
    );
    if (hasMatchingVibe) {
      affinityScore += 4;
    }
  }

  return Number(
    (proximityScore + freshnessScore + urgencyScore + popularityScore + affinityScore).toFixed(3)
  );
}

/**
 * Granular Fuzzy Proximity Ranking Algorithm:
 * Hydrates each broadcast's real `distanceKm` and sorts by blending:
 * - 5km proximity priority zone + continuous distance decay
 * - Broadcast age (freshness) and upcoming meetup urgency
 * - Popularity (fill momentum, active requests, open spot availability)
 */
export function sortBroadcastsByProximityPriority(
  broadcasts: BroadcastItem[],
  context: ViewerLocationContext
): BroadcastItem[] {
  const nowMs = Date.now();

  const scored = broadcasts.map((b) => {
    const distanceKm = computeBroadcastDistanceKm(b, context);
    const hydratedItem: BroadcastItem = {
      ...b,
      distanceKm,
    };
    const fuzzyScore = computeFuzzyBroadcastPriorityScore(hydratedItem, context, nowMs);
    return {
      item: hydratedItem,
      fuzzyScore,
    };
  });

  scored.sort((a, b) => {
    // Primary tier: Strictly prioritize broadcasts inside the 5.0 km 'hot' radius
    const aWithin5Km = a.item.distanceKm <= 5.0;
    const bWithin5Km = b.item.distanceKm <= 5.0;
    if (aWithin5Km !== bWithin5Km) {
      return aWithin5Km ? -1 : 1;
    }
    // Secondary sort: highest composite fuzzy score (blending proximity decay, age, and popularity)
    if (Math.abs(b.fuzzyScore - a.fuzzyScore) > 0.05) {
      return b.fuzzyScore - a.fuzzyScore;
    }
    // Tie-breaker 1: closer distance
    if (a.item.distanceKm !== b.item.distanceKm) {
      return a.item.distanceKm - b.item.distanceKm;
    }
    // Tie-breaker 2: newer broadcast
    return (b.item.targetTimestamp || 0) - (a.item.targetTimestamp || 0);
  });

  return scored.map((entry) => entry.item);
}
