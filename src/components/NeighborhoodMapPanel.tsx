import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  useMapsLibrary,
  useMap,
} from '@vis.gl/react-google-maps';
import { MapPin, Navigation, Search, ExternalLink, X, Zap } from 'lucide-react';
import { BroadcastItem, UserProfile } from '../types';
import { extractCoordinatesFromMapUri } from '../utils/proximityRanker';
import {
  MAPBOX_ACCESS_TOKEN,
  acquireLiveUserGpsAndCity,
  searchPlacesWithMapbox,
  type MapboxPlaceSearchResult,
} from '../utils/mapboxService';

export { MAPBOX_ACCESS_TOKEN };

/**
 * Environment configuration:
 * Reads the Google Maps Platform API key from `import.meta.env.VITE_GOOGLE_MAPS_API_KEY`
 * and exposes the configured Mapbox token from `import.meta.env.VITE_MAPBOX_ACCESS_TOKEN`.
 */
export const GOOGLE_MAPS_API_KEY: string = String(
  (typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY) ||
    (typeof process !== 'undefined' && process.env && process.env.VITE_GOOGLE_MAPS_API_KEY) ||
    ''
).trim();

/**
 * Custom Google Maps JSON style for a sleek, minimalistic 2D dark radar:
 * - Hides all street labels, text, and icons
 * - Hides all POIs, landmarks, and 3D man-made buildings
 * - Hides all transit lines and stations
 * - Uses deep obsidian/radar-navy geometry with subtle road vectors
 */
export const DARK_RADAR_MAP_STYLES: google.maps.MapTypeStyle[] = [
  {
    featureType: 'all',
    elementType: 'labels',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'all',
    elementType: 'labels.text',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'all',
    elementType: 'labels.icon',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'landscape',
    elementType: 'geometry',
    stylers: [{ color: '#070B14' }],
  },
  {
    featureType: 'landscape.man_made',
    elementType: 'all',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'poi',
    elementType: 'all',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'transit',
    elementType: 'all',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'administrative',
    elementType: 'all',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'road',
    elementType: 'labels',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#16233B' }, { weight: 1.1 }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#111C30' }, { weight: 0.9 }],
  },
  {
    featureType: 'road.local',
    elementType: 'geometry',
    stylers: [{ color: '#0D1526' }, { weight: 0.6 }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#04070D' }],
  },
];

const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  hyderabad: { lat: 17.4401, lng: 78.3489 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  pune: { lat: 18.5204, lng: 73.8567 },
  delhi: { lat: 28.6139, lng: 77.209 },
  gurugram: { lat: 28.4595, lng: 77.0266 },
  noida: { lat: 28.5355, lng: 77.391 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  indore: { lat: 22.7196, lng: 75.8577 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
};

export function resolveCityCenter(stateCity: string): { lat: number; lng: number } {
  const lower = (stateCity || '').toLowerCase();
  for (const [key, coords] of Object.entries(CITY_CENTERS)) {
    if (lower.includes(key)) {
      return coords;
    }
  }
  return CITY_CENTERS.hyderabad;
}

function checkAndDispatchQuotaError(err: unknown) {
  const msg = String((err as Error)?.message || err || '');
  if (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('OverQuotaMapError')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export interface PlaceSelectionResult {
  name: string;
  address: string;
  mapUri: string;
  lat: number;
  lng: number;
}

interface PlacesAutocompleteSearchProps {
  placeholder?: string;
  onSelectPlace: (place: PlaceSelectionResult) => void;
}

/**
 * Modern Places API (New) Autocomplete using AutocompleteSuggestion.fetchAutocompleteSuggestions
 * and place.fetchFields with AutocompleteSessionToken.
 * Reference: https://developers.google.com/maps/documentation/javascript/place-autocomplete-data?utm_campaign=gmp_mcp_codeassist_v1_aistudio
 */
export const PlacesAutocompleteSearch: React.FC<PlacesAutocompleteSearchProps> = ({
  placeholder = 'Search Google Maps for cafes, gyms, or courts...',
  onSelectPlace,
}) => {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [mapboxSuggestions, setMapboxSuggestions] = useState<MapboxPlaceSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const trimmed = inputValue.trim();
    if (!trimmed || trimmed.length < 2) {
      setSuggestions([]);
      setMapboxSuggestions([]);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const timer = setTimeout(async () => {
      if (placesLib) {
        try {
          const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
          if (!sessionTokenRef.current) {
            sessionTokenRef.current = new AutocompleteSessionToken();
          }
          const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: trimmed,
            sessionToken: sessionTokenRef.current || undefined,
          });
          if (cancelled) return;
          const gmpResults = res?.suggestions || [];
          if (gmpResults.length > 0) {
            setSuggestions(gmpResults);
            setMapboxSuggestions([]);
            setIsLoading(false);
            return;
          }
        } catch (err) {
          if (cancelled) return;
          checkAndDispatchQuotaError(err);
        }
      }

      // Fallback / supplement with Mapbox Geocoding v5 Places API
      const mbxResults = await searchPlacesWithMapbox(trimmed);
      if (cancelled) return;
      setSuggestions([]);
      setMapboxSuggestions(mbxResults);
      setIsLoading(false);
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [placesLib, inputValue]);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'googleMapsURI'],
        });

        const lat = place.location?.lat() ?? 17.4401;
        const lng = place.location?.lng() ?? 78.3489;
        const name =
          place.displayName ||
          suggestion.placePrediction.mainText?.text ||
          suggestion.placePrediction.text?.text ||
          'Selected Venue';
        const address = place.formattedAddress || name;
        const mapUri =
          place.googleMapsURI ||
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            `${name} ${address}`.trim()
          )}`;

        setInputValue('');
        setSuggestions([]);
        setMapboxSuggestions([]);
        sessionTokenRef.current = null;

        onSelectPlace({
          name,
          address,
          mapUri,
          lat,
          lng,
        });
      } catch (err) {
        checkAndDispatchQuotaError(err);
      }
    },
    [placesLib, onSelectPlace]
  );

  const handleSelectMapboxSuggestion = useCallback(
    (item: MapboxPlaceSearchResult) => {
      setInputValue('');
      setSuggestions([]);
      setMapboxSuggestions([]);
      onSelectPlace(item);
    },
    [onSelectPlace]
  );

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-black/60 absolute left-3.5 pointer-events-none stroke-[2.5]" />
        <input
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="w-full neo-input rounded-xl pl-10 pr-8 py-2 text-xs sm:text-sm font-bold text-black placeholder:text-black/50"
        />
        {inputValue && (
          <button
            type="button"
            onClick={() => {
              setInputValue('');
              setSuggestions([]);
              setMapboxSuggestions([]);
            }}
            className="absolute right-2.5 p-1 text-black/60 hover:text-black cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isLoading && (
        <div className="mt-1 px-3 py-1.5 rounded-xl bg-white border-2 border-black text-[11px] font-bold text-black/70">
          Searching Places...
        </div>
      )}

      {(suggestions.length > 0 || mapboxSuggestions.length > 0) && (
        <ul className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-[#FFF9E6] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] rounded-2xl max-h-56 overflow-y-auto divide-y divide-black/15">
          {suggestions.map((s, idx) => {
            const label = s.placePrediction?.text?.text || 'Place';
            return (
              <li key={`gmp-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handleSelectSuggestion(s)}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FFB800] transition-colors flex items-start gap-2 cursor-pointer"
                >
                  <MapPin className="w-4 h-4 text-[#FF5500] shrink-0 mt-0.5 stroke-[2.5]" />
                  <span className="text-xs sm:text-sm font-bold text-black leading-snug">
                    {label}
                  </span>
                </button>
              </li>
            );
          })}
          {mapboxSuggestions.map((item, idx) => (
            <li key={`mbx-${idx}`}>
              <button
                type="button"
                onClick={() => handleSelectMapboxSuggestion(item)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-[#FFB800] transition-colors flex items-start gap-2 cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-[#0052FF] shrink-0 mt-0.5 stroke-[2.5]" />
                <span className="text-xs sm:text-sm font-bold text-black leading-snug">
                  {item.address}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/**
 * Google Maps OverlayView React Portal component:
 * Allows rendering arbitrary HTML/Tailwind elements with CSS animations onto
 * the `overlayMouseTarget` pane of a Google Map.
 */
export interface RadarOverlayViewProps {
  position: { lat: number; lng: number };
  zIndex?: number;
  children: React.ReactNode;
}

export const RadarOverlayView: React.FC<RadarOverlayViewProps> = ({
  position,
  zIndex = 10,
  children,
}) => {
  const map = useMap();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<google.maps.OverlayView | null>(null);
  const positionRef = useRef(position);
  positionRef.current = position;

  if (!containerRef.current && typeof document !== 'undefined') {
    const div = document.createElement('div');
    div.style.position = 'absolute';
    div.style.transform = 'translate(-50%, -50%)';
    div.style.zIndex = String(zIndex);
    containerRef.current = div;
  }

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.OverlayView) return;

    class CustomRadarOverlay extends google.maps.OverlayView {
      onAdd() {
        const panes = this.getPanes();
        if (panes?.overlayMouseTarget && containerRef.current) {
          panes.overlayMouseTarget.appendChild(containerRef.current);
        }
      }
      draw() {
        const projection = this.getProjection();
        if (!projection || !containerRef.current) return;
        const point = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(positionRef.current.lat, positionRef.current.lng)
        );
        if (point) {
          containerRef.current.style.left = `${point.x}px`;
          containerRef.current.style.top = `${point.y}px`;
        }
      }
      onRemove() {
        if (containerRef.current?.parentNode) {
          containerRef.current.parentNode.removeChild(containerRef.current);
        }
      }
    }

    const instance = new CustomRadarOverlay();
    instance.setMap(map);
    overlayRef.current = instance;

    return () => {
      instance.setMap(null);
      overlayRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.style.zIndex = String(zIndex);
    }
    overlayRef.current?.draw();
  }, [position.lat, position.lng, zIndex]);

  if (!containerRef.current) return null;
  return createPortal(children, containerRef.current);
};

interface MapRadarStyleAndCameraControllerProps {
  targetCenter: { lat: number; lng: number } | null;
}

/**
 * Enforces flat 2D radar view (tilt = 0, heading = 0, no 3D buildings) and
 * registers the sleek `DARK_RADAR_MAP_STYLES` StyledMapType so all labels,
 * POIs, landmarks, and transit lines are hidden.
 */
const MapRadarStyleAndCameraController: React.FC<MapRadarStyleAndCameraControllerProps> = ({
  targetCenter,
}) => {
  const map = useMap();

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    try {
      // Lock map to flat 2D radar perspective (disable tilt & rotation)
      map.setTilt(0);
      map.setHeading(0);

      // Register custom dark radar StyledMapType so JSON styles apply cleanly
      if (google.maps.StyledMapType && !map.mapTypes.get('dark_radar')) {
        const darkRadarMapType = new google.maps.StyledMapType(DARK_RADAR_MAP_STYLES, {
          name: 'Dark Radar',
        });
        map.mapTypes.set('dark_radar', darkRadarMapType);
      }
      if (map.mapTypes.get('dark_radar')) {
        map.setMapTypeId('dark_radar');
      }
    } catch {
      // Ignore if StyledMapType is unsupported in current environment
    }
  }, [map]);

  useEffect(() => {
    if (map && targetCenter) {
      map.panTo(targetCenter);
      if (map.getTilt() !== 0) {
        map.setTilt(0);
      }
    }
  }, [map, targetCenter]);

  return null;
};

/**
 * Custom HTML/Tailwind User Avatar Marker with radar ping animation
 */
export interface UserRadarMarkerProps {
  position: { lat: number; lng: number };
  label: string;
  initials: string;
  auraColor?: string;
  isCurrentUser?: boolean;
  onClick?: () => void;
}

export const UserRadarMarker: React.FC<UserRadarMarkerProps> = ({
  position,
  label,
  initials,
  auraColor = '#0052FF',
  isCurrentUser = false,
  onClick,
}) => {
  return (
    <AdvancedMarker
      position={position}
      title={label}
      zIndex={isCurrentUser ? 40 : 25}
      onClick={onClick}
    >
      <div className="relative flex flex-col items-center group cursor-pointer select-none">
        {/* Continuous CSS Radar Ping Ring */}
        <span
          className={`absolute -inset-2 rounded-full animate-ping opacity-60 ${
            isCurrentUser ? 'bg-[#88FF22]' : 'bg-[#0052FF]'
          }`}
        />
        <span
          className={`absolute -inset-1 rounded-full animate-pulse opacity-40 ${
            isCurrentUser ? 'bg-[#88FF22]' : 'bg-[#0052FF]'
          }`}
        />

        {/* Avatar Circle */}
        <div
          className="relative w-9 h-9 rounded-full border-2 border-black shadow-[2px_2px_0px_#000000] flex items-center justify-center font-condensed font-black text-xs uppercase text-white transition-transform duration-150 group-hover:scale-110"
          style={{ backgroundColor: isCurrentUser ? '#0052FF' : auraColor }}
        >
          <span>{initials.slice(0, 2).toUpperCase()}</span>
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-[1.5px] border-black ${
              isCurrentUser ? 'bg-[#88FF22]' : 'bg-[#FFB800]'
            }`}
          />
        </div>

        {/* Minimal Label Chip */}
        <span
          className={`mt-1 px-2 py-0.5 rounded-full border-[1.5px] border-black shadow-[1.5px_1.5px_0px_#000000] font-condensed font-black text-[10px] uppercase leading-none whitespace-nowrap ${
            isCurrentUser ? 'bg-[#88FF22] text-black' : 'bg-[#FFF9E6] text-black'
          }`}
        >
          {label}
        </span>
      </div>
    </AdvancedMarker>
  );
};

/**
 * Custom HTML/Tailwind Broadcast Beacon Marker with pulsing radar animations
 */
export interface BroadcastBeaconMarkerProps {
  broadcast: BroadcastItem;
  position: { lat: number; lng: number };
  isActive: boolean;
  onClick: () => void;
}

export const BroadcastBeaconMarker: React.FC<BroadcastBeaconMarkerProps> = ({
  broadcast,
  position,
  isActive,
  onClick,
}) => {
  const isWithin5Km = broadcast.distanceKm <= 5.0;
  const beaconBg =
    broadcast.audience_filter === 'girls_only'
      ? '#FF4081'
      : broadcast.audience_filter === 'boys_only'
      ? '#0052FF'
      : '#FF5500';

  return (
    <AdvancedMarker
      position={position}
      title={`${broadcast.title} @ ${broadcast.venue}`}
      zIndex={isActive ? 50 : isWithin5Km ? 35 : 20}
      onClick={onClick}
    >
      <button
        type="button"
        onClick={onClick}
        className="relative flex flex-col items-center group cursor-pointer select-none bg-transparent border-0 p-0 focus:outline-none"
      >
        {/* Outer Animated Beacon Radar Wave */}
        <span
          className="absolute -inset-2.5 rounded-full animate-ping opacity-55"
          style={{ backgroundColor: beaconBg }}
        />
        {isWithin5Km && (
          <span className="absolute -inset-4 rounded-full border border-[#FF5500]/60 animate-pulse pointer-events-none" />
        )}

        {/* Core Custom HTML/Tailwind Beacon Pill */}
        <div
          className={`relative px-2.5 py-1 rounded-full border-2 border-black shadow-[2.5px_2.5px_0px_#000000] flex items-center gap-1 transition-transform duration-150 group-hover:scale-110 ${
            isActive ? 'ring-2 ring-[#88FF22] scale-110' : ''
          }`}
          style={{ backgroundColor: beaconBg }}
        >
          <Zap className="w-3 h-3 text-white fill-white shrink-0 animate-pulse" />
          <span className="font-condensed font-black text-[11px] uppercase text-white leading-none whitespace-nowrap">
            {broadcast.category.slice(0, 10)}
          </span>
          <span className="px-1 py-0.2 rounded-full bg-black/80 text-[#88FF22] font-mono-num text-[9px] font-bold leading-none">
            {broadcast.distanceKm.toFixed(1)}km
          </span>
        </div>
      </button>
    </AdvancedMarker>
  );
};

interface NeighborhoodMapPanelProps {
  selectedStateCity: string;
  selectedArea: string;
  broadcasts: BroadcastItem[];
  currentUser?: Pick<
    UserProfile,
    'id' | 'fullName' | 'handle' | 'auraColor' | 'latitude' | 'longitude'
  >;
  onSelectAreaFromMap?: (
    areaLabel: string,
    coords?: { latitude: number; longitude: number },
    stateCityLabel?: string
  ) => void;
  onOpenBroadcastChat?: (chatRoomId: string) => void;
}

export const NeighborhoodMapPanel: React.FC<NeighborhoodMapPanelProps> = ({
  selectedStateCity,
  selectedArea,
  broadcasts,
  currentUser,
  onSelectAreaFromMap,
}) => {
  const baseCenter =
    typeof currentUser?.latitude === 'number' &&
    typeof currentUser?.longitude === 'number' &&
    Number.isFinite(currentUser.latitude) &&
    Number.isFinite(currentUser.longitude)
      ? { lat: currentUser.latitude, lng: currentUser.longitude }
      : resolveCityCenter(selectedStateCity);
  const [cameraCenter, setCameraCenter] = useState<{ lat: number; lng: number }>(baseCenter);
  const [selectedPlacePin, setSelectedPlacePin] = useState<PlaceSelectionResult | null>(null);
  const [activeBroadcastId, setActiveBroadcastId] = useState<string | null>(null);

  useEffect(() => {
    if (
      typeof currentUser?.latitude === 'number' &&
      typeof currentUser?.longitude === 'number' &&
      Number.isFinite(currentUser.latitude) &&
      Number.isFinite(currentUser.longitude)
    ) {
      setCameraCenter({ lat: currentUser.latitude, lng: currentUser.longitude });
    } else {
      setCameraCenter(resolveCityCenter(selectedStateCity));
    }
  }, [selectedStateCity, currentUser?.latitude, currentUser?.longitude]);

  const handleLocateMe = async () => {
    try {
      const resolved = await acquireLiveUserGpsAndCity(selectedStateCity);
      if (resolved) {
        setCameraCenter({
          lat: resolved.latitude,
          lng: resolved.longitude,
        });
        if (onSelectAreaFromMap) {
          onSelectAreaFromMap(
            resolved.areaLabel,
            { latitude: resolved.latitude, longitude: resolved.longitude },
            resolved.stateCityLabel
          );
        }
      }
    } catch {
      // Ignore geolocation denial
    }
  };

  const resolveBroadcastCoordinates = useCallback(
    (b: BroadcastItem, idx: number): { lat: number; lng: number } => {
      if (
        typeof b.venueLat === 'number' &&
        typeof b.venueLng === 'number' &&
        !Number.isNaN(b.venueLat) &&
        !Number.isNaN(b.venueLng)
      ) {
        return { lat: b.venueLat, lng: b.venueLng };
      }
      const uriCoords = extractCoordinatesFromMapUri(b.venueMapUri);
      if (uriCoords) {
        return uriCoords;
      }
      const angle = (idx * 137.5 * Math.PI) / 180;
      const radiusDeg = 0.008 * ((idx % 3) + 1);
      return {
        lat: baseCenter.lat + Math.cos(angle) * radiusDeg,
        lng: baseCenter.lng + Math.sin(angle) * radiusDeg,
      };
    },
    [baseCenter.lat, baseCenter.lng]
  );

  const activeBroadcast = broadcasts.find((b) => b.id === activeBroadcastId) || null;
  const activeBroadcastIndex = broadcasts.findIndex((b) => b.id === activeBroadcastId);
  const activeBroadcastPos =
    activeBroadcast && activeBroadcastIndex >= 0
      ? resolveBroadcastCoordinates(activeBroadcast, activeBroadcastIndex)
      : baseCenter;

  const userInitials = String(currentUser?.fullName || currentUser?.handle || 'YOU')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="neo-card rounded-[24px] p-4 space-y-3 bg-[#FFF9E6]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full bg-[#FF5500] border-[1.5px] border-black font-condensed font-black text-xs uppercase text-black">
            LIVE 5KM RADAR
          </span>
          <span className="text-xs sm:text-sm font-extrabold text-black truncate">
            {selectedArea} ({selectedStateCity})
          </span>
        </div>

        <button
          type="button"
          onClick={handleLocateMe}
          className="px-3 py-1 rounded-full bg-white hover:bg-[#FFB800] border-2 border-black shadow-[2px_2px_0px_#000] text-xs font-extrabold text-black flex items-center gap-1 cursor-pointer"
        >
          <Navigation className="w-3.5 h-3.5 text-[#0052FF]" />
          <span>Center on GPS</span>
        </button>
      </div>

      <PlacesAutocompleteSearch
        placeholder="Search any cafe, gym, or court on Google Maps..."
        onSelectPlace={(place) => {
          setSelectedPlacePin(place);
          setCameraCenter({ lat: place.lat, lng: place.lng });
          if (onSelectAreaFromMap) {
            onSelectAreaFromMap(place.name);
          }
        }}
      />

      <div className="w-full h-[300px] sm:h-[340px] rounded-2xl overflow-hidden border-[2.5px] border-black shadow-[3px_3px_0px_#000000] relative bg-[#070B14]">
        {/* Subtle 2D Concentric Radar Rings Overlay (non-interactive) */}
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden">
          <div className="w-36 h-36 rounded-full border border-[#0052FF]/25" />
          <div className="absolute w-64 h-64 rounded-full border border-[#88FF22]/20" />
          <div className="absolute w-96 h-96 rounded-full border border-[#FF5500]/15" />
        </div>

        <GoogleMap
          mapId="DEMO_MAP_ID"
          colorScheme="DARK"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={baseCenter}
          defaultZoom={13}
          tilt={0}
          heading={0}
          gestureHandling="greedy"
          disableDefaultUI={true}
          clickableIcons={false}
          rotateControl={false}
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          className="w-full h-full"
        >
          <MapRadarStyleAndCameraController targetCenter={cameraCenter} />

          {/* Current User Avatar Radar Marker */}
          <UserRadarMarker
            position={cameraCenter}
            label="YOU • 5KM HUB"
            initials={userInitials}
            auraColor={currentUser?.auraColor || '#0052FF'}
            isCurrentUser={true}
          />

          {/* Selected Place from Autocomplete (Custom HTML/Tailwind Beacon) */}
          {selectedPlacePin && (
            <AdvancedMarker
              position={{ lat: selectedPlacePin.lat, lng: selectedPlacePin.lng }}
              title={selectedPlacePin.name}
              zIndex={45}
            >
              <div className="relative flex flex-col items-center select-none">
                <span className="absolute -inset-2 rounded-full bg-[#88FF22] animate-ping opacity-60" />
                <div className="relative px-2.5 py-1 rounded-full bg-[#88FF22] border-2 border-black shadow-[2px_2px_0px_#000000] flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-black stroke-[2.8]" />
                  <span className="font-condensed font-black text-[10px] uppercase text-black whitespace-nowrap">
                    {selectedPlacePin.name.slice(0, 16)}
                  </span>
                </div>
              </div>
            </AdvancedMarker>
          )}

          {/* Broadcast Beacons & Host User Avatars around radar */}
          {broadcasts.map((b, idx) => {
            const pos = resolveBroadcastCoordinates(b, idx);
            return (
              <BroadcastBeaconMarker
                key={b.id}
                broadcast={b}
                position={pos}
                isActive={activeBroadcastId === b.id}
                onClick={() => setActiveBroadcastId(b.id)}
              />
            );
          })}

          {activeBroadcast && (
            <InfoWindow
              position={activeBroadcastPos}
              onCloseClick={() => setActiveBroadcastId(null)}
              maxWidth={240}
            >
              <div className="text-black space-y-1 p-1">
                <div className="font-condensed font-black text-sm uppercase">
                  {activeBroadcast.title}
                </div>
                <div className="text-xs font-semibold text-black/80">
                  {activeBroadcast.venue} • {activeBroadcast.scheduledTime}
                </div>
                <div className="text-[11px] font-bold text-black/70">
                  Host: {activeBroadcast.hostName} • {activeBroadcast.distanceKm.toFixed(1)} km
                </div>
                {activeBroadcast.venueMapUri && (
                  <a
                    href={activeBroadcast.venueMapUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#0052FF] underline"
                  >
                    <span>Open in Google Maps</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </div>

      {selectedPlacePin && (
        <div className="p-2.5 rounded-xl bg-white border-2 border-black flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-black truncate">
              {selectedPlacePin.name}
            </div>
            <div className="text-[11px] font-semibold text-black/70 truncate">
              {selectedPlacePin.address}
            </div>
          </div>
          <a
            href={selectedPlacePin.mapUri}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1 rounded-lg bg-[#0052FF] text-white border border-black font-condensed font-bold text-xs uppercase flex items-center gap-1 shrink-0"
          >
            <span>DIRECTIONS</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
};
