import React, { useState, useEffect } from 'react';
import {
  MapPin,
  Plus,
  Search,
  Zap,
  ChevronDown,
  X,
  ExternalLink,
  Flame,
  MessageCircle,
  Clock,
  Check,
  Share2,
  Users,
  Pin,
} from 'lucide-react';
import {
  BroadcastAudienceFilter,
  BroadcastItem,
  BroadcastJoinRequest,
  SocialPersonProfile,
  UserProfile,
} from '../types';
import { INDIAN_STATES_AND_CITIES } from '../data/indianLocations';
import { triggerHaptic, triggerProximityStatusHaptic } from '../utils/haptics';
import { sortBroadcastsByProximityPriority } from '../utils/proximityRanker';
import { acquireLiveUserGpsAndCity } from '../utils/mapboxService';
import {
  fetchSocialPeopleDirectory,
  getOrCreateConversationInSupabase,
  joinBroadcastAndRequestInSupabase,
  subscribeToSocialAndMessagesRealtime,
} from '../supabaseClient';
import { RelationshipActionBar } from '../utils/useRelationship';

interface ExploreFeedViewProps {
  user: UserProfile;
  broadcasts: BroadcastItem[];
  selectedStateCity: string;
  selectedArea: string;
  onChangeLocation: (
    stateCity: string,
    areaLabel: string,
    coords?: { latitude: number; longitude: number }
  ) => void;
  onOpenCreateModal: (prefill?: {
    venue?: string;
    venueMapUri?: string;
    category?: string;
  }) => void;
  onJoinBroadcast: (broadcast: BroadcastItem, quickNote?: string) => Promise<void>;
  onHandleIncomingRequest?: (
    broadcastId: string,
    requestId: string,
    action: 'accept' | 'pass'
  ) => Promise<void>;
  onOpenChat: (chatRoomId: string) => void;
  onShowToast?: (msg: string, variant?: 'success' | 'error') => void;
}

const ACTIVITY_PILLS = [
  'All',
  'Watch Parties',
  'Turf & Sports',
  'Cafés',
  'Fitness',
  'Coffee',
  'Tech',
  'Music',
  'Pickleball',
  'Badminton',
  'Board Games',
] as const;

type RadiusFilterOption = 'All' | 'Pinned' | '5 km' | '10 km' | '15+ km';
const RADIUS_OPTIONS: RadiusFilterOption[] = ['All', 'Pinned', '5 km', '10 km', '15+ km'];
const PINNED_BROADCASTS_STORAGE_KEY = 'blindsync_pinned_broadcast_ids_v1';

export const ExploreFeedView: React.FC<ExploreFeedViewProps> = ({
  user,
  broadcasts,
  selectedStateCity,
  selectedArea,
  onChangeLocation,
  onOpenCreateModal,
  onJoinBroadcast,
  onHandleIncomingRequest,
  onOpenChat,
  onShowToast,
}) => {
  const normalizedUserGender = String(user.gender || 'MALE').trim().toLowerCase();
  const isFemaleUser = normalizedUserGender === 'f' || normalizedUserGender === 'female';
  const isMaleUser =
    !isFemaleUser &&
    (normalizedUserGender === 'm' ||
      normalizedUserGender === 'male' ||
      normalizedUserGender !== 'non-binary');

  const defaultGenderTab: BroadcastAudienceFilter = 'all';

  const [selectedAudienceTab, setSelectedAudienceTab] =
    useState<BroadcastAudienceFilter>(defaultGenderTab);

  // Sync default gender tab whenever the logged-in user's gender changes
  useEffect(() => {
    setSelectedAudienceTab((prev) => {
      if (isFemaleUser && prev === 'boys_only') return 'girls_only';
      if (isMaleUser && prev === 'girls_only') return 'boys_only';
      return prev;
    });
  }, [isFemaleUser, isMaleUser]);

  const [selectedActivity, setSelectedActivity] = useState<string>('All');
  const [selectedRadius, setSelectedRadius] = useState<RadiusFilterOption>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [copiedBroadcastId, setCopiedBroadcastId] = useState<string | null>(null);
  const [pinnedBroadcastIds, setPinnedBroadcastIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(PINNED_BROADCASTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });
  const [sharedBroadcastId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search).get('broadcast');
    } catch {
      return null;
    }
  });

  const handleTogglePinBroadcast = (b: BroadcastItem) => {
    triggerHaptic('medium');
    setPinnedBroadcastIds((prev) => {
      const isAlreadyPinned = prev.includes(b.id);
      const next = isAlreadyPinned ? prev.filter((id) => id !== b.id) : [b.id, ...prev];
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(PINNED_BROADCASTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      if (onShowToast) {
        onShowToast(
          isAlreadyPinned
            ? `Unpinned "${b.title}" from your radar top.`
            : `Pinned "${b.title}" to the top of your radar!`,
          'success'
        );
      }
      return next;
    });
  };

  // Live People Search state
  const [peopleSearchInput, setPeopleSearchInput] = useState('');
  const [searchedPeople, setSearchedPeople] = useState<SocialPersonProfile[]>([]);

  useEffect(() => {
    let active = true;
    const loadPeople = async () => {
      const res = await fetchSocialPeopleDirectory(user, broadcasts, peopleSearchInput);
      if (!active) return;
      setSearchedPeople(res.allPeople);
    };
    void loadPeople();
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      void loadPeople();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user, broadcasts, peopleSearchInput]);

  // Quick-Note Sheet State for Participant View [ 🔥 I'M IN ]
  const [quickNoteTarget, setQuickNoteTarget] = useState<BroadcastItem | null>(null);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);

  // Track participant request status per broadcast: 'sent' | 'accepted'
  const [myRequestMap, setMyRequestMap] = useState<Record<string, 'sent' | 'accepted'>>({});

  const handleShareBroadcast = async (b: BroadcastItem) => {
    triggerHaptic('success');
    const origin =
      typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
    const deepLinkUrl = `${origin}?broadcast=${encodeURIComponent(b.id)}`;

    let copiedOk = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(deepLinkUrl);
        copiedOk = true;
      } catch {
        copiedOk = false;
      }
    }

    if (!copiedOk && typeof document !== 'undefined') {
      try {
        const textArea = document.createElement('textarea');
        textArea.value = deepLinkUrl;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        copiedOk = true;
      } catch {
        // ignore fallback copy failure
      }
    }

    setCopiedBroadcastId(b.id);
    setTimeout(() => {
      setCopiedBroadcastId((prev) => (prev === b.id ? null : prev));
    }, 2500);

    if (onShowToast) {
      onShowToast(`Share link copied for "${b.title}"!`, 'success');
    }
  };

  const [pickerState, setPickerState] = useState<string>(
    selectedStateCity.split('/')[0]?.trim() || 'Telangana'
  );
  const [customAreaInput, setCustomAreaInput] = useState('');
  const [gpsDetecting, setGpsDetecting] = useState(false);

  const handleDetectExploreGps = async () => {
    setGpsDetecting(true);
    triggerHaptic('medium');
    try {
      const resolved = await acquireLiveUserGpsAndCity(selectedStateCity);
      if (resolved) {
        onChangeLocation(resolved.stateCityLabel, resolved.areaLabel, {
          latitude: resolved.latitude,
          longitude: resolved.longitude,
        });
        triggerProximityStatusHaptic('hot_5km_entry', 1.2);
        setGpsDetecting(false);
        setShowLocationPicker(false);
        return;
      }
    } catch {
      // fallback below
    }
    setGpsDetecting(false);
    if (onShowToast) {
      onShowToast('Please allow GPS access or select your specific city below.', 'error');
    }
  };

  const matchesActivityTag = (b: BroadcastItem, pill: string): boolean => {
    if (pill === 'All') return true;
    const p = pill.toLowerCase();
    const cat = (b.category || '').toLowerCase();
    const tag = (b.activityTag || '').toLowerCase();
    const title = (b.title || '').toLowerCase();
    const desc = (b.description || '').toLowerCase();

    if (p === 'watch parties') {
      return (
        cat.includes('watch') ||
        cat.includes('movie') ||
        cat.includes('cinema') ||
        title.includes('movie') ||
        title.includes('watch') ||
        title.includes('cinema')
      );
    }
    if (p === 'turf & sports') {
      return (
        cat.includes('turf') ||
        cat.includes('sport') ||
        cat.includes('pickleball') ||
        cat.includes('badminton') ||
        cat.includes('cricket') ||
        cat.includes('football') ||
        title.includes('turf') ||
        title.includes('match')
      );
    }
    if (p === 'cafés' || p === 'coffee') {
      return (
        cat.includes('coffee') ||
        cat.includes('cafe') ||
        cat.includes('café') ||
        cat.includes('bistro') ||
        cat.includes('chai') ||
        tag.includes('coffee') ||
        title.includes('coffee') ||
        title.includes('cafe') ||
        title.includes('bistro')
      );
    }
    if (p === 'tech') {
      return (
        cat.includes('tech') ||
        tag.includes('tech') ||
        title.includes('tech') ||
        title.includes('dev') ||
        desc.includes('tech') ||
        desc.includes('startup')
      );
    }
    if (p === 'music') {
      return (
        cat.includes('music') ||
        tag.includes('music') ||
        title.includes('music') ||
        title.includes('jam') ||
        title.includes('gig') ||
        desc.includes('music')
      );
    }
    return (
      cat.includes(p) ||
      p.includes(cat) ||
      tag.includes(p) ||
      title.includes(p) ||
      desc.includes(p)
    );
  };

  // 1. Active Expiry Query Filter & Mutual Gender Isolation
  const nowDate = new Date();
  const activeIsolatedBroadcasts = broadcasts.filter((b) => {
    if (b.completed) return false;
    if (b.status && b.status !== 'active') return false;
    if (b.expires_at && new Date(b.expires_at) <= nowDate) return false;

    const itemAudience: BroadcastAudienceFilter = b.audience_filter || 'all';
    if (isMaleUser && itemAudience === 'girls_only') return false;
    if (isFemaleUser && itemAudience === 'boys_only') return false;

    if (selectedAudienceTab === 'all') return true;
    return itemAudience === selectedAudienceTab;
  });

  // 2. Sort broadcasts by user-pinned first, then proximity priority (<= 5km radius auto-pinned first)
  const proximityRankedBroadcasts = [...sortBroadcastsByProximityPriority(
    activeIsolatedBroadcasts,
    {
      stateCity: selectedStateCity,
      area: selectedArea,
      user,
    }
  )].sort((a, b) => {
    const aUserPinned = pinnedBroadcastIds.includes(a.id) ? 1 : 0;
    const bUserPinned = pinnedBroadcastIds.includes(b.id) ? 1 : 0;
    if (aUserPinned !== bUserPinned) return bUserPinned - aUserPinned;
    return 0;
  });

  // 3. Dynamic Filtering Logic: All | Pinned | 5 km | 10 km | 15+ km AND selectedActivity AND searchQuery
  const filteredBroadcasts = proximityRankedBroadcasts.filter((b) => {
    const isPinnedNearbyOrManual =
      pinnedBroadcastIds.includes(b.id) || b.distanceKm <= 5;
    let withinRadius = true;
    if (selectedRadius === 'Pinned') {
      withinRadius = isPinnedNearbyOrManual;
    } else if (selectedRadius === '5 km') {
      withinRadius = b.distanceKm <= 5;
    } else if (selectedRadius === '10 km') {
      withinRadius = b.distanceKm <= 10;
    } else if (selectedRadius === '15+ km') {
      withinRadius = b.distanceKm > 10;
    }

    const matchActivity = matchesActivityTag(b, selectedActivity);
    const matchSearch =
      !searchQuery.trim() ||
      b.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.description || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.venue.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.hostName.toLowerCase().includes(searchQuery.toLowerCase());
    return withinRadius && matchActivity && matchSearch;
  });

  const handleTapImIn = async (b: BroadcastItem) => {
    if (myRequestMap[b.id]) return;
    triggerHaptic('medium');
    setMyRequestMap((prev) => ({ ...prev, [b.id]: 'sent' }));
    const defaultNote = `Hey ${b.hostName}! Count me in for ${b.title}.`;
    try {
      await joinBroadcastAndRequestInSupabase(b, user, defaultNote);
      await onJoinBroadcast(b, defaultNote);
    } catch {
      // keep optimistic Requested state
    }
  };

  const handleMessageBroadcastHost = async (b: BroadcastItem) => {
    triggerHaptic('medium');
    const convId = await getOrCreateConversationInSupabase(b.hostId, user.id, {
      otherUserName: b.hostName,
      otherUserHandle: b.hostHandle,
      otherUserAura: b.hostAura,
      sourceBroadcastId: b.id,
      sourceBroadcastTitle: b.title,
      sourceBroadcastVenue: b.venue,
      sourceBroadcastTime: b.scheduledTime,
      eventBadge: b.category,
    });
    onOpenChat(convId);
  };

  const handleSubmitQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNoteTarget) return;
    const noteToSend =
      quickNoteText.trim() || `Hey ${quickNoteTarget.hostName}! Count me in for ${quickNoteTarget.title}.`;
    setSendingRequest(true);
    try {
      setMyRequestMap((prev) => ({ ...prev, [quickNoteTarget.id]: 'sent' }));
      await joinBroadcastAndRequestInSupabase(quickNoteTarget, user, noteToSend);
      await onJoinBroadcast(quickNoteTarget, noteToSend);
      setQuickNoteTarget(null);
      setQuickNoteText('');
    } finally {
      setSendingRequest(false);
    }
  };

  const activeStateObj =
    INDIAN_STATES_AND_CITIES.find((s) => s.state === pickerState) ||
    INDIAN_STATES_AND_CITIES[0];

  return (
    <div className="space-y-3.5">
      {/* 1. Top Bar: City/Area Search Pill + [+ Broadcast] Button */}
      <div className="flex items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => setShowLocationPicker(true)}
          className="flex items-center gap-2 bg-[#FFF9E6] hover:bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] rounded-full px-4 py-2 min-h-[44px] cursor-pointer transition-colors max-w-[65%]"
        >
          <MapPin className="w-4 h-4 text-[#FF5500] stroke-[2.8] shrink-0" />
          <span className="font-bold text-xs sm:text-sm text-black truncate">
            {selectedArea || 'Nearby Place to All • Good Cafe/Bistro'}
          </span>
          <ChevronDown className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
        </button>

        <button
          type="button"
          onClick={() => onOpenCreateModal()}
          className="min-h-[44px] neo-btn-orange rounded-full px-5 py-2 font-bold text-sm sm:text-base text-black flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>Broadcast</span>
        </button>
      </div>

      {/* 1.5 DYNAMIC GENDER TABS ON RADAR */}
      {(isMaleUser || isFemaleUser) && (
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 bg-[#FFF9E6] border-[2.5px] border-black shadow-[3px_3px_0px_#000000] rounded-full p-1">
            <button
              type="button"
              onClick={() => {
                setSelectedAudienceTab('all');
                triggerHaptic('light');
              }}
              className={`px-4 py-1.5 rounded-full font-condensed font-black text-xs sm:text-sm uppercase transition-colors cursor-pointer whitespace-nowrap ${
                selectedAudienceTab === 'all'
                  ? 'bg-[#FFB800] text-black border border-black'
                  : 'text-black/80 hover:bg-black/5'
              }`}
            >
              All Broadcasts
            </button>
            {isMaleUser ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedAudienceTab('boys_only');
                  triggerHaptic('light');
                }}
                className={`px-4 py-1.5 rounded-full font-condensed font-black text-xs sm:text-sm uppercase flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  selectedAudienceTab === 'boys_only'
                    ? 'bg-[#FF5500] text-black border border-black'
                    : 'text-black/80 hover:bg-black/5'
                }`}
              >
                <Users className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Boys Only</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSelectedAudienceTab('girls_only');
                  triggerHaptic('light');
                }}
                className={`px-4 py-1.5 rounded-full font-condensed font-black text-xs sm:text-sm uppercase flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  selectedAudienceTab === 'girls_only'
                    ? 'bg-[#FF5500] text-black border border-black'
                    : 'text-black/80 hover:bg-black/5'
                }`}
              >
                <Users className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Girls Only</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. COMPACT SEGMENTED DISTANCE FILTER: All | 5 km | 10 km | 15+ km */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 bg-[#FFF9E6] border-2 border-black shadow-[2px_2px_0px_#000] rounded-full p-1">
          {RADIUS_OPTIONS.map((opt) => {
            const active = selectedRadius === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setSelectedRadius(opt);
                  if (opt === '5 km') {
                    triggerProximityStatusHaptic('hot_5km_entry', 2.0);
                  } else if (opt === '10 km' || opt === 'All') {
                    triggerProximityStatusHaptic('proximity_shift', 7.0);
                  } else {
                    triggerProximityStatusHaptic('outer_zone', 15.0);
                  }
                }}
                className={`px-3 py-1 rounded-full font-condensed font-black text-xs sm:text-sm uppercase transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#FF5500] text-black border border-black'
                    : 'text-black/80 hover:bg-black/5'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>

        {(selectedActivity !== 'All' || selectedRadius !== 'All') && (
          <button
            type="button"
            onClick={() => {
              setSelectedActivity('All');
              setSelectedRadius('All');
            }}
            className="text-xs font-extrabold underline text-[#FFB800] cursor-pointer shrink-0"
          >
            Reset
          </button>
        )}
      </div>

      {/* 3. STATIC HORIZONTAL ACTIVITY FILTERING PILLS (All, Watch Parties, Turf & Sports, Cafés, Fitness...) */}
      <div className="flex items-center gap-2 overflow-x-auto py-1 no-scrollbar select-none">
        <button
          type="button"
          onClick={() => setShowSearchInput(!showSearchInput)}
          className={`min-h-[38px] px-4 py-1.5 rounded-full font-bold text-sm border-2 border-black shadow-[2px_2px_0px_#000] shrink-0 cursor-pointer flex items-center gap-1.5 transition-colors ${
            showSearchInput
              ? 'bg-[#FFB800] text-black'
              : 'bg-[#FFF9E6] text-black hover:bg-white'
          }`}
        >
          <Search className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Search</span>
        </button>

        {ACTIVITY_PILLS.map((pill) => {
          const active = selectedActivity === pill;
          return (
            <button
              key={pill}
              type="button"
              onClick={() => setSelectedActivity(pill)}
              className={`min-h-[38px] px-4 py-1.5 rounded-full font-bold text-sm border-2 border-black shadow-[2px_2px_0px_#000] shrink-0 cursor-pointer whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#FF5500] text-black font-extrabold'
                  : 'bg-[#FFF9E6] text-black hover:bg-white'
              }`}
            >
              {pill}
            </button>
          );
        })}
      </div>

      {/* Collapsible Broadcast & People Search Bar */}
      {showSearchInput && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-black/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="explore-feed-search"
              name="searchQuery"
              aria-label="Search broadcasts or people"
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPeopleSearchInput(e.target.value);
              }}
              placeholder="Search broadcasts, venues, or people by name / @username..."
              className="w-full neo-input rounded-2xl pl-10 pr-4 py-2.5 text-sm font-semibold text-black"
            />
          </div>

          {peopleSearchInput.trim() && searchedPeople.length > 0 && (
            <div className="neo-card rounded-2xl p-3.5 bg-[#FFF9E6] space-y-2">
              <div className="text-xs font-condensed font-black uppercase text-black/70">
                Matching People ({searchedPeople.length})
              </div>
              <div className="divide-y divide-black/10 max-h-56 overflow-y-auto">
                {searchedPeople.slice(0, 6).map((person) => (
                  <div
                    key={person.id}
                    className="py-2 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full border-2 border-black flex items-center justify-center font-condensed font-black text-white text-xs shrink-0"
                        style={{ backgroundColor: person.auraColor }}
                      >
                        {person.fullName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-sm text-black truncate">
                          {person.fullName}
                        </div>
                        <div className="text-[11px] font-semibold text-black/60 truncate">
                          @{person.handle} • {person.area}
                        </div>
                      </div>
                    </div>
                    <RelationshipActionBar
                      currentUserId={user.id}
                      targetUserId={person.id}
                      targetName={person.fullName}
                      targetHandle={person.handle}
                      targetAvatar={person.avatarUrl}
                      targetAura={person.auraColor}
                      compact
                      onOpenConversation={(convId) => onOpenChat(convId)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. BROADCAST CARDS FEED */}
      {filteredBroadcasts.length === 0 ? (
        <div className="neo-card rounded-[24px] p-6 sm:p-8 bg-[#FFF9E6] text-black text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#FF5500] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center mx-auto">
            <Plus className="w-6 h-6 text-black stroke-[3]" />
          </div>
          <h2 className="font-condensed font-black text-2xl sm:text-3xl uppercase text-black">
            {selectedAudienceTab === 'boys_only'
              ? 'NO BOYS ONLY BROADCASTS YET'
              : selectedAudienceTab === 'girls_only'
              ? 'NO GIRLS ONLY BROADCASTS YET'
              : 'NO LIVE BROADCASTS YET'}
          </h2>
          <p className="text-xs sm:text-sm font-semibold text-black/75 max-w-md mx-auto">
            Your neighborhood feed is 100% real and live. Post the first{' '}
            {selectedAudienceTab === 'boys_only'
              ? 'Boys Only '
              : selectedAudienceTab === 'girls_only'
              ? 'Girls Only '
              : ''}
            broadcast in <strong>{selectedArea || 'your area'}</strong> with a Google Maps venue link!
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenCreateModal()}
              className="neo-btn-orange rounded-xl px-6 py-3 font-condensed font-black text-lg uppercase inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>CREATE FIRST BROADCAST</span>
            </button>
            {selectedAudienceTab !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedAudienceTab('all')}
                className="rounded-xl px-5 py-3 bg-white border-2 border-black shadow-[3px_3px_0px_#000] hover:bg-[#FFB800] font-condensed font-black text-base uppercase inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>VIEW ALL BROADCASTS</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredBroadcasts.map((b) => {
            const fillPercent = Math.min(100, Math.round((b.spotsFilled / b.spotsTotal) * 100));
            const cleanUserHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
            const cleanHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
            const isHost =
              b.hostId === user.id ||
              Boolean(cleanUserHandle && cleanHostHandle && cleanUserHandle === cleanHostHandle);

            const myServerRequest = (b.incomingRequests || []).find((r) => {
              const reqHandle = (r.applicantHandle || '').trim().toLowerCase().replace(/^@/, '');
              return (
                r.applicantId === user.id ||
                Boolean(cleanUserHandle && reqHandle && cleanUserHandle === reqHandle)
              );
            });

            const isJoined =
              !isHost &&
              (b.joinedUserIds.includes(user.id) || myServerRequest?.status === 'accepted');

            const reqState: 'sent' | 'accepted' | undefined =
              myRequestMap[b.id] ||
              (myServerRequest?.status === 'accepted'
                ? 'accepted'
                : myServerRequest?.status === 'pending'
                ? 'sent'
                : undefined);

            const pendingRequests: BroadcastJoinRequest[] = (b.incomingRequests || []).filter(
              (r) => r.status === 'pending'
            );
            const isUserPinned = pinnedBroadcastIds.includes(b.id);
            const isAutoPinned5Km = b.distanceKm <= 5;

            return (
              <article
                key={b.id}
                className={`neo-card rounded-[24px] p-5 flex flex-col justify-between gap-3.5 ${
                  sharedBroadcastId === b.id || isUserPinned ? 'ring-4 ring-[#FFB800]' : ''
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(isUserPinned || isAutoPinned5Km) && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#88FF22] border-[1.5px] border-black font-condensed font-black text-xs uppercase text-black flex items-center gap-1">
                          <Pin className="w-3 h-3 stroke-[2.5]" />
                          <span>
                            {isUserPinned ? 'PINNED BY YOU' : 'PINNED • ≤ 5 KM'}
                          </span>
                        </span>
                      )}
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FFB800] border-[1.5px] border-black font-condensed font-black text-xs uppercase text-black">
                        {b.category}
                      </span>
                      {b.audience_filter === 'boys_only' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#0052FF] text-white border-[1.5px] border-black font-condensed font-black text-xs uppercase">
                          BOYS ONLY
                        </span>
                      )}
                      {b.audience_filter === 'girls_only' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FF4081] text-white border-[1.5px] border-black font-condensed font-black text-xs uppercase">
                          GIRLS ONLY
                        </span>
                      )}
                      {b.duration_hours && (
                        <span className="px-2 py-0.5 rounded-full bg-white border-[1.5px] border-black font-condensed font-black text-[11px] uppercase text-black">
                          {b.duration_hours}H BEACON
                        </span>
                      )}
                      {isHost && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#0052FF] text-white border-[1.5px] border-black font-condensed font-black text-xs uppercase">
                          YOUR PINNED BEACON
                        </span>
                      )}
                      {sharedBroadcastId === b.id && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#0052FF] text-white border-[1.5px] border-black font-condensed font-black text-xs uppercase">
                          SHARED PLAN
                        </span>
                      )}
                    </div>

                    <span className="text-xs font-bold text-black/70">{b.scheduledTime}</span>
                  </div>

                  <h2 className="font-condensed font-black text-2xl sm:text-[28px] leading-[1.05] tracking-tight uppercase text-black">
                    {b.title}
                  </h2>

                  {b.description && (
                    <p className="mt-1.5 text-xs sm:text-sm font-medium text-black/80 leading-relaxed">
                      {b.description}
                    </p>
                  )}

                  {/* Place + Attached Google Maps URL Link */}
                  <div className="mt-3 p-2.5 rounded-xl bg-white border-2 border-black flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <MapPin className="w-4 h-4 text-[#FF5500] shrink-0 stroke-[2.5]" />
                      <span className="text-xs sm:text-sm font-bold text-black truncate">
                        {b.venue}
                      </span>
                    </div>

                    {b.venueMapUri && (
                      <a
                        href={b.venueMapUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-[#0052FF] text-white border-[1.5px] border-black font-condensed font-bold text-xs uppercase flex items-center gap-1 shrink-0 hover:bg-black transition-colors"
                      >
                        <span>MAPS LINK</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <div className="mt-3.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="w-10 h-10 rounded-full border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-condensed font-black text-white text-sm shrink-0"
                        style={{ backgroundColor: b.hostAura || '#0052FF' }}
                      >
                        {b.hostName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="leading-tight">
                        <div className="text-xs font-semibold text-black/65">
                          {isHost ? 'Pinned by You' : `@${cleanHostHandle || 'member'}`}
                        </div>
                        <div className="text-sm sm:text-base font-bold text-black">
                          {b.hostName}
                        </div>
                      </div>
                    </div>

                    <div className="px-3 py-1 rounded-full bg-black/10 border border-black/20 flex items-center gap-1 shrink-0">
                      <Zap className="w-3.5 h-3.5 text-[#FF5500] fill-[#FF5500]" />
                      <span className="font-mono-num text-xs font-bold text-black">
                        {b.distanceKm.toFixed(1)} km away
                      </span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3.5 w-full h-2.5 rounded-full bg-black/15 overflow-hidden border border-black/25">
                    <div
                      className="h-full bg-[#FF5500] rounded-full transition-all duration-300"
                      style={{ width: `${fillPercent}%` }}
                    />
                  </div>

                  {/* INCOMING REQUESTS QUEUE ON YOUR PINNED BROADCAST */}
                  {isHost && (
                    <div className="mt-3.5 p-3 rounded-2xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-condensed font-black text-xs sm:text-sm uppercase text-black flex items-center gap-1">
                          <Flame className="w-4 h-4 text-[#FF5500] fill-[#FF5500]" />
                          <span>INCOMING REQUESTS ({pendingRequests.length})</span>
                        </span>
                        <span className="font-mono-num text-[11px] font-extrabold text-black/70">
                          {b.spotsFilled}/{b.spotsTotal} filled
                        </span>
                      </div>

                      {pendingRequests.length === 0 ? (
                        <div className="text-xs font-semibold text-black/60 py-1">
                          All incoming requests processed! Coordinate in your meetup chat.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {pendingRequests.map((req) => (
                            <div
                              key={req.id}
                              className="p-2.5 rounded-xl bg-[#FFF9E6] border border-black space-y-2"
                            >
                              <div className="flex items-center justify-between text-xs font-extrabold">
                                <span>
                                  {req.applicantName} ({req.applicantHandle})
                                </span>
                                <span className="text-[10px] text-black/60">{req.timestamp}</span>
                              </div>
                              <p className="text-xs font-semibold text-black/85 italic">
                                &ldquo;{req.note}&rdquo;
                              </p>
                              <div className="grid grid-cols-2 gap-2 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onHandleIncomingRequest &&
                                    onHandleIncomingRequest(b.id, req.id, 'pass')
                                  }
                                  className="py-1.5 px-2 rounded-lg bg-white border-2 border-black font-condensed font-black text-xs uppercase text-black hover:bg-red-100 cursor-pointer"
                                >
                                  [ ✕ PASS ]
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onHandleIncomingRequest &&
                                    onHandleIncomingRequest(b.id, req.id, 'accept')
                                  }
                                  className="py-1.5 px-2 rounded-lg bg-[#FF5500] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase text-black cursor-pointer"
                                >
                                  [ 🔥 ACCEPT ]
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Bottom Row: Filled Spots Tracker + Pin Button + Share Button + Action Button */}
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-sm sm:text-base text-black font-mono-num">
                      {b.spotsFilled}/{b.spotsTotal} filled
                    </span>

                    <button
                      type="button"
                      onClick={() => handleTogglePinBroadcast(b)}
                      aria-label={isUserPinned ? `Unpin ${b.title}` : `Pin ${b.title}`}
                      className={`px-2.5 py-1.5 rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                        isUserPinned
                          ? 'bg-[#FFB800] text-black'
                          : 'bg-white text-black hover:bg-[#FFF9E6]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>{isUserPinned ? 'Pinned' : 'Pin'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleShareBroadcast(b)}
                      aria-label={`Share ${b.title}`}
                      className={`px-2.5 py-1.5 rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                        copiedBroadcastId === b.id
                          ? 'bg-[#88FF22] text-black'
                          : 'bg-white text-black hover:bg-[#FFB800]'
                      }`}
                    >
                      {copiedBroadcastId === b.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                          <span>COPIED!</span>
                        </>
                      ) : (
                        <>
                          <Share2 className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>Share</span>
                        </>
                      )}
                    </button>
                  </div>

                  {isHost ? (
                    <span className="px-3.5 py-2 rounded-2xl bg-[#FFF9E6] border-2 border-black font-condensed font-black text-xs sm:text-sm uppercase text-black flex items-center gap-1.5">
                      <Pin className="w-3.5 h-3.5 text-[#FF5500] stroke-[2.5]" />
                      <span>Pinned on Radar</span>
                    </span>
                  ) : isJoined || reqState === 'accepted' ? (
                    <button
                      type="button"
                      onClick={() => void handleMessageBroadcastHost(b)}
                      className="px-4 py-2 rounded-2xl bg-[#88FF22] border-[2.5px] border-black shadow-[3px_3px_0px_#000] font-condensed font-black text-sm sm:text-base tracking-wide uppercase flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4 stroke-[2.5]" />
                      <span>Joined • Message</span>
                    </button>
                  ) : reqState === 'sent' ? (
                    <button
                      type="button"
                      disabled
                      className="px-4 py-2 rounded-2xl bg-[#E2E8F0] border-2 border-black font-condensed font-black text-sm sm:text-base uppercase text-black/75 flex items-center gap-1.5 cursor-not-allowed"
                    >
                      <Clock className="w-4 h-4" />
                      <span>Requested ✓</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleTapImIn(b)}
                      className="neo-btn-orange rounded-2xl px-5 py-2 font-condensed font-black text-base sm:text-lg tracking-wide uppercase cursor-pointer"
                    >
                      I&apos;m In
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* PARTICIPANT VIEW: 60-CHARACTER QUICK-NOTE SHEET MODAL */}
      {quickNoteTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitQuickNote}
            className="w-full max-w-md neo-card rounded-[26px] p-5 sm:p-6 space-y-4 bg-[#FFF9E6]"
          >
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full bg-[#FFB800] border-2 border-black font-condensed font-black text-xs uppercase text-black">
                QUICK JOIN REQUEST • {quickNoteTarget.category}
              </span>
              <button
                type="button"
                onClick={() => setQuickNoteTarget(null)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <h3 className="font-marker text-2xl uppercase text-black">
                SEND QUICK NOTE TO {quickNoteTarget.hostName}
              </h3>
              <p className="text-xs font-semibold text-black/75 mt-0.5">
                Joining: <strong>{quickNoteTarget.title}</strong> at {quickNoteTarget.venue}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="quick-note-input"
                  className="font-condensed font-bold text-sm uppercase text-black"
                >
                  60-CHARACTER QUICK NOTE
                </label>
                <span className="font-mono-num text-xs font-bold text-black/70">
                  {quickNoteText.length}/60
                </span>
              </div>
              <input
                id="quick-note-input"
                name="quickNoteText"
                type="text"
                maxLength={60}
                value={quickNoteText}
                onChange={(e) => setQuickNoteText(e.target.value)}
                placeholder="Hey! Intermediate player here, count me in for 6:30 PM!"
                autoFocus
                className="w-full neo-input rounded-xl px-3.5 py-2.5 text-sm font-bold text-black"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                'On time & down for this plan!',
                'Intermediate level, count me in!',
                'Nearby right now, let us link up!',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuickNoteText(preset)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-black text-[11px] font-bold text-black hover:bg-[#FFB800] cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={sendingRequest}
              className="w-full neo-btn-orange rounded-xl py-3.5 px-5 font-condensed font-black text-xl uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <Check className="w-5 h-5 stroke-[3]" />
              <span>{sendingRequest ? 'SENDING...' : 'SEND REQUEST TO HOST ➔'}</span>
            </button>
          </form>
        </div>
      )}

      {/* Location & Area Selector Modal */}
      {showLocationPicker && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto no-scrollbar">
          <div className="w-full max-w-lg neo-card rounded-3xl p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-marker text-xl sm:text-2xl uppercase">
                CHOOSE AREA OR NEARBY CAFE HUB
              </h3>
              <button
                type="button"
                onClick={() => setShowLocationPicker(false)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live GPS Detection Button */}
            <button
              type="button"
              disabled={gpsDetecting}
              onClick={handleDetectExploreGps}
              className="w-full neo-btn-orange rounded-2xl py-3 px-4 font-condensed font-black text-base sm:text-lg uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <MapPin className="w-5 h-5 stroke-[2.8]" />
              <span>
                {gpsDetecting ? 'DETECTING LIVE GPS...' : 'DETECT MY LIVE GPS LOCATION'}
              </span>
            </button>

            <div className="p-3.5 rounded-2xl bg-white border-2 border-black space-y-2">
              <div className="font-condensed font-black text-base uppercase text-[#FF5500]">
                UNIVERSAL CENTRAL MEETUP SPOTS
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  'Nearby Place to All • Good Cafe/Bistro',
                  'Central Cafe & Bistro District',
                  'Any Nearby 5KM Hub',
                ].map((spot) => (
                  <button
                    key={spot}
                    type="button"
                    onClick={() => {
                      onChangeLocation(selectedStateCity, spot);
                      setShowLocationPicker(false);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border-2 border-black cursor-pointer ${
                      selectedArea === spot
                        ? 'bg-[#FF5500] text-black'
                        : 'bg-[#FFF9E6] text-black hover:bg-amber-100'
                    }`}
                  >
                    {spot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="explore-state-select"
                className="block font-condensed font-bold text-sm uppercase mb-1"
              >
                SELECT STATE / REGION
              </label>
              <select
                id="explore-state-select"
                name="pickerState"
                value={pickerState}
                onChange={(e) => setPickerState(e.target.value)}
                className="w-full neo-input rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-bold bg-white cursor-pointer"
              >
                {INDIAN_STATES_AND_CITIES.map((st) => (
                  <option key={st.state} value={st.state}>
                    {st.state}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <div className="block font-condensed font-bold text-sm uppercase">
                SELECT CITY ({activeStateObj.state})
              </div>
              <div className="flex flex-wrap gap-2">
                {activeStateObj.cities.map((c) => {
                  const stateCityLabel = `${activeStateObj.state} / ${c.city}`;
                  const areaLabel = `${c.city} (${c.shortCode})`;
                  const isCurrent = selectedStateCity === stateCityLabel;
                  return (
                    <button
                      key={c.city}
                      type="button"
                      onClick={() => {
                        onChangeLocation(stateCityLabel, areaLabel);
                        setShowLocationPicker(false);
                      }}
                      className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border-2 border-black shadow-[2px_2px_0px_#000] cursor-pointer ${
                        isCurrent
                          ? 'bg-[#FF5500] text-black'
                          : 'bg-white text-black hover:bg-amber-100'
                      }`}
                    >
                      {c.city} ({c.shortCode})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-black/20">
              <label
                htmlFor="explore-custom-area-input"
                className="block font-condensed font-bold text-sm uppercase mb-1"
              >
                OR TYPE ANY CUSTOM CAFE / LOCALITY
              </label>
              <div className="flex gap-2">
                <input
                  id="explore-custom-area-input"
                  name="customAreaInput"
                  type="text"
                  value={customAreaInput}
                  onChange={(e) => setCustomAreaInput(e.target.value)}
                  placeholder="e.g., Good Cafe / Bistro, Indiranagar or Bandra"
                  className="flex-1 neo-input rounded-xl px-3.5 py-2 text-sm font-semibold"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!customAreaInput.trim()) return;
                    onChangeLocation(selectedStateCity, customAreaInput.trim());
                    setShowLocationPicker(false);
                  }}
                  className="neo-btn-orange rounded-xl px-4 py-2 font-condensed font-black text-sm uppercase cursor-pointer"
                >
                  SET
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
