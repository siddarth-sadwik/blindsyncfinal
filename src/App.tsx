/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Compass,
  HeartHandshake,
  Target,
  MessageCircle,
  User,
  Sparkles,
  BellRing,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  ActiveTab,
  BlindDateEntry,
  BroadcastAudienceFilter,
  BroadcastItem,
  BroadcastJoinRequest,
  ChatRoom,
  UserProfile,
} from './types';
import { BrandLogo } from './components/BrandLogo';
import { OnboardingFlow } from './components/OnboardingFlow';
import { OnboardingModal } from './components/OnboardingModal';
import { ExploreFeedView } from './components/ExploreFeedView';
import { BlindHubView } from './components/BlindHubView';
import { ChatCoordinationView } from './components/ChatCoordinationView';
import { CreateBroadcastModal } from './components/CreateBroadcastModal';
import { CommandCentreView } from './components/CommandCentreView';
import {
  ActivityView,
  ProfileView,
  resolveTargetTimestampWithDiagnostics,
} from './components/ActivityAndProfileViews';
import {
  evaluateProximityHapticsForFeed,
  triggerHaptic,
} from './utils/haptics';
import {
  extractCoordinatesFromMapUri,
  sortBroadcastsByProximityPriority,
} from './utils/proximityRanker';
import { acquireLiveUserGpsAndCity } from './utils/mapboxService';
import { resolveAreaLabel, resolveStateCityLabel } from './data/indianLocations';
import {
  checkHandleAvailabilityInSupabase,
  clearPersistedUserSession,
  confirmIncomingFollowRequestInSupabase,
  classifyAndLogRealtimeChannelError,
  cleanupStaleBroadcastsInSupabase,
  debugAuthFlowOnLaunch,
  deleteUserAccountFromSupabase,
  fetchLiveChatMessagesFromSupabase,
  fetchLiveConversationsFromSupabase,
  fetchRadarBroadcastsFromSupabase,
  fetchSocialPeopleDirectory,
  findDuplicateBroadcastInSupabase,
  isBroadcastStalePast4Hours,
  isSupabaseConfigured,
  loadPersistedUserSession,
  recordSupabaseChannelStatus,
  recordSupabaseStreamEvent,
  runOneTimeSupabaseSanityTest,
  savePersistedUserSession,
  startRealtimeHeartbeatMonitor,
  stopRealtimeHeartbeatMonitor,
  subscribeToSocialAndMessagesRealtime,
  supabase,
  syncBlindDateRegistrationToSupabase,
  syncBroadcastRequestToSupabase,
  syncBroadcastToSupabase,
  syncChatRoomToSupabase,
  syncProfileToSupabase,
  toDeterministicUuid,
} from './supabaseClient';

const DEFAULT_REGISTERED_HANDLES: string[] = [];

const FALLBACK_USER: UserProfile = {
  id: 'user-live-01',
  fullName: '',
  handle: '',
  email: '',
  stateCity: 'Telangana / Hyderabad',
  locality: 'Nearby Place to All • Good Cafe/Bistro',
  gender: 'MALE',
  vibes: ['Pickleball', 'Badminton', 'Cult/Gym', 'Late-Night Movies'],
  bio: '',
  auraColor: '#0052FF',
  photoUrl: '',
  photoTags: ['Travel'],
  isPhotoBlurred: true,
  agreedTerms18Plus: true,
  syncCoins: 100,
  syncScore: 100,
  hasUnlimitedPass: false,
  registeredBlindDate: false,
  hasSeenOnboarding: false,
};

function buildChatRoomFromBroadcast(b: BroadcastItem): ChatRoom {
  const cleanHostHandle = (b.hostHandle || 'member').replace(/^@/, '');
  return {
    id: b.chatRoomId || toDeterministicUuid(`room-${b.id}`),
    title: b.title,
    subtitle: `${b.venue} • ${b.area}`,
    roomType: Number(b.spotsTotal || 2) > 2 ? 'gc' : '1v1',
    category: b.category,
    maxMessages: 999999,
    messageCount: 1,
    isLocked: false,
    isUnmasked: false,
    unmaskRequests: 0,
    handleSwapState: 'none',
    expiresIn: '2h 00m',
    messages: [
      {
        id: toDeterministicUuid(`sys-${b.id}`),
        senderId: 'system',
        senderAlias: 'BlindSync Gatekeeper',
        senderRealHandle: `@${cleanHostHandle}`,
        senderAura: b.hostAura || '#0052FF',
        text: `Broadcast live at ${b.venue} (${b.scheduledTime}). Coordinate your meetup spot here.`,
        timestamp: 'Live',
        isSystemAlert: true,
        isRead: true,
        readAt: null,
      },
    ],
  };
}

export default function App() {
  const [user, setUser] = useState<UserProfile>(FALLBACK_USER);
  const [registeredHandles, setRegisteredHandles] = useState<string[]>(
    DEFAULT_REGISTERED_HANDLES
  );
  const [broadcasts, setBroadcasts] = useState<BroadcastItem[]>([]);
  const [waitlist, setWaitlist] = useState<BlindDateEntry[]>([]);
  const [chatRooms, setChatRooms] = useState<ChatRoom[]>([]);

  const [showOnboarding, setShowOnboarding] = useState<boolean>(true);
  const [isAuthBootstrapping, setIsAuthBootstrapping] = useState<boolean>(true);
  const [onboardingMode, setOnboardingMode] = useState<'login' | 'signup'>('signup');
  const [onboardingStartStep, setOnboardingStartStep] = useState<number>(1);
  // Only shown right after the "NO MORE LONELINESS" screen on first-time Sign Up
  const [showWalkthroughModal, setShowWalkthroughModal] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('explore');
  const [selectedStateCity, setSelectedStateCity] = useState<string>('Telangana / Hyderabad');
  const [selectedArea, setSelectedArea] = useState<string>(
    'Nearby Place to All • Good Cafe/Bistro'
  );
  const [activeChatRoomId, setActiveChatRoomId] = useState<string>('');

  // Starting Logo Splash Screen & Notifications State
  const [showSplash, setShowSplash] = useState<boolean>(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(true);

  // Modals, Toasts & Google Maps Quota State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [createModalPrefill, setCreateModalPrefill] = useState<{
    venue?: string;
    venueMapUri?: string;
    category?: string;
  }>({});
  const [isHeartDrawerOpen, setIsHeartDrawerOpen] = useState<boolean>(false);
  const [hasLiveUnreadOrPending, setHasLiveUnreadOrPending] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<'success' | 'error'>('success');
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);

  const broadcastsRef = useRef<BroadcastItem[]>(broadcasts);
  useEffect(() => {
    broadcastsRef.current = broadcasts;
  }, [broadcasts]);

  // Live notification badge calculation: ONLY show orange badge when incoming_pending requests > 0 OR unread messages > 0
  useEffect(() => {
    if (showOnboarding || !user.id || !user.handle) {
      setHasLiveUnreadOrPending(false);
      return;
    }
    let active = true;
    const checkCounts = async () => {
      try {
        const currentBroadcasts = broadcastsRef.current;
        const dir = await fetchSocialPeopleDirectory(user, currentBroadcasts, '');
        const threads = await fetchLiveConversationsFromSupabase(
          user,
          dir.allPeople,
          currentBroadcasts
        );
        if (!active) return;
        const pendingCount = dir.incomingRequests.length;
        const unreadCount = threads.reduce((acc, t) => acc + (t.unreadCount || 0), 0);
        setHasLiveUnreadOrPending(pendingCount > 0 || unreadCount > 0);
      } catch {
        // silent fallback
      }
    };
    void checkCounts();
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      void checkCounts();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user.id, user.handle, showOnboarding]);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  const showToast = useCallback((msg: string, variant: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastVariant(variant);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  // Ensure dark-theme class is permanently removed so Electric Blue + Cream theme stays active
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('dark-theme');
    }
  }, []);

  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')
  );
  const lastRootBackPressAtRef = useRef<number>(0);

  // Keep latest navigation/modal state in a ref for Capacitor hardware backButton + popstate listeners
  const navStateRef = useRef({
    isCreateModalOpen,
    isHeartDrawerOpen,
    showWalkthroughModal,
    showOnboarding,
    activeTab,
    isAdminRoute,
  });

  useEffect(() => {
    navStateRef.current = {
      isCreateModalOpen,
      isHeartDrawerOpen,
      showWalkthroughModal,
      showOnboarding,
      activeTab,
      isAdminRoute,
    };
  }, [
    isCreateModalOpen,
    isHeartDrawerOpen,
    showWalkthroughModal,
    showOnboarding,
    activeTab,
    isAdminRoute,
  ]);

  // Push a browser history entry whenever a modal/drawer opens or tab moves away from Radar ('explore')
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (
      isCreateModalOpen ||
      isHeartDrawerOpen ||
      isAdminRoute ||
      (!showOnboarding && activeTab !== 'explore')
    ) {
      window.history.pushState({ blindsyncNav: true }, '', window.location.href);
    }
  }, [isCreateModalOpen, isHeartDrawerOpen, isAdminRoute, showOnboarding, activeTab]);

  // Capgo OTA Live Updater Lifecycle (Strictly Native Platform Only):
  // 1. Invoke CapacitorUpdater.notifyAppReady() on mount to validate bundle integrity
  // 2. Attach an appStateChange listener via @capacitor/app to check and download bundle updates on resume
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      return;
    }

    const checkAndApplyCapgoUpdate = async () => {
      try {
        const latest = await CapacitorUpdater.getLatest();
        if (latest?.url && latest?.version) {
          const bundle = await CapacitorUpdater.download({
            url: latest.url,
            version: latest.version,
          });
          if (bundle?.id) {
            await CapacitorUpdater.set({ id: bundle.id });
          }
        }
      } catch {
        // Silent fallback when already on latest bundle
      }
    };

    void CapacitorUpdater.notifyAppReady().catch(() => {});

    let appStateListenerPromise: ReturnType<typeof CapApp.addListener> | null = null;
    try {
      appStateListenerPromise = CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && Capacitor.isNativePlatform()) {
          void CapacitorUpdater.notifyAppReady().catch(() => {});
          void checkAndApplyCapgoUpdate();
        }
      });
    } catch {
      // Silent fallback
    }

    return () => {
      if (appStateListenerPromise) {
        void appStateListenerPromise.then((handle) => handle.remove()).catch(() => {});
      }
    };
  }, []);

  // Unified Android Hardware Back Button (CapApp.addListener('backButton')) & Browser History Handler:
  // 1. Closes any open modals, slide-over sheets, or active ping drawers first
  // 2. If on a sub-view (like Profile, Broadcast Details, Activity, Blind Hub, Chats, or Admin), navigates back to the root Radar feed
  // 3. If already on the root Radar feed, prompts double-tap to exit and handles clean exit without freezing the WebView
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.pushState({ blindsyncNav: true }, '', window.location.href);

    const tryCloseOpenChildModalInDom = (): boolean => {
      if (typeof document === 'undefined') return false;
      const openOverlays = Array.from(
        document.querySelectorAll<HTMLElement>('div.fixed.inset-0')
      );
      for (let i = openOverlays.length - 1; i >= 0; i--) {
        const overlay = openOverlays[i];
        const closeBtn = overlay.querySelector<HTMLButtonElement>(
          'button[aria-label*="Close" i], button[aria-label*="Back" i], button[data-modal-close="true"]'
        );
        if (closeBtn && !closeBtn.disabled) {
          closeBtn.click();
          return true;
        }
      }
      return false;
    };

    const handleBackNavigation = (isHardwareBack: boolean) => {
      const current = navStateRef.current;

      // 1. Close open top-level or child modals, slide-over sheets, or active ping drawers first
      if (current.isCreateModalOpen) {
        setIsCreateModalOpen(false);
        return;
      }
      if (current.isHeartDrawerOpen) {
        setIsHeartDrawerOpen(false);
        return;
      }
      if (current.showWalkthroughModal) {
        return;
      }
      if (tryCloseOpenChildModalInDom()) {
        return;
      }

      // 2. If on /admin (Command Centre) or any sub-view (Profile, Activity, Blind Hub, Chats), return to the root Radar feed
      if (current.isAdminRoute) {
        setIsAdminRoute(false);
        setActiveTab('explore');
        if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
          window.history.pushState({ blindsyncNav: true }, '', '/');
        }
        return;
      }

      if (!current.showOnboarding && current.activeTab !== 'explore') {
        setActiveTab('explore');
        return;
      }

      // 3. Already on the root Radar screen: prompt double-tap to exit on native hardware back press
      if (isHardwareBack && !current.showOnboarding && current.activeTab === 'explore') {
        const now = Date.now();
        if (now - lastRootBackPressAtRef.current < 2000) {
          if (Capacitor.isNativePlatform()) {
            void CapApp.exitApp();
          }
        } else {
          lastRootBackPressAtRef.current = now;
          showToast('Press back again to exit BlindSync', 'success');
        }
      }
    };

    const handlePopState = () => {
      setIsAdminRoute(window.location.pathname.startsWith('/admin'));
      window.history.pushState({ blindsyncNav: true }, '', window.location.href);
      handleBackNavigation(false);
    };

    window.addEventListener('popstate', handlePopState);

    let listenerHandlePromise: ReturnType<typeof CapApp.addListener> | null = null;
    if (Capacitor.isNativePlatform()) {
      try {
        listenerHandlePromise = CapApp.addListener('backButton', () => {
          handleBackNavigation(true);
        });
      } catch {
        // Capacitor listener fallback
      }
    }

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (listenerHandlePromise) {
        void listenerHandlePromise.then((handle) => handle.remove()).catch(() => {});
      }
    };
  }, [showToast]);

  // Global Neo-Brutalist Haptic Feedback Listener for all interactive controls
  useEffect(() => {
    const handleGlobalInteraction = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const interactiveEl = target.closest(
        'button, a, [role="switch"], [role="button"], label, select'
      ) as HTMLElement | null;
      if (!interactiveEl) return;
      if ((interactiveEl as HTMLButtonElement).disabled) return;

      if (
        interactiveEl.classList.contains('neo-btn-orange') ||
        interactiveEl.classList.contains('neo-btn-double-orange')
      ) {
        triggerHaptic('medium');
      } else {
        triggerHaptic('light');
      }
    };

    document.addEventListener('click', handleGlobalInteraction, { passive: true });
    return () => {
      document.removeEventListener('click', handleGlobalInteraction);
    };
  }, []);

  // Pure Logo Fade In & Out Splash Screen (1.6s smooth fade in and out, then enter app)
  useEffect(() => {
    if (!showSplash) return;
    const timer = setTimeout(() => {
      setShowSplash(false);
    }, 1600);

    return () => {
      clearTimeout(timer);
    };
  }, [showSplash]);

  const handleToggleNotifications = () => {
    setNotificationsEnabled((prev) => {
      const next = !prev;
      showToast(next ? 'Notifications turned ON!' : 'Notifications turned OFF!', 'success');
      return next;
    });
  };

  const isCreatingBroadcastRef = useRef<boolean>(false);
  const syncedBroadcastKeysRef = useRef<Set<string>>(new Set());
  const syncedWaitlistKeysRef = useRef<Set<string>>(new Set());
  const syncedChatRoomKeysRef = useRef<Set<string>>(new Set());
  const isSyncingProfileRef = useRef<boolean>(false);
  const lastSyncedProfileKeyRef = useRef<string>('');
  const handleCheckDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCheckSeqRef = useRef<number>(0);

  // 30-second in-memory cache for broadcast data to prevent redundant database hits and rate-limiting in the foreground
  const BROADCAST_CACHE_TTL_MS = 30_000;
  const broadcastCacheRef = useRef<{
    timestamp: number;
    broadcasts: BroadcastItem[];
    handles: string[];
    waitlist: BlindDateEntry[];
  }>({
    timestamp: 0,
    broadcasts: [],
    handles: [],
    waitlist: [],
  });
  const inFlightRefreshPromiseRef = useRef<Promise<void> | null>(null);
  const lastStaleCleanupAtRef = useRef<number>(0);

  const viewerLocationRef = useRef({
    stateCity: selectedStateCity,
    area: selectedArea,
    user,
  });

  useEffect(() => {
    viewerLocationRef.current = {
      stateCity: selectedStateCity,
      area: selectedArea,
      user,
    };
  }, [selectedStateCity, selectedArea, user]);

  // Load Radar Feed directly from Supabase with a 30-second local in-memory cache & in-flight request coalescing:
  // Avoids redundant network calls and prevents rate-limit issues when the app is in the foreground.
  const refreshLiveSupabaseData = useCallback(async (options?: { force?: boolean }) => {
    const forceRefresh = Boolean(options?.force);
    const nowMs = Date.now();
    const cacheAgeMs = nowMs - broadcastCacheRef.current.timestamp;

    // 1. Serve from 30-second in-memory cache when valid and not explicitly forced
    if (
      !forceRefresh &&
      broadcastCacheRef.current.timestamp > 0 &&
      cacheAgeMs < BROADCAST_CACHE_TTL_MS
    ) {
      const nowDate = new Date(nowMs);
      const validCachedBroadcasts = broadcastCacheRef.current.broadcasts.filter(
        (b) =>
          !b.completed &&
          (b.status || 'active') === 'active' &&
          (!b.expires_at || new Date(b.expires_at) > nowDate) &&
          !isBroadcastStalePast4Hours(b, nowMs)
      );
      const rankedCached = sortBroadcastsByProximityPriority(
        validCachedBroadcasts,
        viewerLocationRef.current
      );
      setBroadcasts(rankedCached);
      if (broadcastCacheRef.current.handles.length > 0) {
        setRegisteredHandles(broadcastCacheRef.current.handles);
      }
      if (broadcastCacheRef.current.waitlist.length > 0) {
        setWaitlist(broadcastCacheRef.current.waitlist);
      }
      return;
    }

    // 2. Coalesce concurrent in-flight network requests
    if (!forceRefresh && inFlightRefreshPromiseRef.current) {
      return inFlightRefreshPromiseRef.current;
    }

    const executeRefresh = async () => {
      try {
        // Throttle stale broadcast DB cleanup to at most once every 60 seconds
        if (Date.now() - lastStaleCleanupAtRef.current >= 60_000) {
          lastStaleCleanupAtRef.current = Date.now();
          await cleanupStaleBroadcastsInSupabase();
        }

        // Single paginated query fetching only the 20 most recent active broadcasts
        const liveBroadcasts = await fetchRadarBroadcastsFromSupabase({
          limit: 20,
          page: 0,
        });

        const now = Date.now();
        const nowDate = new Date(now);
        const safeBroadcastList = Array.isArray(liveBroadcasts) ? liveBroadcasts : [];

        // Wrap broadcast update mapping in a try-catch so malformed data never crashes the rendering cycle
        let activeBroadcasts: BroadcastItem[] = [];
        try {
          activeBroadcasts = safeBroadcastList
            .map((b): BroadcastItem | null => {
              try {
                if (!b || typeof b !== 'object' || !b.id) {
                  return null;
                }
                const parsedExpiresMs = b.expires_at ? Date.parse(String(b.expires_at)) : NaN;
                const isExpiredByTimestamp =
                  Number.isFinite(parsedExpiresMs) && new Date(parsedExpiresMs) <= nowDate;
                const isNonActiveStatus = Boolean(
                  b.status && String(b.status).toLowerCase() !== 'active'
                );
                const isStale =
                  isExpiredByTimestamp ||
                  isNonActiveStatus ||
                  isBroadcastStalePast4Hours(b, now);
                return {
                  ...b,
                  title: String(b.title || 'MEETUP'),
                  venue: String(b.venue || 'Central Cafe / Bistro'),
                  area: String(b.area || 'Gachibowli'),
                  status: (isStale ? 'completed' : b.status || 'active') as BroadcastItem['status'],
                  completed: Boolean(b.completed || isStale),
                  scheduledTime: b.scheduledTime || 'Today, 7:00 PM',
                  targetTimestamp:
                    !b.completed && !isStale && !b.targetTimestamp
                      ? resolveTargetTimestampWithDiagnostics(b, now).resolvedTargetMs
                      : b.targetTimestamp,
                };
              } catch (itemErr) {
                console.warn(
                  '[BlindSync] Skipping malformed broadcast item in refreshLiveSupabaseData:',
                  itemErr
                );
                return null;
              }
            })
            .filter(
              (b): b is BroadcastItem =>
                b !== null &&
                !b.completed &&
                (b.status || 'active') === 'active' &&
                (!b.expires_at ||
                  Number.isNaN(Date.parse(String(b.expires_at))) ||
                  new Date(b.expires_at) > nowDate)
            )
            .slice(0, 20);
        } catch (mappingErr) {
          console.error(
            '[BlindSync] Broadcast update mapping encountered an error; preserving existing feed state:',
            mappingErr
          );
          activeBroadcasts = broadcastCacheRef.current.broadcasts.slice(0, 20);
        }

        const discoveredHandles = Array.from(
          new Set(
            [
              ...broadcastCacheRef.current.handles,
              ...activeBroadcasts.map((b) =>
                String(b.hostHandle || '')
                  .trim()
                  .toLowerCase()
                  .replace(/^@/, '')
              ),
              ...activeBroadcasts.flatMap((b) =>
                (b.incomingRequests || []).map((r) =>
                  String(r?.applicantHandle || '')
                    .trim()
                    .toLowerCase()
                    .replace(/^@/, '')
                )
              ),
            ].filter(Boolean)
          )
        );

        // Persist in-memory cache for 30 seconds
        broadcastCacheRef.current = {
          timestamp: now,
          broadcasts: activeBroadcasts,
          handles: discoveredHandles,
          waitlist: broadcastCacheRef.current.waitlist,
        };

        // Prioritize broadcasts within a 5km radius of the user's current location
        const hydratedBroadcasts = sortBroadcastsByProximityPriority(
          activeBroadcasts,
          viewerLocationRef.current
        );

        evaluateProximityHapticsForFeed(hydratedBroadcasts);

        setBroadcasts(hydratedBroadcasts);
        if (discoveredHandles.length > 0) {
          setRegisteredHandles((prev) =>
            Array.from(new Set([...prev, ...discoveredHandles]))
          );
        }

        // Only synthesize coordination rooms for broadcasts where the current user is the host, joined, or requested
        const currentUserUuid = toDeterministicUuid(
          viewerLocationRef.current.user.id ||
            viewerLocationRef.current.user.handle ||
            'user-live-01'
        );
        const currentUserHandleClean = (viewerLocationRef.current.user.handle || '')
          .trim()
          .toLowerCase()
          .replace(/^@/, '');

        const myInvolvedBroadcasts = hydratedBroadcasts.filter((b) => {
          const bHostUuid = toDeterministicUuid(b.hostId || b.hostHandle || '');
          const bHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
          const isHost =
            bHostUuid === currentUserUuid ||
            (Boolean(currentUserHandleClean) && bHostHandle === currentUserHandleClean);
          const isJoined = (b.joinedUserIds || []).some(
            (id) =>
              id === viewerLocationRef.current.user.id ||
              toDeterministicUuid(id) === currentUserUuid
          );
          const hasRequested = (b.incomingRequests || []).some(
            (r) =>
              r.applicantId === viewerLocationRef.current.user.id ||
              toDeterministicUuid(r.applicantId) === currentUserUuid ||
              (Boolean(currentUserHandleClean) &&
                r.applicantHandle.trim().toLowerCase().replace(/^@/, '') ===
                  currentUserHandleClean)
          );
          return (
            (isHost &&
              ((b.incomingRequests || []).length > 0 || (b.joinedUserIds || []).length > 1)) ||
            isJoined ||
            hasRequested
          );
        });

        const candidateRoomIds = myInvolvedBroadcasts.map(
          (b) => b.chatRoomId || toDeterministicUuid(`room-${b.id}`)
        );
        const liveMessagesByRoom =
          candidateRoomIds.length > 0
            ? await fetchLiveChatMessagesFromSupabase(candidateRoomIds)
            : new Map<string, ChatRoom['messages']>();

        setChatRooms((prevRooms) => {
          const roomMap = new Map<string, ChatRoom>();
          for (const r of prevRooms) {
            roomMap.set(r.id, r);
          }
          for (const b of myInvolvedBroadcasts) {
            const baseRoom = buildChatRoomFromBroadcast(b);
            const existing = roomMap.get(baseRoom.id);
            const dbMsgs = liveMessagesByRoom.get(toDeterministicUuid(baseRoom.id)) || [];

            if (!existing) {
              const mergedMessages =
                dbMsgs.length > 0 ? [baseRoom.messages[0], ...dbMsgs] : baseRoom.messages;
              roomMap.set(baseRoom.id, {
                ...baseRoom,
                messages: mergedMessages,
                messageCount: mergedMessages.length,
              });
            } else if (dbMsgs.length > 0) {
              const existingIds = new Set(existing.messages.map((m) => toDeterministicUuid(m.id)));
              const newDbMsgs = dbMsgs.filter((m) => !existingIds.has(toDeterministicUuid(m.id)));
              if (newDbMsgs.length > 0) {
                const merged = [...existing.messages, ...newDbMsgs];
                roomMap.set(existing.id, {
                  ...existing,
                  messages: merged,
                  messageCount: merged.length,
                });
              }
            }
          }
          return Array.from(roomMap.values());
        });
      } catch {
        // Live feed load fallback handled silently
      } finally {
        inFlightRefreshPromiseRef.current = null;
      }
    };

    const promise = executeRefresh();
    inFlightRefreshPromiseRef.current = promise;
    return promise;
  }, []);

  // Automatically acquire live GPS coordinates & dynamic city via @capacitor/geolocation + Mapbox v5
  useEffect(() => {
    let cancelled = false;
    void acquireLiveUserGpsAndCity(selectedStateCity).then((resolved) => {
      if (cancelled || !resolved) return;
      setSelectedStateCity(resolved.stateCityLabel);
      setSelectedArea(resolved.areaLabel);
      setUser((prev) => ({
        ...prev,
        stateCity: resolved.stateCityLabel,
        locality: resolved.areaLabel,
        latitude: resolved.latitude,
        longitude: resolved.longitude,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Background Stale Broadcast Cleanup Utility:
  // Periodically checks active broadcasts every 60s and marks any whose expires_at <= now or scheduledTime has passed by > 4 hours
  // as 'completed' in Supabase and removes them from the active Explore feed.
  useEffect(() => {
    const runBackgroundStaleCleanup = async () => {
      const now = Date.now();
      const nowDate = new Date(now);
      lastStaleCleanupAtRef.current = now;
      const { cleanedIds } = await cleanupStaleBroadcastsInSupabase(broadcastsRef.current);
      const cleanedSet = new Set(cleanedIds);

      setBroadcasts((prev) => {
        let changed = false;
        const updated = prev.map((b) => {
          if (b.completed) return b;
          const isExpired = Boolean(b.expires_at && new Date(b.expires_at) <= nowDate);
          const isInactive = Boolean(b.status && b.status !== 'active');
          const isStale =
            isExpired ||
            isInactive ||
            cleanedSet.has(b.id) ||
            cleanedSet.has(toDeterministicUuid(b.id)) ||
            isBroadcastStalePast4Hours(b, now);
          if (isStale) {
            changed = true;
            return { ...b, completed: true, status: 'completed' as const };
          }
          return b;
        });
        if (changed) {
          broadcastCacheRef.current.broadcasts = updated.filter(
            (b) => !b.completed && (b.status || 'active') === 'active'
          );
        }
        return changed ? updated : prev;
      });
    };

    const intervalId = setInterval(() => {
      void runBackgroundStaleCleanup();
    }, 60 * 1000);

    return () => {
      clearInterval(intervalId);
    };
  }, []);

  // Pure Supabase Startup & Clean Auth Transition:
  // 1. Immediately inspect active session (getSession + getUser) so authenticated users transition straight to the main feed without briefly flashing Onboarding
  // 2. Hydrate full profile row from `public.profiles` and subscribe to auth state changes
  // 3. Load Radar Feed directly with supabase.from('broadcasts').select('*, profiles(*)').eq('status', 'active').eq('is_shadow_hidden', false).order('created_at', { ascending: false })
  useEffect(() => {
    const client = supabase;
    let cancelled = false;

    const applyAuthenticatedUserTransition = async (
      authUser: {
        id: string;
        email?: string | null;
        user_metadata?: Record<string, unknown>;
      },
      isInitialBootstrap: boolean
    ): Promise<boolean> => {
      const persistedUser = loadPersistedUserSession();
      const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
      const normalizedEmail = String(authUser.email || meta.email || '').trim().toLowerCase();
      const fallbackHandleFromEmail = normalizedEmail.includes('@')
        ? normalizedEmail.split('@')[0].replace(/[^a-z0-9_.]/g, '')
        : '';
      const rawMetaHandle = String(meta.handle || meta.username || fallbackHandleFromEmail || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      const metaHandle =
        rawMetaHandle && rawMetaHandle !== 'test_sync'
          ? rawMetaHandle
          : persistedUser?.handle || '';

      if (
        !persistedUser &&
        (rawMetaHandle === 'test_sync' || normalizedEmail === 'test_sync@example.com')
      ) {
        await client.auth.signOut();
        return false;
      }

      // Immediately transition already-authenticated user out of onboarding on startup to prevent UI flicker
      if (isInitialBootstrap && metaHandle && !cancelled) {
        setShowOnboarding(false);
        setActiveTab((prev) => prev || 'explore');
      }

      const { data: profileRow } = await client
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (cancelled) return false;

      const row = (profileRow as Record<string, unknown> | null) || null;
      const rawDbHandle = String(row?.username || row?.handle || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      const dbHandle =
        rawDbHandle && rawDbHandle !== 'test_sync'
          ? rawDbHandle
          : persistedUser?.handle || '';
      const handle = dbHandle || metaHandle;

      if (!handle || handle === 'test_sync') {
        if (!persistedUser) {
          await client.auth.signOut();
          return false;
        }
      }

      const rawGender = String(
        row?.gender || meta.gender || persistedUser?.gender || 'MALE'
      ).toUpperCase();
      const gender: UserProfile['gender'] =
        rawGender === 'FEMALE'
          ? 'FEMALE'
          : rawGender === 'NON-BINARY'
          ? 'NON-BINARY'
          : 'MALE';

      const termsAcceptedAt = row?.terms_accepted_at
        ? String(row.terms_accepted_at)
        : row?.has_accepted_terms ||
          persistedUser?.agreedTerms18Plus ||
          persistedUser?.hasAcceptedTerms ||
          Boolean(persistedUser?.handle)
        ? new Date().toISOString()
        : null;

      // Module 1 Rule 3: If profile.username (or handle) is null OR profile.terms_accepted_at is null, route to Screen 3 (Make Your Profile)
      const hasCompletedSetup = Boolean(
        handle &&
          (termsAcceptedAt ||
            row?.has_accepted_terms ||
            persistedUser?.agreedTerms18Plus ||
            persistedUser?.hasAcceptedTerms ||
            persistedUser?.handle)
      );

      const rawCity = String(
        row?.state_city ||
          row?.city ||
          meta.state_city ||
          meta.city ||
          persistedUser?.stateCity ||
          ''
      );
      const rawArea = String(
        row?.locality || row?.area || meta.area || persistedUser?.locality || ''
      );
      const resolvedStateCity = resolveStateCityLabel(rawCity, rawArea);
      const resolvedLocality = resolveAreaLabel(rawArea, resolvedStateCity);
      const rawLat = Number(row?.latitude ?? meta.latitude ?? persistedUser?.latitude);
      const rawLng = Number(row?.longitude ?? meta.longitude ?? persistedUser?.longitude);
      const latitude =
        Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90
          ? Number(rawLat.toFixed(6))
          : undefined;
      const longitude =
        Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180
          ? Number(rawLng.toFixed(6))
          : undefined;

      const loadedProfile: UserProfile = {
        id: authUser.id,
        fullName: String(
          row?.full_name ||
            meta.full_name ||
            meta.name ||
            persistedUser?.fullName ||
            handle ||
            ''
        ),
        handle,
        username: handle,
        email:
          normalizedEmail && normalizedEmail !== 'test_sync@example.com'
            ? normalizedEmail
            : persistedUser?.email || '',
        stateCity: resolvedStateCity,
        locality: resolvedLocality,
        latitude,
        longitude,
        gender,
        vibes: Array.isArray(row?.vibes)
          ? (row.vibes as unknown[]).map(String)
          : Array.isArray(meta.interests)
          ? (meta.interests as unknown[]).map(String)
          : persistedUser?.vibes || ['Movies', 'Turf & Sports', 'Cafés'],
        bio: String(row?.bio || meta.bio || persistedUser?.bio || ''),
        auraColor: String(
          row?.aura_color || meta.aura_color || persistedUser?.auraColor || '#0052FF'
        ),
        photoUrl: String(
          row?.avatar_url ||
            row?.photo_url ||
            meta.photo_url ||
            persistedUser?.photoUrl ||
            ''
        ),
        avatarUrl: String(
          row?.avatar_url ||
            row?.photo_url ||
            meta.photo_url ||
            persistedUser?.avatarUrl ||
            ''
        ),
        photoTags: persistedUser?.photoTags || ['Travel', 'Coffee', 'Fitness'],
        isPhotoBlurred: false,
        agreedTerms18Plus: Boolean(
          termsAcceptedAt || row?.has_accepted_terms || persistedUser?.agreedTerms18Plus
        ),
        termsAcceptedAt,
        syncCoins: Number(row?.sync_coins ?? meta.sync_coins ?? persistedUser?.syncCoins ?? 100),
        syncScore: Number(row?.sync_score ?? meta.sync_score ?? persistedUser?.syncScore ?? 100),
        hasUnlimitedPass: false,
        registeredBlindDate: false,
        hasSeenOnboarding: Boolean(
          row?.has_seen_onboarding ?? persistedUser?.hasSeenOnboarding ?? true
        ),
      };

      setUser(loadedProfile);
      savePersistedUserSession(loadedProfile);
      setSelectedStateCity(loadedProfile.stateCity);
      setSelectedArea(loadedProfile.locality);
      if (hasCompletedSetup) {
        setShowOnboarding(false);
        setActiveTab('explore');
      } else {
        setOnboardingStartStep(2);
        setShowOnboarding(true);
      }
      return true;
    };

    const bootstrapFromSupabase = async () => {
      const persistedUser = loadPersistedUserSession();
      if (persistedUser && persistedUser.handle && !cancelled) {
        setUser(persistedUser);
        setSelectedStateCity(persistedUser.stateCity || 'Telangana / Hyderabad');
        setSelectedArea(
          persistedUser.locality || 'Nearby Place to All • Good Cafe/Bistro'
        );
        setShowOnboarding(false);
        setActiveTab((prev) => prev || 'explore');
      }

      if (!isSupabaseConfigured) {
        if (!cancelled) {
          setIsAuthBootstrapping(false);
        }
        return;
      }

      try {
        // Step 1: Fast local session check to prevent any onboarding screen flash for logged-in users
        const { data: sessionData } = await client.auth.getSession();
        const sessionUser = sessionData?.session?.user || null;

        if (sessionUser && !cancelled) {
          await applyAuthenticatedUserTransition(sessionUser, true);
        } else {
          // Step 2: Fallback verification via getUser() if session wasn't hydrated yet
          const { data: authData } = await client.auth.getUser();
          const authUser = authData?.user || null;
          if (authUser && !cancelled) {
            await applyAuthenticatedUserTransition(authUser, true);
          } else if (persistedUser && persistedUser.handle && !cancelled) {
            // Hydrate latest profile row from public.profiles for persisted fallback user
            const { data: dbRow } = await client
              .from('profiles')
              .select('*')
              .ilike('handle', persistedUser.handle)
              .limit(1)
              .maybeSingle();
            if (dbRow && !cancelled) {
              const r = dbRow as Record<string, unknown>;
              const hydrated: UserProfile = {
                ...persistedUser,
                id: String(r.id || persistedUser.id),
                fullName: String(r.full_name || persistedUser.fullName),
                bio: String(r.bio || persistedUser.bio || ''),
              };
              setUser(hydrated);
              savePersistedUserSession(hydrated);
            }
          }
        }
      } catch {
        // Unauthenticated visitor starts on Onboarding screen unless persistedUser exists
      } finally {
        if (!cancelled) {
          setIsAuthBootstrapping(false);
        }
      }

      // Run full auth flow diagnostic logger on app launch to inspect getSession(), verifySupabaseConnection(), and profile hydration
      void debugAuthFlowOnLaunch();

      if (!cancelled) {
        await runOneTimeSupabaseSanityTest();
        await refreshLiveSupabaseData();
      }
    };

    void bootstrapFromSupabase();

    if (!isSupabaseConfigured) {
      return () => {
        cancelled = true;
      };
    }

    // Listen for login/session transitions so signing in immediately switches to the main feed cleanly
    const { data: authListener } = client.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (
        (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') &&
        session?.user
      ) {
        void applyAuthenticatedUserTransition(
          session.user,
          event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED'
        );
      }
    });

    // Single, persistent, and resilient 'broadcasts' Realtime subscription with automatic reconnect-on-error:
    // Automatically re-initializes itself upon detecting a 1006 connection loss, CHANNEL_ERROR, TIMED_OUT, CLOSED,
    // or transport failure so the live feed always recovers without user intervention.
    const PERSISTENT_CHANNEL_NAME = 'broadcasts';
    let broadcastsChannel: ReturnType<typeof client.channel> | null = null;
    let reinitTimer: ReturnType<typeof setTimeout> | null = null;
    let isReinitializing = false;
    let consecutiveFailures = 0;

    const reinitializeBroadcastsSubscription = (reasonStatus: string, err?: unknown) => {
      if (cancelled || isReinitializing) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      isReinitializing = true;
      if (reinitTimer) {
        clearTimeout(reinitTimer);
        reinitTimer = null;
      }

      const errorText =
        typeof err === 'string'
          ? err
          : err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message || '')
          : '';
      const is1006OrTransportFailure =
        errorText.includes('1006') ||
        errorText.toLowerCase().includes('socket closed') ||
        errorText.toLowerCase().includes('transport') ||
        reasonStatus === 'CHANNEL_ERROR' ||
        reasonStatus === 'TIMED_OUT' ||
        reasonStatus === 'CLOSED';

      consecutiveFailures += 1;
      const recoveryDelayMs = is1006OrTransportFailure
        ? Math.min(10_000, 1_200 * Math.min(consecutiveFailures, 5))
        : 1_500;

      const report = classifyAndLogRealtimeChannelError(reasonStatus, err, {
        channelTopic: PERSISTENT_CHANNEL_NAME,
        retryAttempt: consecutiveFailures,
        nextBackoffMs: recoveryDelayMs,
      });

      if (report.category === 'TOKEN_EXPIRATION') {
        void client.auth.refreshSession();
      }

      const staleChannel = broadcastsChannel;
      broadcastsChannel = null;

      const teardownPromise = staleChannel
        ? client.removeChannel(staleChannel).catch(() => {})
        : Promise.resolve();

      void teardownPromise.finally(() => {
        if (cancelled) {
          isReinitializing = false;
          return;
        }
        reinitTimer = setTimeout(() => {
          reinitTimer = null;
          isReinitializing = false;
          if (!cancelled) {
            initializePersistentBroadcastsChannel();
          }
        }, recoveryDelayMs);
      });
    };

    const initializePersistentBroadcastsChannel = () => {
      if (cancelled || isReinitializing) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      if (broadcastsChannel) {
        const currentState = String(
          (broadcastsChannel as unknown as { state?: string })?.state || ''
        ).toUpperCase();
        if (currentState === 'JOINED' || currentState === 'JOINING') {
          return;
        }
        const stale = broadcastsChannel;
        broadcastsChannel = null;
        void client.removeChannel(stale).catch(() => {});
      }

      const channel = client
        .channel(PERSISTENT_CHANNEL_NAME)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'broadcasts' },
          (payload) => {
            if (cancelled) return;
            recordSupabaseStreamEvent('broadcasts', payload.eventType || 'CHANGE');

            if (payload.eventType === 'DELETE') {
              const oldRow = (payload.old || null) as Record<string, unknown> | null;
              const deletedId = oldRow?.id ? String(oldRow.id) : '';
              if (deletedId) {
                setBroadcasts((prev) => {
                  const next = prev.filter(
                    (b) => b.id !== deletedId && toDeterministicUuid(b.id) !== deletedId
                  );
                  broadcastCacheRef.current.broadcasts = next;
                  broadcastCacheRef.current.timestamp = Date.now();
                  return next;
                });
              }
              return;
            }

            const row = (payload.new || null) as Record<string, unknown> | null;
            if (row && row.id) {
              const rowId = String(row.id);
              const rowStatus = String(row.status || 'active').toLowerCase();
              const isShadowHidden = Boolean(row.is_shadow_hidden);
              const rowExpires =
                typeof row.expires_at === 'string' ? row.expires_at.trim() : '';
              const isRowExpired = Boolean(
                rowExpires &&
                  !Number.isNaN(Date.parse(rowExpires)) &&
                  new Date(rowExpires) <= new Date()
              );

              if (rowStatus !== 'active' || isShadowHidden || isRowExpired) {
                setBroadcasts((prev) => {
                  const next = prev.filter(
                    (b) => b.id !== rowId && toDeterministicUuid(b.id) !== rowId
                  );
                  broadcastCacheRef.current.broadcasts = next;
                  broadcastCacheRef.current.timestamp = Date.now();
                  return next;
                });
                return;
              }

              // Check if broadcast is already in memory; if so, update in-place and refresh cache timestamp
              const existsLocally = broadcastsRef.current.some(
                (b) => b.id === rowId || toDeterministicUuid(b.id) === rowId
              );
              if (existsLocally) {
                setBroadcasts((prev) => {
                  try {
                    const updated = prev.map((b) => {
                      try {
                        if (!b || (b.id !== rowId && toDeterministicUuid(b.id) !== rowId)) {
                          return b;
                        }
                        return {
                          ...b,
                          title: typeof row.title === 'string' ? row.title : b.title,
                          description:
                            typeof row.description === 'string' ? row.description : b.description,
                          venue: typeof row.venue === 'string' ? row.venue : b.venue,
                          area: typeof row.area === 'string' ? row.area : b.area,
                          spotsTotal:
                            typeof row.spots_total === 'number' ? row.spots_total : b.spotsTotal,
                          spotsFilled:
                            typeof row.spots_filled === 'number' ? row.spots_filled : b.spotsFilled,
                          scheduledTime:
                            typeof row.scheduled_time === 'string'
                              ? row.scheduled_time
                              : b.scheduledTime,
                          expires_at:
                            typeof row.expires_at === 'string' ? row.expires_at : b.expires_at,
                          status: 'active' as const,
                          completed: false,
                        };
                      } catch (itemErr) {
                        console.warn(
                          '[BlindSync Realtime] Skipping malformed broadcast update payload:',
                          itemErr
                        );
                        return b;
                      }
                    });
                    const ranked = sortBroadcastsByProximityPriority(
                      updated,
                      viewerLocationRef.current
                    );
                    broadcastCacheRef.current.broadcasts = ranked;
                    broadcastCacheRef.current.timestamp = Date.now();
                    return ranked;
                  } catch (err) {
                    console.warn('[BlindSync Realtime] Broadcast update mapping error:', err);
                    return prev;
                  }
                });
                return;
              }
            }

            // New broadcast inserted remotely: invalidate cache and fetch fresh hydrated record
            void refreshLiveSupabaseData({ force: true });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'broadcast_pings' },
          (payload) => {
            if (cancelled) return;
            recordSupabaseStreamEvent('broadcast_pings', payload.eventType || 'CHANGE');
            const pingRow = (payload.new || null) as Record<string, unknown> | null;
            if (pingRow && pingRow.broadcast_id && (pingRow.user_id || pingRow.sender_id)) {
              const targetBroadcastId = String(pingRow.broadcast_id);
              const senderUserId = String(pingRow.user_id || pingRow.sender_id);
              const rawStatus = String(pingRow.status || 'pending').toLowerCase();
              const normalizedStatus: BroadcastJoinRequest['status'] =
                rawStatus === 'accepted'
                  ? 'accepted'
                  : rawStatus === 'declined' || rawStatus === 'rejected' || rawStatus === 'passed'
                  ? 'passed'
                  : 'pending';

              let matchedExistingRequest = false;
              setBroadcasts((prev) => {
                try {
                  const updated = prev.map((b) => {
                    try {
                      if (
                        !b ||
                        (b.id !== targetBroadcastId &&
                          toDeterministicUuid(b.id) !== targetBroadcastId)
                      ) {
                        return b;
                      }
                      const existingReqs = Array.isArray(b.incomingRequests)
                        ? b.incomingRequests
                        : [];
                      const reqIndex = existingReqs.findIndex(
                        (r) =>
                          r &&
                          (r.id === String(pingRow.id || '') ||
                            String(r.applicantId || '').toLowerCase() ===
                              senderUserId.toLowerCase() ||
                            String(r.applicantHandle || '').toLowerCase() ===
                              senderUserId.toLowerCase())
                      );
                      if (reqIndex >= 0) {
                        matchedExistingRequest = true;
                        const updatedReqs = [...existingReqs];
                        updatedReqs[reqIndex] = {
                          ...updatedReqs[reqIndex],
                          status: normalizedStatus,
                        };
                        return {
                          ...b,
                          incomingRequests: updatedReqs,
                        };
                      }
                      return b;
                    } catch (itemErr) {
                      console.warn(
                        '[BlindSync Realtime] Skipping malformed ping update payload:',
                        itemErr
                      );
                      return b;
                    }
                  });
                  if (matchedExistingRequest) {
                    broadcastCacheRef.current.broadcasts = updated;
                    broadcastCacheRef.current.timestamp = Date.now();
                  }
                  return updated;
                } catch (err) {
                  console.warn('[BlindSync Realtime] Ping update mapping error:', err);
                  return prev;
                }
              });

              if (matchedExistingRequest) {
                return;
              }
            }
            void refreshLiveSupabaseData({ force: true });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'profiles' },
          (payload) => {
            if (cancelled) return;
            recordSupabaseStreamEvent('profiles', payload.eventType || 'CHANGE');
            void refreshLiveSupabaseData();
          }
        )
        .subscribe((status, err) => {
          if (cancelled || broadcastsChannel !== channel) return;
          const statusStr = String(status);
          recordSupabaseChannelStatus(statusStr);

          if (statusStr === 'SUBSCRIBED') {
            consecutiveFailures = 0;
            isReinitializing = false;
            if (reinitTimer) {
              clearTimeout(reinitTimer);
              reinitTimer = null;
            }
            return;
          }

          const errMsg =
            typeof err === 'string'
              ? err
              : err && typeof err === 'object' && 'message' in err
              ? String((err as { message?: unknown }).message || '')
              : '';

          if (
            statusStr === 'CHANNEL_ERROR' ||
            statusStr === 'TIMED_OUT' ||
            statusStr === 'CLOSED' ||
            errMsg.includes('1006')
          ) {
            reinitializeBroadcastsSubscription(statusStr, err);
          }
        });

      broadcastsChannel = channel;
    };

    const handleResumeConnection = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const chState = String(
        (broadcastsChannel as unknown as { state?: string })?.state || ''
      ).toUpperCase();
      if (!broadcastsChannel || (chState !== 'JOINED' && chState !== 'JOINING')) {
        consecutiveFailures = 0;
        isReinitializing = false;
        initializePersistentBroadcastsChannel();
      }
      // Respects the 30-second in-memory cache automatically
      void refreshLiveSupabaseData();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResumeConnection);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResumeConnection);
    }

    initializePersistentBroadcastsChannel();

    startRealtimeHeartbeatMonitor({
      onReconnectFailed: () => {
        if (cancelled) return;
        const chState = String(
          (broadcastsChannel as unknown as { state?: string })?.state || ''
        ).toUpperCase();
        if (!reinitTimer && !isReinitializing && chState !== 'JOINED' && chState !== 'JOINING') {
          reinitializeBroadcastsSubscription(
            'CHANNEL_ERROR',
            '1006 transport heartbeat watchdog recovery'
          );
        }
        void refreshLiveSupabaseData();
      },
    });

    return () => {
      cancelled = true;
      isReinitializing = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleResumeConnection);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResumeConnection);
      }
      if (reinitTimer) {
        clearTimeout(reinitTimer);
        reinitTimer = null;
      }
      stopRealtimeHeartbeatMonitor();
      authListener?.subscription?.unsubscribe();
      if (broadcastsChannel) {
        const chToRemove = broadcastsChannel;
        broadcastsChannel = null;
        void client.removeChannel(chToRemove).catch(() => {});
      }
    };
  }, [refreshLiveSupabaseData]);

  // Automatically mirror active user profile, broadcasts, waitlist, and chats to Supabase
  // Guarded with deduplication refs to prevent race conditions & redundant network calls
  useEffect(() => {
    const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
    if (cleanHandle.length < 3 || isSyncingProfileRef.current) {
      return;
    }

    const profileSyncKey = [
      cleanHandle,
      user.fullName || '',
      user.stateCity || '',
      user.locality || '',
      String(user.latitude ?? ''),
      String(user.longitude ?? ''),
      user.gender || '',
      (user.vibes || []).join(','),
      user.bio || '',
      user.auraColor || '',
      String(user.syncScore ?? 100),
      String(Boolean(user.hasSeenOnboarding)),
      String(Boolean(user.agreedTerms18Plus)),
    ].join('|');

    if (profileSyncKey === lastSyncedProfileKeyRef.current) {
      return;
    }

    lastSyncedProfileKeyRef.current = profileSyncKey;
    isSyncingProfileRef.current = true;

    void syncProfileToSupabase(user)
      .then((diag) => {
        if (diag.ok && diag.resolvedUserUuid && user.id !== diag.resolvedUserUuid) {
          setUser((prev) =>
            prev.id === diag.resolvedUserUuid ? prev : { ...prev, id: diag.resolvedUserUuid }
          );
        }
      })
      .finally(() => {
        isSyncingProfileRef.current = false;
      });
  }, [user]);

  useEffect(() => {
    if (broadcasts.length > 0 && !isCreatingBroadcastRef.current) {
      const cleanMyHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
      const meUuid = toDeterministicUuid(user.id || cleanMyHandle || 'user-live-01');
      for (const b of broadcasts) {
        const bHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
        const bHostUuid = toDeterministicUuid(b.hostId || bHostHandle || '');
        const isHostedByMe =
          b.hostId === user.id ||
          bHostUuid === meUuid ||
          (Boolean(cleanMyHandle) && bHostHandle === cleanMyHandle);
        if (!isHostedByMe) continue;

        const reqSig = (b.incomingRequests || [])
          .map((r) => `${r.id}:${r.status}`)
          .join(',');
        const syncKey = `${b.id}:${b.spotsFilled}:${Boolean(b.completed)}:${reqSig}`;
        if (!syncedBroadcastKeysRef.current.has(syncKey)) {
          syncedBroadcastKeysRef.current.add(syncKey);
          void syncBroadcastToSupabase(b, user);
        }
      }
    }
  }, [broadcasts, user]);

  useEffect(() => {
    if (waitlist.length > 0 && user.id) {
      for (const entry of waitlist) {
        if (entry.userId !== user.id) continue;
        const waitlistKey = `${entry.id}:${entry.status}:${entry.area}:${entry.bio}`;
        if (!syncedWaitlistKeysRef.current.has(waitlistKey)) {
          syncedWaitlistKeysRef.current.add(waitlistKey);
          void syncBlindDateRegistrationToSupabase(entry, user);
        }
      }
    }
  }, [waitlist, user]);

  useEffect(() => {
    if (chatRooms.length > 0 && user.id) {
      for (const room of chatRooms) {
        const roomKey = `${room.id}:${room.messages.length}:${Boolean(room.isUnmasked)}`;
        if (!syncedChatRoomKeysRef.current.has(roomKey)) {
          syncedChatRoomKeysRef.current.add(roomKey);
          const linked = broadcastsRef.current.find((b) => b.chatRoomId === room.id);
          void syncChatRoomToSupabase(room, user, linked?.id);
        }
      }
    }
  }, [chatRooms, user]);

  const verifyHandleOwnershipInSupabaseDebounced = useCallback(
    (
      requestedHandle: string,
      currentHandle: string,
      candidateUserId: string
    ): Promise<{ available: boolean; reason?: string }> => {
      if (handleCheckDebounceTimerRef.current) {
        clearTimeout(handleCheckDebounceTimerRef.current);
      }

      const seq = ++handleCheckSeqRef.current;

      return new Promise((resolve) => {
        handleCheckDebounceTimerRef.current = setTimeout(async () => {
          // If superseded by a newer handle check, allow continuation without false-positive error
          if (seq !== handleCheckSeqRef.current) {
            resolve({ available: true });
            return;
          }

          const cleanRequested = requestedHandle.trim().toLowerCase().replace(/^@/, '');
          const cleanCurrent = currentHandle.trim().toLowerCase().replace(/^@/, '');

          if (!cleanRequested || cleanRequested === cleanCurrent || !isSupabaseConfigured) {
            resolve({ available: true });
            return;
          }

          try {
            // 1. Explicitly resolve the current authenticated session user ID
            const { data: sessionData } = await supabase.auth.getSession();
            let sessionUserId = sessionData?.session?.user?.id || '';
            if (!sessionUserId) {
              const { data: userData } = await supabase.auth.getUser();
              sessionUserId = userData?.user?.id || '';
            }

            // 2. Explicitly query the Supabase `profiles` table for any row matching the handle
            const { data: existingProfile, error } = await supabase
              .from('profiles')
              .select('id, handle')
              .ilike('handle', cleanRequested)
              .maybeSingle();

            if (error || !existingProfile || !existingProfile.handle) {
              resolve({ available: true });
              return;
            }

            const ownerId = String(existingProfile.id || '');
            const deterministicSelfId = toDeterministicUuid(cleanRequested);

            // 3. Explicitly verify if the handle belongs to the current session user ID or active user state
            const belongsToCurrentUser =
              Boolean(sessionUserId && ownerId === sessionUserId) ||
              Boolean(candidateUserId && ownerId === candidateUserId) ||
              Boolean(user.id && ownerId === user.id) ||
              Boolean(
                (!sessionUserId || sessionUserId === deterministicSelfId) &&
                  ownerId === deterministicSelfId &&
                  (candidateUserId === deterministicSelfId || user.id === deterministicSelfId)
              );

            if (belongsToCurrentUser) {
              resolve({ available: true });
              return;
            }

            // Double-check with singleton helper to ensure cached session/handle mappings are respected
            const fallbackCheck = await checkHandleAvailabilityInSupabase(
              cleanRequested,
              cleanCurrent,
              sessionUserId || candidateUserId || user.id
            );

            if (fallbackCheck.available) {
              resolve({ available: true });
              return;
            }

            resolve({
              available: false,
              reason: `@${cleanRequested} is already taken by another user! Choose a different handle.`,
            });
          } catch {
            resolve({ available: true });
          }
        }, 180);
      });
    },
    [user.id]
  );

  const handleUpdateProfile = async (
    updates: Partial<UserProfile> & { isSignup?: boolean }
  ): Promise<boolean> => {
    const requestedHandle = updates.handle
      ? updates.handle.trim().replace(/^@/, '').toLowerCase()
      : '';
    const currentHandle = (user.handle || '').replace(/^@/, '').toLowerCase();
    const targetUserId = String(updates.id || user.id || '');

    // Perform debounced, explicit ownership check against Supabase `profiles` table
    // whenever a handle is provided and differs from the active handle
    if (requestedHandle && requestedHandle !== currentHandle) {
      const ownershipCheck = await verifyHandleOwnershipInSupabaseDebounced(
        requestedHandle,
        currentHandle,
        targetUserId
      );

      if (!ownershipCheck.available) {
        showToast(
          ownershipCheck.reason ||
            `@${requestedHandle} is already taken by another user! Choose a different handle.`,
          'error'
        );
        return false;
      }
    }

    try {
      const mergedUser: UserProfile = {
        ...user,
        ...updates,
        handle: requestedHandle || user.handle,
      };
      setUser(mergedUser);
      if (mergedUser.stateCity) setSelectedStateCity(mergedUser.stateCity);
      if (mergedUser.locality) setSelectedArea(mergedUser.locality);

      if (requestedHandle) {
        setRegisteredHandles((prev) => Array.from(new Set([...prev, requestedHandle])));
      }

      const profileDiag = await syncProfileToSupabase(mergedUser);
      if (profileDiag.resolvedUserUuid) {
        setUser((prev) => ({ ...prev, id: profileDiag.resolvedUserUuid }));
      }

      showToast('Profile saved to Supabase!', 'success');
      return true;
    } catch {
      showToast('Network error while saving profile to Supabase.', 'error');
      return false;
    }
  };

  const evaluateOnboardingWalkthrough = async (
    completedUser: UserProfile
  ): Promise<boolean> => {
    if (completedUser.hasSeenOnboarding === true) {
      return false;
    }

    try {
      const cleanHandle = (completedUser.handle || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      const candidateId = toDeterministicUuid(cleanHandle || completedUser.id);
      const { data: row } = await supabase
        .from('profiles')
        .select('*')
        .or(`id.eq.${candidateId},handle.eq.${cleanHandle}`)
        .limit(1)
        .maybeSingle();

      const rowRecord = row as Record<string, unknown> | null;
      if (rowRecord && rowRecord.has_seen_onboarding === true) {
        return false;
      }
    } catch {
      // fallback to showing walkthrough modal for first-time user
    }

    return true;
  };

  const handleCompleteOnboarding = async (
    updates: Partial<UserProfile> & { isSignup?: boolean }
  ): Promise<boolean> => {
    const requestedHandle = updates.handle
      ? updates.handle.trim().replace(/^@/, '').toLowerCase()
      : (user.handle || '').trim().replace(/^@/, '').toLowerCase();

    const nextUser: UserProfile = {
      ...user,
      ...updates,
      handle: requestedHandle,
      username: requestedHandle,
      agreedTerms18Plus: true,
      hasAcceptedTerms: true,
      termsAcceptedAt: updates.termsAcceptedAt || user.termsAcceptedAt || new Date().toISOString(),
    };

    // Transition into the app immediately so DB latency or schema differences never block entry
    setUser(nextUser);
    savePersistedUserSession(nextUser);
    if (nextUser.stateCity) setSelectedStateCity(nextUser.stateCity);
    if (nextUser.locality) setSelectedArea(nextUser.locality);
    if (requestedHandle) {
      setRegisteredHandles((prev) => Array.from(new Set([...prev, requestedHandle])));
    }
    setShowOnboarding(false);
    setActiveTab('explore');

    // Sync profile and refresh live Radar broadcasts asynchronously in the background
    void (async () => {
      try {
        const profileDiag = await syncProfileToSupabase(nextUser);
        if (profileDiag.resolvedUserUuid && profileDiag.resolvedUserUuid !== nextUser.id) {
          const updatedWithId = { ...nextUser, id: profileDiag.resolvedUserUuid };
          setUser(updatedWithId);
          savePersistedUserSession(updatedWithId);
        }
      } catch {
        // local session already active
      }
      void refreshLiveSupabaseData();
    })();

    // Show the 3-screen "HOW IT WORKS" walkthrough ONLY for first-time Sign Up users
    if (updates.isSignup === true) {
      void evaluateOnboardingWalkthrough(nextUser).then((shouldShowWalkthrough) => {
        if (shouldShowWalkthrough) {
          setShowWalkthroughModal(true);
        }
      });
    } else {
      setShowWalkthroughModal(false);
    }

    return true;
  };

  const handleLocationChange = (
    newStateCity: string,
    newAreaLabel: string,
    coords?: { latitude: number; longitude: number }
  ) => {
    const resolvedCity = resolveStateCityLabel(newStateCity, newAreaLabel);
    setSelectedStateCity(resolvedCity);
    setSelectedArea(newAreaLabel);
    setUser((prev) => {
      const nextUser: UserProfile = {
        ...prev,
        stateCity: resolvedCity,
        locality: newAreaLabel,
        latitude: coords?.latitude ?? prev.latitude,
        longitude: coords?.longitude ?? prev.longitude,
      };
      setBroadcasts((currentBroadcasts) => {
        const reRanked = sortBroadcastsByProximityPriority(currentBroadcasts, {
          stateCity: resolvedCity,
          area: newAreaLabel,
          user: nextUser,
          coords:
            typeof nextUser.latitude === 'number' && typeof nextUser.longitude === 'number'
              ? { lat: nextUser.latitude, lng: nextUser.longitude }
              : undefined,
        });
        evaluateProximityHapticsForFeed(reRanked, { forceLocationShift: true });
        return reRanked;
      });
      return nextUser;
    });
    showToast(`Location set to ${newAreaLabel} (${resolvedCity})`);
  };

  const handleCreateBroadcast = async (payload: {
    category: BroadcastItem['category'];
    title: string;
    description: string;
    venue: string;
    venueMapUri: string;
    area: string;
    city: string;
    scheduledTime: string;
    targetTimestamp: number;
    spotsNeeded: number;
    joinMode: 'instant' | 'request';
    duration_hours?: number;
    expires_at?: string;
    audience_filter?: BroadcastAudienceFilter;
    status?: 'active';
  }) => {
    // 1. Prevent concurrent / double-tap broadcast submissions
    if (isCreatingBroadcastRef.current) {
      showToast('Submitting your broadcast... please wait a moment.', 'error');
      return;
    }

    // 2. Validate user identity and required broadcast fields
    const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '') || 'you';
    const rawTitle = (payload.title || payload.description || '').trim();
    const rawVenue = (payload.venue || payload.area || selectedArea || '').trim();

    if (!rawTitle || !rawVenue) {
      showToast('Please enter both a plan title and a meeting spot!', 'error');
      return;
    }

    if (!user.id) {
      showToast('User profile ID is missing. Please save your profile first.', 'error');
      return;
    }

    const rawDuration = Number(payload.duration_hours ?? 4);
    if (!Number.isFinite(rawDuration) || rawDuration < 1 || rawDuration > 16) {
      showToast('Broadcast duration must be between 1 and 16 hours!', 'error');
      return;
    }
    const selectedDuration = Math.min(16, Math.max(1, Math.round(rawDuration)));
    const computedExpiresAt =
      payload.expires_at && !Number.isNaN(Date.parse(payload.expires_at))
        ? new Date(payload.expires_at).toISOString()
        : new Date(Date.now() + selectedDuration * 60 * 60 * 1000).toISOString();
    const selectedAudience: BroadcastAudienceFilter =
      payload.audience_filter === 'boys_only' || payload.audience_filter === 'girls_only'
        ? payload.audience_filter
        : 'all';

    const normalizedTitle = rawTitle.toUpperCase();
    const normalizedVenue = rawVenue.toLowerCase();

    // 3. Check current feed for duplicate active broadcast by the same user
    const localDuplicate = broadcasts.find((b) => {
      const bHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
      const isSameUser =
        b.hostId === user.id || (cleanHandle !== 'you' && bHandle === cleanHandle);
      const isSameTitle = (b.title || '').trim().toUpperCase() === normalizedTitle;
      const isSameVenue = (b.venue || '').trim().toLowerCase() === normalizedVenue;
      return !b.completed && isSameUser && isSameTitle && isSameVenue;
    });

    if (localDuplicate) {
      showToast(
        `You already have an active broadcast for "${normalizedTitle}" at ${rawVenue}!`,
        'error'
      );
      return;
    }

    isCreatingBroadcastRef.current = true;

    try {
      // 4. Ensure user profile is synced and check Supabase DB for duplicate active broadcast
      const profileDiag = await syncProfileToSupabase(user);
      const effectiveUserId = profileDiag.resolvedUserUuid || user.id;

      const dbDupCheck = await findDuplicateBroadcastInSupabase(
        { ...user, id: effectiveUserId },
        normalizedTitle,
        rawVenue
      );

      if (dbDupCheck.isDuplicate) {
        showToast(
          `You already have an active broadcast for "${normalizedTitle}" at ${rawVenue}!`,
          'error'
        );
        return;
      }

      // Deterministic IDs prevent duplicate database rows even if retried
      const deterministicKey = `bc-${cleanHandle}-${normalizedTitle.toLowerCase()}-${normalizedVenue}`;
      const newId = toDeterministicUuid(deterministicKey);
      const chatRoomId = toDeterministicUuid(`room-${deterministicKey}`);

      const resolvedBroadcastCity = resolveStateCityLabel(
        payload.city || selectedStateCity,
        payload.area || selectedArea
      );
      const resolvedBroadcastArea = resolveAreaLabel(
        payload.area || selectedArea,
        resolvedBroadcastCity
      );
      const uriCoords = extractCoordinatesFromMapUri(payload.venueMapUri);
      const venueLat = uriCoords?.lat ?? user.latitude;
      const venueLng = uriCoords?.lng ?? user.longitude;
      const fallbackMapQuery =
        typeof venueLat === 'number' && typeof venueLng === 'number'
          ? `${venueLat},${venueLng}`
          : `${rawVenue} ${resolvedBroadcastArea} ${resolvedBroadcastCity}`.trim();

      const newBroadcast: BroadcastItem = {
        id: newId,
        hostId: effectiveUserId,
        hostName: user.fullName || 'You',
        hostHandle: `@${cleanHandle}`,
        hostAge: 23,
        hostAura: user.auraColor || '#FF5500',
        category: payload.category || 'Sports & Turf',
        title: normalizedTitle,
        description: (payload.description || rawTitle).trim(),
        venue: rawVenue,
        venueAddress: `${rawVenue}, ${resolvedBroadcastArea}`.replace(/^,\s*/, ''),
        venueMapUri:
          payload.venueMapUri ||
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fallbackMapQuery)}`,
        venueLat,
        venueLng,
        area: resolvedBroadcastArea,
        city: resolvedBroadcastCity,
        distanceKm: 0.8,
        scheduledTime: payload.scheduledTime || 'Today, 7:00 PM',
        targetTimestamp: new Date(computedExpiresAt).getTime(),
        createdAtMs: Date.now(),
        spotsTotal: Number(payload.spotsNeeded || 4),
        spotsFilled: 1,
        joinMode: payload.joinMode || 'instant',
        joinedUserIds: [effectiveUserId],
        incomingRequests: [],
        chatRoomId,
        duration_hours: selectedDuration,
        expires_at: computedExpiresAt,
        audience_filter: selectedAudience,
        status: 'active',
      };

      const newChatRoom: ChatRoom = buildChatRoomFromBroadcast(newBroadcast);

      // Mark as synced before state update so useEffect does not double-write
      const syncKey = `${newBroadcast.id}:${newBroadcast.spotsFilled}:${Boolean(
        newBroadcast.completed
      )}:`;
      syncedBroadcastKeysRef.current.add(syncKey);

      // 5. Directly execute supabase.from('broadcasts').insert(...) including spots_total, spots_filled, scheduled_time, and join_mode
      const broadcastDiag = await syncBroadcastToSupabase(
        newBroadcast,
        { ...user, id: effectiveUserId },
        { preventDuplicateInsert: true, isNewInsert: true }
      );
      await syncChatRoomToSupabase(
        newChatRoom,
        { ...user, id: effectiveUserId },
        newBroadcast.id
      );

      if (!broadcastDiag.ok) {
        showToast(
          broadcastDiag.errorMessage || 'Could not insert broadcast into Supabase.',
          'error'
        );
        return;
      }

      setBroadcasts((prev) => {
        const filtered = prev.filter(
          (item) =>
            item.id !== newBroadcast.id &&
            !(
              !item.completed &&
              item.hostId === newBroadcast.hostId &&
              item.title.trim().toUpperCase() === newBroadcast.title.trim().toUpperCase() &&
              item.venue.trim().toLowerCase() === newBroadcast.venue.trim().toLowerCase()
            )
        );
        const ranked = sortBroadcastsByProximityPriority(
          [newBroadcast, ...filtered],
          viewerLocationRef.current
        );
        broadcastCacheRef.current = {
          ...broadcastCacheRef.current,
          timestamp: Date.now(),
          broadcasts: ranked,
        };
        return ranked;
      });

      setChatRooms((prev) => [
        newChatRoom,
        ...prev.filter((room) => room.id !== newChatRoom.id),
      ]);
      setActiveChatRoomId(newChatRoom.id);
      setActiveTab('explore');
      showToast(`Broadcast "${newBroadcast.title}" is now live on Supabase!`, 'success');
    } finally {
      isCreatingBroadcastRef.current = false;
    }
  };

  const handleJoinBroadcast = async (broadcast: BroadcastItem, quickNote?: string) => {
    const noteText =
      quickNote?.trim() || `Hey ${broadcast.hostName}! Count me in for ${broadcast.title}.`;

    const pingId = toDeterministicUuid(`ping-${broadcast.id}-${user.id}`);

    try {
      const existingReqs = (broadcast.incomingRequests || []).filter(
        (r) => r.applicantId !== user.id
      );
      const newRequest: BroadcastJoinRequest = {
        id: pingId,
        applicantId: user.id,
        applicantName: user.fullName || user.handle.replace(/^@/, '') || 'Member',
        applicantHandle: user.handle,
        applicantAura: user.auraColor || '#FF5500',
        note: noteText,
        timestamp: 'Just now',
        status: 'pending',
      };
      const updatedBroadcast: BroadcastItem = {
        ...broadcast,
        incomingRequests: [newRequest, ...existingReqs],
      };

      await syncBroadcastRequestToSupabase(
        pingId,
        broadcast.id,
        user,
        noteText,
        'pending',
        true
      );

      setBroadcasts((prev) => {
        const next = prev.map((item) =>
          item.id === broadcast.id ? updatedBroadcast : item
        );
        broadcastCacheRef.current = {
          ...broadcastCacheRef.current,
          timestamp: Date.now(),
          broadcasts: next,
        };
        return next;
      });
      showToast(
        `Requested to join "${broadcast.title}"! Pending follow request sent to ${broadcast.hostName}.`,
        'success'
      );
    } catch {
      showToast('Could not send join request. Please check your connection.', 'error');
    }
  };

  const handleIncomingRequest = async (
    broadcastId: string,
    requestId: string,
    action: 'accept' | 'pass'
  ) => {
    const nextStatus: 'accepted' | 'passed' = action === 'accept' ? 'accepted' : 'passed';
    const currentBroadcast = broadcasts.find((b) => b.id === broadcastId);
    const currentReq = (currentBroadcast?.incomingRequests || []).find(
      (r) => r.id === requestId
    );

    const buildApplicantProfile = (): UserProfile => ({
      ...user,
      id: currentReq?.applicantId || user.id,
      fullName: currentReq?.applicantName || user.fullName || 'Member',
      handle: currentReq?.applicantHandle || user.handle || 'member',
      auraColor: currentReq?.applicantAura || user.auraColor || '#0052FF',
    });

    try {
      setBroadcasts((prev) => {
        const next = prev.map((item) => {
          if (item.id !== broadcastId) return item;
          const nextReqs = (item.incomingRequests || []).map((r) =>
            r.id === requestId ? { ...r, status: nextStatus } : r
          );
          const nextFilled =
            action === 'accept' && item.spotsFilled < item.spotsTotal
              ? item.spotsFilled + 1
              : item.spotsFilled;
          const nextJoined =
            action === 'accept' && currentReq?.applicantId
              ? Array.from(new Set([...(item.joinedUserIds || []), currentReq.applicantId]))
              : item.joinedUserIds || [];
          const updatedItem: BroadcastItem = {
            ...item,
            incomingRequests: nextReqs,
            spotsFilled: nextFilled,
            joinedUserIds: nextJoined,
          };
          void syncBroadcastToSupabase(updatedItem, user);
          return updatedItem;
        });
        broadcastCacheRef.current = {
          ...broadcastCacheRef.current,
          timestamp: Date.now(),
          broadcasts: next,
        };
        return next;
      });

      await syncBroadcastRequestToSupabase(
        requestId,
        broadcastId,
        buildApplicantProfile(),
        currentReq?.note || 'Count me in!',
        nextStatus
      );

      if (action === 'accept' && currentBroadcast) {
        if (currentReq?.applicantId) {
          await confirmIncomingFollowRequestInSupabase(
            user.id,
            currentReq.applicantId,
            {
              fullName: currentReq.applicantName,
              handle: currentReq.applicantHandle,
              auraColor: currentReq.applicantAura,
              broadcastId: currentBroadcast.id,
              broadcastTitle: currentBroadcast.title,
              broadcastVenue: currentBroadcast.venue,
              broadcastTime: currentBroadcast.scheduledTime,
              eventBadge: currentBroadcast.category,
            }
          );
        }
        let linkedRoom = chatRooms.find((r) => r.id === currentBroadcast.chatRoomId);
        if (!linkedRoom) {
          linkedRoom = buildChatRoomFromBroadcast(currentBroadcast);
          setChatRooms((prev) => [linkedRoom!, ...prev]);
        }
        void syncChatRoomToSupabase(linkedRoom, user, currentBroadcast.id);
        showToast('Accepted request! Meetup spot confirmed & chat unlocked.', 'success');
      } else {
        showToast('Passed on incoming request.', 'success');
      }
    } catch {
      showToast('Could not update request status. Please try again.', 'error');
    }
  };

  const handleRegisterBlindDate = async (payload: {
    genderCategory: 'Boys' | 'Girls' | 'Transgender';
    preferredArea: string;
    note: string;
  }) => {
    try {
      const updatedUser: UserProfile = {
        ...user,
        registeredBlindDate: true,
      };
      const newEntry: BlindDateEntry = {
        id: toDeterministicUuid(`bd-${user.id}-${payload.genderCategory}`),
        userId: user.id,
        displayName: user.fullName || 'You',
        handle: user.handle || 'you',
        age: 23,
        genderCategory: payload.genderCategory,
        city: user.stateCity || selectedStateCity,
        area: payload.preferredArea || user.locality || selectedArea,
        vibes: user.vibes.slice(0, 3),
        auraColor: user.auraColor || '#FF5500',
        bio: payload.note || 'Looking for an intentional first conversation over coffee.',
        photoTags: user.photoTags || [],
        isBlurred: true,
        status: 'waiting',
        unmaskProgress: 1,
        submittedAt: 'Just now',
      };
      setUser(updatedUser);
      setWaitlist((prev) => [newEntry, ...prev.filter((w) => w.userId !== user.id)]);
      await syncProfileToSupabase(updatedUser);
      await syncBlindDateRegistrationToSupabase(newEntry, updatedUser);
      showToast('Status updated to WAITING on Blind Date (18+) waitlist!', 'success');
    } catch {
      showToast('Could not register for Blind Date waitlist. Please try again.', 'error');
    }
  };

  const handleSendMessage = async (
    roomId: string,
    text: string,
    recommendedVenue?: string
  ) => {
    const linkedBroadcast = broadcasts.find((b) => b.chatRoomId === roomId);

    try {
      setChatRooms((prev) =>
        prev.map((r) => {
          if (r.id !== roomId) return r;
          const cleanHandle = (user.handle || 'you').replace(/^@/, '');
          const nextMsg = {
            id: toDeterministicUuid(`msg-${roomId}-${Date.now()}`),
            senderId: user.id,
            senderAlias: r.isUnmasked ? `@${cleanHandle}` : user.fullName || 'You',
            senderRealHandle: `@${cleanHandle}`,
            senderAura: user.auraColor || '#FF5500',
            text: text || `Let's meet at ${recommendedVenue}!`,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            }),
            recommendedVenue,
            isRead: false,
            readAt: null,
          };
          const nextCount = r.messageCount + 1;
          const updatedRoom: ChatRoom = {
            ...r,
            messageCount: nextCount,
            isLocked: false,
            messages: [...r.messages, nextMsg],
          };
          void syncChatRoomToSupabase(updatedRoom, user, linkedBroadcast?.id);
          return updatedRoom;
        })
      );
      showToast('Message saved & synced to Supabase.', 'success');
    } catch {
      showToast('Could not send message. Please check your connection.', 'error');
    }
  };

  const handleRequestUnmask = async (roomId: string) => {
    const linkedBroadcast = broadcasts.find((b) => b.chatRoomId === roomId);

    try {
      setChatRooms((prev) =>
        prev.map((r) => {
          if (r.id !== roomId) return r;
          const updatedRoom: ChatRoom = {
            ...r,
            isUnmasked: true,
            handleSwapState: 'confirmed',
          };
          void syncChatRoomToSupabase(updatedRoom, user, linkedBroadcast?.id);
          return updatedRoom;
        })
      );
      showToast('Mutual @handles confirmed & revealed!', 'success');
    } catch {
      showToast('Could not unmask handles right now. Please try again.', 'error');
    }
  };

  const handleUnlockUnlimitedPass = async () => {
    try {
      const updatedUser: UserProfile = { ...user, hasUnlimitedPass: true };
      setUser(updatedUser);
      setChatRooms((prev) => prev.map((r) => ({ ...r, isLocked: false, maxMessages: 999 })));
      await syncProfileToSupabase(updatedUser);
      showToast('7-Day Unlimited Pass Activated!', 'success');
    } catch {
      showToast('Could not activate pass. Please check your connection.', 'error');
    }
  };

  const handleSubmitReview = async (
    broadcastId: string,
    _rating: number,
    _feedback: string
  ) => {
    try {
      const updatedUser: UserProfile = {
        ...user,
        syncCoins: (user.syncCoins || 0) + 25,
        syncScore: Math.min(100, (user.syncScore || 100) + 2),
      };
      setUser(updatedUser);
      setBroadcasts((prev) =>
        prev.map((b) => {
          if (b.id !== broadcastId) return b;
          const updated: BroadcastItem = { ...b, completed: true, reviewed: true };
          void syncBroadcastToSupabase(updated, updatedUser);
          return updated;
        })
      );
      await syncProfileToSupabase(updatedUser);
      showToast('+25 Sync Coins credited & synced!', 'success');
    } catch {
      showToast('Could not submit review. Please try again.', 'error');
    }
  };

  // ========================================================================
  // STARTING LOGO SPLASH SCREEN — Pure Logo Fade In & Out Only
  // Hold splash while initial Supabase auth check completes to prevent onboarding flash
  // ========================================================================
  if (showSplash || isAuthBootstrapping) {
    return (
      <div
        onClick={() => {
          setShowSplash(false);
          setIsAuthBootstrapping(false);
        }}
        className="min-h-screen w-full bg-[#0052FF] flex items-center justify-center p-6 select-none cursor-pointer"
      >
        <img
          src="/assets/aistudio/blindsync_full_logo.png"
          alt="BlindSync"
          className="w-80 sm:w-96 max-w-[90vw] h-auto object-contain splash-fade-in-out"
        />
      </div>
    );
  }

  if (showOnboarding) {
    return (
      <>
        <OnboardingFlow
          user={user}
          registeredHandles={registeredHandles}
          initialMode={onboardingMode}
          initialStep={onboardingStartStep}
          onComplete={handleCompleteOnboarding}
          onShowToast={showToast}
          onBackToSplash={() => {
            if (user.handle) {
              setShowOnboarding(false);
            } else {
              setShowSplash(true);
            }
          }}
        />
        {toastMessage && (
          <div
            role="alert"
            className={`fixed bottom-6 right-4 z-[70] max-w-xs neo-card rounded-2xl px-4 py-2.5 flex items-center gap-2 ${
              toastVariant === 'error' ? 'bg-[#FF4D4D] text-white' : 'bg-[#88FF22] text-black'
            }`}
          >
            {toastVariant === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-white shrink-0 stroke-[2.5]" />
            ) : (
              <Sparkles className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
            )}
            <span className="text-xs sm:text-sm font-extrabold">{toastMessage}</span>
          </div>
        )}
      </>
    );
  }

  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

  const mainContent = (
    <div className="min-h-screen w-full bg-[#0052FF] text-black cobalt-doodle-bg flex flex-col pb-24 transition-colors duration-200">
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* ==================================================================== */}
      {/* POST-SIGNUP 3-STEP WALKTHROUGH MODAL (After Terms & Conditions)      */}
      {/* ==================================================================== */}
      <OnboardingModal
        user={user}
        isOpen={showWalkthroughModal}
        onComplete={() => {
          setShowWalkthroughModal(false);
          setUser((prev) => ({ ...prev, hasSeenOnboarding: true }));
          setActiveTab('explore');
        }}
      />

      {/* ==================================================================== */}
      {/* TOP BAR: BLINDSYNC Brand Text PNG on Left + Pink Bell Button on Right */}
      {/* ==================================================================== */}
      <header className="sticky top-0 z-30 bg-[#0052FF]/95 backdrop-blur-xs px-4 sm:px-6 pt-2 pb-1 transition-colors duration-200">
        <div className="max-w-2xl mx-auto">
          <BrandLogo
            layout="inline"
            showNotification={notificationsEnabled && hasLiveUnreadOrPending}
            onLogoClick={() => setActiveTab('blind_hub')}
            onNotificationClick={() => setIsHeartDrawerOpen(true)}
          />
        </div>
      </header>

      {/* ==================================================================== */}
      {/* MAIN CONTENT VIEWPORT                                                */}
      {/* ==================================================================== */}
      <main className="max-w-2xl w-full mx-auto px-4 sm:px-6 py-3 flex-1">
        {isAdminRoute ? (
          <CommandCentreView
            onBackToRadar={() => {
              setIsAdminRoute(false);
              setActiveTab('explore');
              if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
                window.history.pushState({ blindsyncNav: true }, '', '/');
              }
            }}
            onShowToast={showToast}
            onDataMutated={() => {
              void refreshLiveSupabaseData({ force: true });
            }}
          />
        ) : (
          <>
            {activeTab === 'explore' && (
          <ExploreFeedView
            user={user}
            broadcasts={broadcasts.filter(
              (b) =>
                !b.completed &&
                (b.status || 'active') === 'active' &&
                (!b.expires_at || new Date(b.expires_at) > new Date()) &&
                !isBroadcastStalePast4Hours(b)
            )}
            selectedStateCity={selectedStateCity}
            selectedArea={selectedArea}
            onChangeLocation={handleLocationChange}
            onOpenCreateModal={(prefill) => {
              setCreateModalPrefill(prefill || {});
              setIsCreateModalOpen(true);
            }}
            onJoinBroadcast={handleJoinBroadcast}
            onHandleIncomingRequest={handleIncomingRequest}
            onOpenChat={(roomId) => {
              setActiveChatRoomId(roomId);
              setActiveTab('chats');
            }}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'blind_hub' && (
          <BlindHubView
            user={user}
            waitlist={waitlist}
            broadcasts={broadcasts}
            selectedStateCity={selectedStateCity}
            selectedArea={selectedArea}
            onRegisterBlindDate={handleRegisterBlindDate}
            onOpenChatRoom={(roomId) => {
              setActiveChatRoomId(roomId);
              setActiveTab('chats');
            }}
            onOpenCreateBroadcast={() => {
              setCreateModalPrefill({});
              setIsCreateModalOpen(true);
            }}
          />
        )}

        {activeTab === 'chats' && (
          <ChatCoordinationView
            user={user}
            chatRooms={chatRooms}
            broadcasts={broadcasts}
            activeRoomId={activeChatRoomId}
            onSelectRoom={setActiveChatRoomId}
            onSendMessage={handleSendMessage}
            onRequestUnmask={handleRequestUnmask}
            onUnlockUnlimitedPass={handleUnlockUnlimitedPass}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'activity' && (
          <ActivityView
            user={user}
            broadcasts={broadcasts}
            onOpenChat={(roomId) => {
              setActiveChatRoomId(roomId);
              setActiveTab('chats');
            }}
            onSubmitReview={handleSubmitReview}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            user={user}
            broadcasts={broadcasts}
            registeredHandles={registeredHandles}
            notificationsEnabled={notificationsEnabled}
            onToggleNotifications={handleToggleNotifications}
            onUpdateProfile={handleUpdateProfile}
            onOpenChat={(roomId) => {
              setActiveChatRoomId(roomId);
              setActiveTab('chats');
            }}
            onLogout={() => {
              clearPersistedUserSession();
              void supabase?.auth.signOut();
              setUser(FALLBACK_USER);
              setOnboardingMode('login');
              setOnboardingStartStep(1);
              setShowOnboarding(true);
            }}
            onDeleteAccount={async (reason, details) => {
              const deletedHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
              clearPersistedUserSession();
              const res = await deleteUserAccountFromSupabase(user, reason, details);
              if (!res.ok) {
                showToast(
                  res.errorMessage || 'Could not delete account from Supabase. Please try again.',
                  'error'
                );
                return false;
              }

              // Remove user's broadcasts, waitlist entries, and handle from live React state
              setBroadcasts((prev) =>
                prev.filter((b) => {
                  const bHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
                  return b.hostId !== user.id && (!deletedHandle || bHandle !== deletedHandle);
                })
              );
              setWaitlist((prev) => prev.filter((w) => w.userId !== user.id));
              if (deletedHandle) {
                setRegisteredHandles((prev) =>
                  prev.filter((h) => h.toLowerCase().replace(/^@/, '') !== deletedHandle)
                );
              }

              lastSyncedProfileKeyRef.current = '';
              setUser(FALLBACK_USER);
              setOnboardingMode('signup');
              setOnboardingStartStep(1);
              setShowOnboarding(true);
              showToast('Your account and all Supabase records have been permanently deleted.', 'success');
              return true;
            }}
          />
        )}
          </>
        )}
      </main>

      {/* ==================================================================== */}
      {/* 5-TAB BOTTOM NAVIGATION BAR (Explore, Activity, Blind Hub, Chats, Profile) */}
      {/* ==================================================================== */}
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 bg-[#FCFBF4] border-t-[3px] border-black transition-colors duration-200"
      >
        <div className="max-w-2xl mx-auto px-2 h-16 grid grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => setActiveTab('explore')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              activeTab === 'explore'
                ? 'text-[#FF5500] font-extrabold'
                : 'text-black font-semibold'
            }`}
          >
            <Compass className="w-5 h-5 stroke-[2.3]" />
            <span className="text-[11px] mt-0.5 whitespace-nowrap">Explore</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('activity')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              activeTab === 'activity'
                ? 'text-[#FF5500] font-extrabold'
                : 'text-black font-semibold'
            }`}
          >
            <HeartHandshake className="w-5 h-5 stroke-[2.3]" />
            <span className="text-[11px] mt-0.5 whitespace-nowrap">Activity</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('blind_hub')}
            className={`flex flex-col items-center justify-center py-1 px-2 rounded-2xl transition-all cursor-pointer ${
              activeTab === 'blind_hub'
                ? 'bg-[#FF5500] text-black font-extrabold border-2 border-black shadow-[2px_2px_0px_#000] -translate-y-1'
                : 'text-black font-semibold'
            }`}
          >
            <Target className="w-5 h-5 stroke-[2.5]" />
            <span className="text-[11px] mt-0.5 whitespace-nowrap">Blind Hub</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              activeTab === 'chats'
                ? 'text-[#FF5500] font-extrabold'
                : 'text-black font-semibold'
            }`}
          >
            <MessageCircle className="w-5 h-5 stroke-[2.3]" />
            <span className="text-[11px] mt-0.5 whitespace-nowrap">Chats</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              activeTab === 'profile'
                ? 'text-[#FF5500] font-extrabold'
                : 'text-black font-semibold'
            }`}
          >
            <User className="w-5 h-5 stroke-[2.3]" />
            <span className="text-[11px] mt-0.5 whitespace-nowrap">Profile</span>
          </button>
        </div>
      </nav>

      {/* ==================================================================== */}
      {/* NOTIFICATION DRAWER                                                  */}
      {/* ==================================================================== */}
      {isHeartDrawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md neo-card rounded-[28px] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-[#FF4081] border-2 border-black flex items-center justify-center">
                  <BellRing className="w-5 h-5 text-white" />
                </div>
                <h3 className="font-marker text-xl uppercase">WEEKEND BLINDOUT ALERTS</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsHeartDrawerOpen(false)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs sm:text-sm font-bold text-black">
              <div className="p-4 rounded-2xl bg-[#FFF9E6] border-2 border-black shadow-[3px_3px_0px_#000] space-y-2">
                <div className="inline-block px-2.5 py-0.5 rounded-full bg-[#FFB800] border border-black font-condensed font-black text-[11px] uppercase text-black">
                  ⚡ BROADCAST #001: BLINDHUB EXCLUSIVE
                </div>
                <div className="font-condensed font-black text-xl uppercase text-black leading-tight">
                  First BlindHub Event: Nov 22nd!
                </div>
                <p className="text-xs font-extrabold text-[#FF4081]">
                  Registrations close on Nov 19th! (Strict Gate)
                </p>
                <a
                  href="https://binary.so/alkNddA"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full neo-btn-orange rounded-xl py-2.5 px-4 font-condensed font-black text-base uppercase flex items-center justify-center cursor-pointer text-center no-underline"
                >
                  REGISTER NOW! ➔
                </a>
              </div>

              {broadcasts.length > 0 ? (
                broadcasts.slice(0, 2).map((b) => (
                  <div
                    key={b.id}
                    className="p-3.5 rounded-2xl bg-white border-2 border-black shadow-[2px_2px_0px_#000]"
                  >
                    <div className="text-[10px] font-extrabold uppercase text-[#0052FF]">
                      LIVE BROADCAST • {b.category.toUpperCase()}
                    </div>
                    <p className="mt-0.5">
                      {b.hostName} posted &ldquo;{b.title}&rdquo; at {b.venue} ({b.scheduledTime}).
                    </p>
                  </div>
                ))
              ) : (
                <div className="p-3.5 rounded-2xl bg-white border-2 border-black shadow-[2px_2px_0px_#000]">
                  <div className="text-[10px] font-extrabold uppercase text-[#0052FF]">
                    YOUR BLINDHOOD IS LIVE NOW
                  </div>
                  <p className="mt-0.5">
                    No fake broadcasts — drop your first real meetup plan in Explore or register for the Weekend Blindout!
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setIsHeartDrawerOpen(false);
                setActiveTab('blind_hub');
              }}
              className="w-full bg-white border-2 border-black shadow-[3px_3px_0px_#000] hover:bg-[#FFB800] rounded-xl py-2.5 font-condensed font-black text-base uppercase cursor-pointer"
            >
              OPEN BLIND HUB ➔
            </button>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* CREATE BROADCAST MODAL                                               */}
      {/* ==================================================================== */}
      <CreateBroadcastModal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          setCreateModalPrefill({});
        }}
        defaultLocality={selectedArea}
        defaultCity={selectedStateCity}
        userGender={user.gender}
        initialVenue={createModalPrefill.venue}
        initialMapUri={createModalPrefill.venueMapUri}
        initialCategory={createModalPrefill.category}
        onCreate={handleCreateBroadcast}
        onShowToast={showToast}
      />

      {/* Floating Feedback Toast */}
      {toastMessage && (
        <div
          role="alert"
          className={`fixed bottom-20 right-4 z-[70] max-w-xs neo-card rounded-2xl px-4 py-2.5 flex items-center gap-2 ${
            toastVariant === 'error' ? 'bg-[#FF4D4D] text-white' : 'bg-[#88FF22] text-black'
          }`}
        >
          {toastVariant === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-white shrink-0 stroke-[2.5]" />
          ) : (
            <Sparkles className="w-4 h-4 text-black shrink-0 stroke-[2.5]" />
          )}
          <span className="text-xs sm:text-sm font-extrabold">{toastMessage}</span>
        </div>
      )}
    </div>
  );

  return mapsApiKey ? (
    <APIProvider apiKey={mapsApiKey} libraries={['places', 'marker']}>
      {mainContent}
    </APIProvider>
  ) : (
    mainContent
  );
}
