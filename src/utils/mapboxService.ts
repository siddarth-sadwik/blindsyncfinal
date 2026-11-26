/**
 * Mapbox Geocoding, Capacitor Geolocation & Radar Utility Service
 * Integrates `@capacitor/geolocation` (with Web Geolocation fallback) and Mapbox Places v5 API
 * (`VITE_MAPBOX_ACCESS_TOKEN` / `VITE_MAPBOX_API_KEY`) for high-precision live GPS coordinates,
 * dynamic city/neighborhood reverse-geocoding, venue search, and dark radar fallback.
 */

import { Geolocation } from '@capacitor/geolocation';
import { resolveStateCityLabel } from '../data/indianLocations';

const DEFAULT_PUBLIC_MAPBOX_TOKEN =
  'pk.eyJ1Ijoic2lkZGFydGgtc2Fkd2lrIiwiYSI6ImNtd2NtcHRvMTA0NmwyeXNneGwzdGs5c2gifQ.h0QYOCM4UKXeAC739ncL5g';

export function getMapboxAccessToken(): string {
  const fromVite =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    (import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || import.meta.env.VITE_MAPBOX_API_KEY);
  const fromNode =
    typeof process !== 'undefined' &&
    process.env &&
    (process.env.VITE_MAPBOX_ACCESS_TOKEN || process.env.VITE_MAPBOX_API_KEY);
  return String(fromVite || fromNode || DEFAULT_PUBLIC_MAPBOX_TOKEN).trim();
}

export const MAPBOX_ACCESS_TOKEN: string = getMapboxAccessToken();

export const isMapboxConfigured: boolean = Boolean(
  getMapboxAccessToken() && getMapboxAccessToken().startsWith('pk.')
);

export interface FormattedGpsCoordinates {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  provider: 'capacitor' | 'browser';
}

export interface MapboxReverseGeocodeResult {
  neighborhood: string;
  city: string;
  state: string;
  stateCityLabel: string;
  areaLabel: string;
  latitude: number;
  longitude: number;
  source: 'mapbox' | 'fallback';
}

export interface MapboxPlaceSearchResult {
  name: string;
  address: string;
  mapUri: string;
  lat: number;
  lng: number;
}

interface MapboxFeatureContextItem {
  id?: string;
  text?: string;
}

interface MapboxFeature {
  id?: string;
  text?: string;
  place_name?: string;
  place_type?: string[];
  center?: [number, number];
  context?: MapboxFeatureContextItem[];
}

export function formatGpsCoordinate(rawValue: unknown, isLatitude: boolean): number | null {
  const num = Number(rawValue);
  if (!Number.isFinite(num)) return null;
  if (isLatitude && (num < -90 || num > 90)) return null;
  if (!isLatitude && (num < -180 || num > 180)) return null;
  return Number(num.toFixed(6));
}

/**
 * Acquires the user's live GPS coordinates using the official `@capacitor/geolocation` plugin
 * first (handling native Android/iOS permissions + web bridge), falling back to `navigator.geolocation`.
 */
export async function getCurrentUserGpsCoordinates(
  timeoutMs: number = 7000
): Promise<FormattedGpsCoordinates | null> {
  // 1. Try @capacitor/geolocation plugin first
  try {
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 30_000,
    });
    const lat = formatGpsCoordinate(pos?.coords?.latitude, true);
    const lng = formatGpsCoordinate(pos?.coords?.longitude, false);
    if (lat !== null && lng !== null) {
      return {
        latitude: lat,
        longitude: lng,
        accuracyMeters: Number.isFinite(pos?.coords?.accuracy)
          ? Math.round(pos.coords.accuracy)
          : undefined,
        provider: 'capacitor',
      };
    }
  } catch {
    // Fall through to standard browser navigator.geolocation
  }

  // 2. Fallback to standard Web Geolocation API
  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = formatGpsCoordinate(pos?.coords?.latitude, true);
          const lng = formatGpsCoordinate(pos?.coords?.longitude, false);
          if (lat !== null && lng !== null) {
            resolve({
              latitude: lat,
              longitude: lng,
              accuracyMeters: Number.isFinite(pos?.coords?.accuracy)
                ? Math.round(pos.coords.accuracy)
                : undefined,
              provider: 'browser',
            });
          } else {
            resolve(null);
          }
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 }
      );
    });
  }

  return null;
}

/**
 * Reverse-geocodes GPS coordinates (`latitude`, `longitude`) using Mapbox Geocoding v5 API
 * (`mapbox.places/{lng},{lat}.json`) to resolve exact neighborhood/locality, city, and state.
 * Dynamically resolves any specific city (e.g., Bengaluru, Mumbai, New Delhi, Pune, Chennai, etc.)
 * without hardcoding Hyderabad.
 */
export async function reverseGeocodeWithMapbox(
  latitude: number,
  longitude: number,
  fallbackStateCity: string = ''
): Promise<MapboxReverseGeocodeResult> {
  const safeLat = formatGpsCoordinate(latitude, true) ?? latitude;
  const safeLng = formatGpsCoordinate(longitude, false) ?? longitude;
  const token = getMapboxAccessToken();

  let detectedNeighborhood = '';
  let detectedCity = '';
  let detectedState = '';
  let sourceUsed: 'mapbox' | 'fallback' = 'fallback';

  // 1. High-precision street/suburb reverse-geocoding via OpenStreetMap Nominatim (zoom=18)
  try {
    const nomRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${safeLat}&lon=${safeLng}&zoom=18&addressdetails=1&accept-language=en`
    );
    if (nomRes.ok) {
      const nomData = (await nomRes.json()) as {
        address?: Record<string, string | undefined>;
        name?: string;
      };
      const addr = nomData?.address || {};
      const candidateArea =
        addr.suburb ||
        addr.neighbourhood ||
        addr.quarter ||
        addr.residential ||
        addr.city_district ||
        addr.locality ||
        addr.commercial ||
        addr.industrial ||
        addr.village ||
        addr.town ||
        '';
      const candidateCity =
        addr.city ||
        addr.town ||
        addr.municipality ||
        addr.state_district ||
        addr.county ||
        '';
      const candidateState = addr.state || '';

      if (candidateArea) detectedNeighborhood = candidateArea.trim();
      if (candidateCity) detectedCity = candidateCity.trim();
      if (candidateState) detectedState = candidateState.trim();
    }
  } catch {
    // Continue to Mapbox / BigDataCloud
  }

  // 2. Mapbox Geocoding v5 API
  if (token && token.startsWith('pk.') && (!detectedNeighborhood || !detectedCity)) {
    try {
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        `${safeLng},${safeLat}`
      )}.json?types=neighborhood,locality,place,region&language=en&access_token=${encodeURIComponent(
        token
      )}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as { features?: MapboxFeature[] };
        const features = Array.isArray(data?.features) ? data.features : [];
        if (features.length > 0) {
          for (const f of features) {
            const pTypes = Array.isArray(f.place_type) ? f.place_type : [];
            const text = String(f.text || '').trim();
            if (
              !detectedNeighborhood &&
              (pTypes.includes('neighborhood') || pTypes.includes('locality'))
            ) {
              detectedNeighborhood = text;
            }
            if (!detectedCity && pTypes.includes('place')) {
              detectedCity = text;
            }
            if (!detectedState && pTypes.includes('region')) {
              detectedState = text;
            }

            if (Array.isArray(f.context)) {
              for (const ctx of f.context) {
                const ctxId = String(ctx.id || '');
                const ctxText = String(ctx.text || '').trim();
                if (
                  !detectedNeighborhood &&
                  (ctxId.startsWith('neighborhood.') || ctxId.startsWith('locality.'))
                ) {
                  detectedNeighborhood = ctxText;
                }
                if (!detectedCity && ctxId.startsWith('place.')) {
                  detectedCity = ctxText;
                }
                if (!detectedState && ctxId.startsWith('region.')) {
                  detectedState = ctxText;
                }
              }
            }
          }
          if (detectedNeighborhood || detectedCity) {
            sourceUsed = 'mapbox';
          }
        }
      }
    } catch {
      // Fall through to BigDataCloud fallback
    }
  }

  // 3. BigDataCloud Reverse Geocoder (extracting administrative neighborhood levels)
  if (!detectedNeighborhood || !detectedCity || detectedNeighborhood.toLowerCase() === detectedCity.toLowerCase()) {
    try {
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${safeLat}&longitude=${safeLng}&localityLanguage=en`
      );
      if (res.ok) {
        const geo = (await res.json()) as {
          principalSubdivision?: string;
          city?: string;
          locality?: string;
          localityInfo?: {
            administrative?: Array<{ name?: string; adminLevel?: number; order?: number }>;
          };
        };
        const rawState = String(geo.principalSubdivision || '').trim();
        const rawCity = String(geo.city || '').trim();
        const rawLocality = String(geo.locality || '').trim();

        if (!detectedState && rawState) detectedState = rawState;
        if (!detectedCity && (rawCity || rawLocality)) {
          detectedCity = rawCity || rawLocality;
        }

        // Look for finest administrative level (e.g., ward / suburb / mandal / neighborhood)
        const adminList = Array.isArray(geo.localityInfo?.administrative)
          ? [...geo.localityInfo!.administrative!]
          : [];
        adminList.sort((a, b) => Number(b.order || b.adminLevel || 0) - Number(a.order || a.adminLevel || 0));

        for (const item of adminList) {
          const name = String(item.name || '')
            .replace(/\b(mandal|tehsil|taluk|ward|circle|zone|district|division|corporation|greater|municipal)\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (
            name &&
            name.length >= 3 &&
            name.toLowerCase() !== (detectedCity || '').toLowerCase() &&
            name.toLowerCase() !== (detectedState || '').toLowerCase() &&
            !/^india$/i.test(name)
          ) {
            if (!detectedNeighborhood || detectedNeighborhood.toLowerCase() === (detectedCity || '').toLowerCase()) {
              detectedNeighborhood = name;
              break;
            }
          }
        }

        if (
          (!detectedNeighborhood || detectedNeighborhood.toLowerCase() === (detectedCity || '').toLowerCase()) &&
          rawLocality &&
          rawLocality.toLowerCase() !== (rawCity || '').toLowerCase()
        ) {
          detectedNeighborhood = rawLocality;
        }
      }
    } catch {
      // Ignore offline error
    }
  }

  const fallbackParts = fallbackStateCity.split('/');
  const resolvedCity =
    detectedCity ||
    detectedNeighborhood ||
    fallbackParts[fallbackParts.length - 1]?.trim() ||
    'Hyderabad';
  const resolvedState =
    detectedState || (fallbackParts.length > 1 ? fallbackParts[0].trim() : 'Telangana');
  const resolvedNeighborhood =
    detectedNeighborhood && detectedNeighborhood.toLowerCase() !== resolvedCity.toLowerCase()
      ? detectedNeighborhood
      : detectedNeighborhood || resolvedCity;
  const stateCityLabel = resolveStateCityLabel(
    resolvedState ? `${resolvedState} / ${resolvedCity}` : resolvedCity,
    resolvedNeighborhood
  );

  return {
    neighborhood: resolvedNeighborhood,
    city: resolvedCity,
    state: resolvedState || stateCityLabel.split('/')[0]?.trim() || resolvedCity,
    stateCityLabel,
    areaLabel: resolvedNeighborhood,
    latitude: safeLat,
    longitude: safeLng,
    source: sourceUsed,
  };
}

/**
 * Full end-to-end GPS + Mapbox City/Locality resolver:
 * 1. Grabs live coordinates via `@capacitor/geolocation` (with browser fallback).
 * 2. Reverse-geocodes via Mapbox v5 to get the exact City, State, and Neighborhood.
 */
export async function acquireLiveUserGpsAndCity(
  fallbackStateCity: string = ''
): Promise<MapboxReverseGeocodeResult | null> {
  const gps = await getCurrentUserGpsCoordinates();
  if (!gps) return null;
  return reverseGeocodeWithMapbox(gps.latitude, gps.longitude, fallbackStateCity);
}

/**
 * Searches venues, cafes, gyms, and neighborhoods via Mapbox Geocoding v5 API
 * (`mapbox.places/{query}.json`) with optional proximity bias.
 */
export async function searchPlacesWithMapbox(
  query: string,
  proximity?: { lat: number; lng: number }
): Promise<MapboxPlaceSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2 || !isMapboxConfigured) {
    return [];
  }

  try {
    const proximityParam =
      proximity && Number.isFinite(proximity.lat) && Number.isFinite(proximity.lng)
        ? `&proximity=${encodeURIComponent(`${proximity.lng},${proximity.lat}`)}`
        : '';
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
      trimmed
    )}.json?types=poi,address,neighborhood,locality,place&limit=6&language=en${proximityParam}&access_token=${encodeURIComponent(
      MAPBOX_ACCESS_TOKEN
    )}`;

    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: MapboxFeature[] };
    const features = Array.isArray(data?.features) ? data.features : [];

    return features
      .filter((f) => Array.isArray(f.center) && f.center.length >= 2)
      .map((f) => {
        const lng = Number(f.center![0]);
        const lat = Number(f.center![1]);
        const name = String(f.text || f.place_name || 'Selected Venue').trim();
        const address = String(f.place_name || name).trim();
        const mapUri = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${lat},${lng}`
        )}`;
        return {
          name,
          address,
          mapUri,
          lat,
          lng,
        };
      });
  } catch {
    return [];
  }
}

/**
 * Generates a sleek 2D Dark Radar static map URL via Mapbox Static Images API (`mapbox/dark-v11`).
 */
export function getMapboxDarkRadarStaticUrl(
  lat: number,
  lng: number,
  zoom: number = 13,
  width: number = 640,
  height: number = 340
): string | null {
  if (!isMapboxConfigured) return null;
  const safeLat = Number(lat.toFixed(5));
  const safeLng = Number(lng.toFixed(5));
  return `https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/${safeLng},${safeLat},${zoom},0,0/${width}x${height}@2x?attribution=false&logo=false&access_token=${encodeURIComponent(
    MAPBOX_ACCESS_TOKEN
  )}`;
}
