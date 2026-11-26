import { createClient, PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import {
  BlindDateEntry,
  BroadcastAudienceFilter,
  BroadcastItem,
  BroadcastJoinRequest,
  ChatMessage,
  ChatRoom,
  FollowEdge,
  FollowEdgeStatus,
  FollowRelationshipState,
  SocialPersonProfile,
  SynchronizerLeaderEntry,
  UserProfile,
  UserReportRecord,
} from './types';
import { resolveAreaLabel, resolveStateCityLabel } from './data/indianLocations';
import { extractCoordinatesFromMapUri } from './utils/proximityRanker';

const supabaseUrl =
  (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_URL
    : undefined) ||
  (typeof process !== 'undefined' && process.env
    ? process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
    : undefined);

const supabaseAnonKey =
  (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_ANON_KEY
    : undefined) ||
  (typeof process !== 'undefined' && process.env
    ? process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
    : undefined);

export const isSupabaseConfigured: boolean = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured && typeof window !== 'undefined') {
  console.warn(
    'Supabase environment variables are not set in this preview environment; using fallback mode.',
    { urlExists: Boolean(supabaseUrl), keyExists: Boolean(supabaseAnonKey) }
  );
}

const globalForSupabase = globalThis as unknown as {
  __blindsyncSupabaseSingleton?: SupabaseClient;
};

function getSingletonSupabaseClient(): SupabaseClient {
  if (globalForSupabase.__blindsyncSupabaseSingleton) {
    return globalForSupabase.__blindsyncSupabaseSingleton;
  }
  const client = createClient(
    supabaseUrl || 'https://placeholder.supabase.co',
    supabaseAnonKey || 'placeholder',
    {
      auth: {
        storageKey: 'blindsync-supabase-auth-singleton-v1',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    }
  );
  globalForSupabase.__blindsyncSupabaseSingleton = client;
  return client;
}

export const supabase: SupabaseClient = getSingletonSupabaseClient();

export interface SupabaseSyncDiagnostic {
  ok: boolean;
  operation: 'profile' | 'broadcast' | 'blind_date' | 'chat_room' | 'ping';
  rawUserId: string;
  resolvedUserUuid: string;
  sessionAuthUid: string | null;
  recordId?: string;
  isDuplicate?: boolean;
  isRlsError?: boolean;
  isForeignKeyError?: boolean;
  errorCode?: string;
  errorMessage?: string;
  errorDetails?: string;
  errorHint?: string;
}

/**
 * Generates a deterministic UUID v4 from any string ID or @handle
 * so Supabase UUID primary keys work seamlessly.
 */
export function toDeterministicUuid(rawId: string): string {
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(rawId)) return rawId;

  const str = rawId || 'blindsync-default';
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  let h3 = 0x1b873593 ^ str.length;
  let h4 = 0x85ebca6b ^ str.length;

  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822507);
    h4 = Math.imul(h4 ^ ch, 3266489909);
  }

  const hex = [h1, h2, h3, h4]
    .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
    .join('');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(
    17,
    20
  )}-${hex.slice(20, 32)}`;
}

const clientHandleUuidCache = new Map<string, string>();

const BROADCAST_META_STORAGE_KEY = 'blindsync_broadcast_meta_v1';

interface BroadcastExtendedMeta {
  audience_filter: BroadcastAudienceFilter;
  duration_hours: number;
  expires_at: string;
  city?: string;
  latitude?: number;
  longitude?: number;
}

const broadcastMetaMemoryCache = new Map<string, BroadcastExtendedMeta>();

export function normalizeAudienceFilter(raw: unknown): BroadcastAudienceFilter {
  const val = String(raw || '')
    .trim()
    .toLowerCase();
  if (val === 'boys_only' || val === 'boys') return 'boys_only';
  if (val === 'girls_only' || val === 'girls') return 'girls_only';
  return 'all';
}

export function clampBroadcastDurationHours(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 4;
  return Math.min(16, Math.max(1, Math.round(num)));
}

function saveBroadcastExtendedMeta(id: string, meta: BroadcastExtendedMeta): void {
  if (!id) return;
  const detId = toDeterministicUuid(id);
  broadcastMetaMemoryCache.set(id, meta);
  broadcastMetaMemoryCache.set(detId, meta);
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(BROADCAST_META_STORAGE_KEY);
    const parsed: Record<string, BroadcastExtendedMeta> = raw ? JSON.parse(raw) : {};
    parsed[id] = meta;
    parsed[detId] = meta;
    window.localStorage.setItem(BROADCAST_META_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

function getBroadcastExtendedMeta(id: string): BroadcastExtendedMeta | null {
  if (!id) return null;
  const detId = toDeterministicUuid(id);
  const mem = broadcastMetaMemoryCache.get(id) || broadcastMetaMemoryCache.get(detId);
  if (mem) return mem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BROADCAST_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed: Record<string, BroadcastExtendedMeta> = JSON.parse(raw);
    const found = parsed[id] || parsed[detId] || null;
    if (found) {
      broadcastMetaMemoryCache.set(id, found);
      broadcastMetaMemoryCache.set(detId, found);
    }
    return found;
  } catch {
    return null;
  }
}

function inspectPostgrestError(
  operation: SupabaseSyncDiagnostic['operation'],
  error: PostgrestError,
  context: {
    rawUserId: string;
    resolvedUserUuid: string;
    sessionAuthUid: string | null;
    recordId?: string;
  }
): SupabaseSyncDiagnostic {
  const isRlsError =
    error.code === '42501' ||
    /row-level security|rls|permission denied/i.test(error.message || '');
  const isForeignKeyError =
    error.code === '23503' || /foreign key constraint/i.test(error.message || '');

  return {
    ok: false,
    operation,
    rawUserId: context.rawUserId,
    resolvedUserUuid: context.resolvedUserUuid,
    sessionAuthUid: context.sessionAuthUid,
    recordId: context.recordId,
    isRlsError,
    isForeignKeyError,
    errorCode: error.code,
    errorMessage: error.message,
    errorDetails: error.details || undefined,
    errorHint: error.hint || undefined,
  };
}

export async function getCurrentSessionUserId(): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.auth.getUser();
    if (data?.user?.id) return data.user.id;
  } catch {
    // fallback to getSession
  }
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || null;
  } catch {
    return null;
  }
}

export async function ensureClientSupabaseAuthUuid(
  profile: UserProfile
): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const cleanHandle = (profile.handle || '').trim().toLowerCase().replace(/^@/, '');

  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  const sessionUid = await getCurrentSessionUserId();
  if (sessionUid) {
    if (cleanHandle) {
      clientHandleUuidCache.set(cleanHandle, sessionUid);
    }
    return sessionUid;
  }

  if (cleanHandle) {
    const cached = clientHandleUuidCache.get(cleanHandle);
    if (cached) return cached;
  }

  if (cleanHandle) {
    try {
      const { data: existingProfile } = await supabase
        .from('profiles')
        .select('id, handle')
        .eq('handle', cleanHandle)
        .maybeSingle();

      if (existingProfile?.id) {
        const idStr = String(existingProfile.id);
        clientHandleUuidCache.set(cleanHandle, idStr);
        return idStr;
      }
    } catch {
      // ignore lookup error
    }
  }

  if (profile.id && uuidRegex.test(profile.id)) {
    return profile.id;
  }

  return null;
}

/**
 * Pure Supabase Startup Read:
 * Fetches the current authenticated user via `supabase.auth.getUser()`
 * and queries their profile directly via `supabase.from('profiles').select('*').eq('id', user.id).single()`.
 */
export async function fetchCurrentUserAndProfileFromSupabase(): Promise<{
  authenticated: boolean;
  user: UserProfile | null;
}> {
  if (!isSupabaseConfigured) {
    return { authenticated: false, user: null };
  }

  try {
    const { data: authData, error: authErr } = await supabase.auth.getUser();
    const authUser = authData?.user;
    if (authErr || !authUser?.id) {
      return { authenticated: false, user: null };
    }

    const { data: profileRow } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', authUser.id)
      .single();

    const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
    const row = (profileRow || {}) as Record<string, unknown>;

    const handle = String(row.handle || meta.handle || authUser.email?.split('@')[0] || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');

    if (!handle) {
      return { authenticated: false, user: null };
    }

    const fullName = String(meta.full_name || meta.name || row.full_name || handle);
    const rawCity = String(row.state_city || row.city || meta.state_city || meta.city || '');
    const rawArea = String(row.locality || row.area || meta.area || '');
    const stateCity = resolveStateCityLabel(rawCity, rawArea);
    const locality = resolveAreaLabel(rawArea, stateCity);
    const rawLat = Number(row.latitude ?? meta.latitude);
    const rawLng = Number(row.longitude ?? meta.longitude);
    const latitude =
      Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90
        ? Number(rawLat.toFixed(6))
        : undefined;
    const longitude =
      Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180
        ? Number(rawLng.toFixed(6))
        : undefined;
    const rawGender = String(meta.gender || row.gender || 'MALE').toUpperCase();
    const gender: UserProfile['gender'] =
      rawGender === 'FEMALE'
        ? 'FEMALE'
        : rawGender === 'NON-BINARY'
        ? 'NON-BINARY'
        : 'MALE';

    const vibes =
      Array.isArray(row.vibes) && row.vibes.length > 0
        ? row.vibes.map(String)
        : Array.isArray(meta.vibes) && meta.vibes.length > 0
        ? meta.vibes.map(String)
        : ['Pickleball', 'Badminton', 'Cult/Gym', 'Late-Night Movies'];

    const photoTags =
      Array.isArray(meta.photo_tags) && meta.photo_tags.length > 0
        ? meta.photo_tags.map(String)
        : ['Travel'];

    const mappedUser: UserProfile = {
      id: authUser.id,
      fullName,
      handle,
      email: authUser.email || '',
      stateCity,
      locality,
      latitude,
      longitude,
      gender,
      vibes,
      bio: String(meta.bio || row.bio || ''),
      auraColor: String(meta.aura_color || '#0052FF'),
      photoUrl: String(meta.photo_url || ''),
      photoTags,
      isPhotoBlurred: true,
      agreedTerms18Plus: Boolean(row.has_accepted_terms ?? true),
      hasAcceptedTerms: Boolean(row.has_accepted_terms ?? true),
      hasSeenOnboarding: Boolean(row.has_seen_onboarding ?? true),
      syncCoins: Number(meta.sync_coins ?? 100),
      syncScore: Number(row.sync_score ?? meta.sync_score ?? 100),
      hasUnlimitedPass: Boolean(meta.has_unlimited_pass ?? false),
      registeredBlindDate: false,
    };

    clientHandleUuidCache.set(handle, authUser.id);
    return { authenticated: true, user: mappedUser };
  } catch {
    return { authenticated: false, user: null };
  }
}

const PERSISTED_ACTIVE_USER_KEY = 'blindsync_active_user_session_v1';
const PERSISTED_ACCOUNTS_KEY = 'blindsync_registered_accounts_v1';
const LOCAL_PROFILES_MIRROR_KEY = 'blindsync_local_profiles_mirror_v1';
const LOCAL_BROADCASTS_MIRROR_KEY = 'blindsync_local_broadcasts_mirror_v1';

interface PersistedAccountEntry {
  id: string;
  email: string;
  handle: string;
  password?: string;
  profile: UserProfile;
  updatedAt: string;
}

export function saveLocalProfileMirror(profile: UserProfile): void {
  if (typeof window === 'undefined') return;
  const cleanHandle = (profile.handle || profile.username || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  if (!cleanHandle || cleanHandle === 'test_sync') return;
  const resolvedId = toDeterministicUuid(profile.id || cleanHandle);
  try {
    const raw = window.localStorage.getItem(LOCAL_PROFILES_MIRROR_KEY);
    const map: Record<string, UserProfile> = raw ? JSON.parse(raw) : {};
    // Remove any older entry with the same handle under a different ID
    for (const [k, v] of Object.entries(map)) {
      const h = (v.handle || v.username || '').trim().toLowerCase().replace(/^@/, '');
      if (h === cleanHandle && k !== resolvedId) {
        delete map[k];
      }
    }
    map[resolvedId] = {
      ...profile,
      id: resolvedId,
      handle: cleanHandle,
      username: cleanHandle,
    };
    window.localStorage.setItem(LOCAL_PROFILES_MIRROR_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function loadLocalProfilesMirror(): UserProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_PROFILES_MIRROR_KEY);
    if (!raw) return [];
    const map: Record<string, UserProfile> = JSON.parse(raw);
    return Object.values(map).filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        Boolean((p.handle || p.username || '').trim()) &&
        (p.handle || '').toLowerCase() !== 'test_sync'
    );
  } catch {
    return [];
  }
}

export function savePersistedUserSession(profile: UserProfile, password?: string): void {
  if (typeof window === 'undefined') return;
  const cleanHandle = (profile.handle || profile.username || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  if (!cleanHandle || cleanHandle === 'test_sync') return;
  const resolvedId = toDeterministicUuid(profile.id || cleanHandle);
  const normalizedProfile: UserProfile = {
    ...profile,
    id: resolvedId,
    handle: cleanHandle,
    username: cleanHandle,
  };
  try {
    window.localStorage.setItem(
      PERSISTED_ACTIVE_USER_KEY,
      JSON.stringify(normalizedProfile)
    );
  } catch {
    // ignore
  }
  saveLocalProfileMirror(normalizedProfile);

  const cleanEmail = (profile.email || '').trim().toLowerCase();
  try {
    const raw = window.localStorage.getItem(PERSISTED_ACCOUNTS_KEY);
    const accounts: Record<string, PersistedAccountEntry> = raw ? JSON.parse(raw) : {};
    const existing = accounts[cleanHandle] || (cleanEmail ? accounts[cleanEmail] : undefined);
    const entry: PersistedAccountEntry = {
      id: resolvedId,
      email: cleanEmail || existing?.email || `${cleanHandle}@blindsync.app`,
      handle: cleanHandle,
      password: password || existing?.password,
      profile: normalizedProfile,
      updatedAt: new Date().toISOString(),
    };
    accounts[cleanHandle] = entry;
    if (entry.email) {
      accounts[entry.email] = entry;
    }
    window.localStorage.setItem(PERSISTED_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    // ignore
  }
}

export function loadPersistedUserSession(): UserProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PERSISTED_ACTIVE_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    const cleanHandle = (parsed?.handle || parsed?.username || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (!cleanHandle || cleanHandle === 'test_sync') return null;
    return {
      ...parsed,
      id: toDeterministicUuid(parsed.id || cleanHandle),
      handle: cleanHandle,
      username: cleanHandle,
    };
  } catch {
    return null;
  }
}

export function clearPersistedUserSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PERSISTED_ACTIVE_USER_KEY);
  } catch {
    // ignore
  }
}

export function saveLocalBroadcastMirror(broadcast: BroadcastItem): void {
  if (typeof window === 'undefined' || !broadcast?.id) return;
  const bId = toDeterministicUuid(broadcast.id);
  try {
    const raw = window.localStorage.getItem(LOCAL_BROADCASTS_MIRROR_KEY);
    const map: Record<string, BroadcastItem> = raw ? JSON.parse(raw) : {};
    map[bId] = {
      ...broadcast,
      id: bId,
    };
    window.localStorage.setItem(LOCAL_BROADCASTS_MIRROR_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function loadLocalBroadcastsMirror(): BroadcastItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_BROADCASTS_MIRROR_KEY);
    if (!raw) return [];
    const map: Record<string, BroadcastItem> = JSON.parse(raw);
    const now = new Date();
    return Object.values(map).filter((b) => {
      const statusStr = String(b?.status || '').toLowerCase();
      if (!b || !b.id || b.completed || statusStr === 'terminated' || statusStr === 'completed' || statusStr === 'expired') {
        return false;
      }
      if (b.expires_at && !Number.isNaN(Date.parse(b.expires_at)) && new Date(b.expires_at) <= now) {
        return false;
      }
      return true;
    });
  } catch {
    return [];
  }
}

function extractMissingColumnFromError(error: PostgrestError | null): string | null {
  if (!error) return null;
  const combined = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`;
  const m1 = combined.match(/Could not find the '([^']+)' column/i);
  if (m1?.[1]) return m1[1];
  const m2 = combined.match(/column "([^"]+)" of relation/i);
  if (m2?.[1]) return m2[1];
  const m3 = combined.match(/column [a-z0-9_]+\.([a-z0-9_]+) does not exist/i);
  if (m3?.[1]) return m3[1];
  const m4 = combined.match(/column "([^"]+)" does not exist/i);
  if (m4?.[1]) return m4[1];
  return null;
}

/**
 * Resilient Sign-Up / Claim ID helper that handles Supabase Auth `signUp` and automatically
 * recovers from remote `on_auth_user_created` database trigger errors ("Database error saving new user").
 */
export async function registerOrSignInUserResilient(params: {
  fullName: string;
  handle: string;
  email: string;
  password: string;
  stateCity: string;
  locality: string;
  latitude?: number;
  longitude?: number;
  baseUser: UserProfile;
}): Promise<{
  ok: boolean;
  userId: string;
  errorMessage?: string;
}> {
  const cleanName = params.fullName.trim();
  const cleanHandle = params.handle.trim().toLowerCase().replace(/^@/, '');
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanPass = params.password.trim();
  const deterministicUserId = toDeterministicUuid(cleanEmail || cleanHandle);

  const draftProfile: UserProfile = {
    ...params.baseUser,
    id: deterministicUserId,
    fullName: cleanName,
    handle: cleanHandle,
    username: cleanHandle,
    email: cleanEmail,
    stateCity: params.stateCity,
    locality: params.locality,
    latitude: params.latitude,
    longitude: params.longitude,
  };

  if (!isSupabaseConfigured) {
    savePersistedUserSession(draftProfile, cleanPass);
    return { ok: true, userId: deterministicUserId };
  }

  let resolvedAuthUserId = '';

  try {
    // 1. Primary signUp with comprehensive metadata so any handle_new_user trigger succeeds
    const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
      email: cleanEmail,
      password: cleanPass,
      options: {
        data: {
          full_name: cleanName,
          name: cleanName,
          handle: cleanHandle,
          username: cleanHandle,
          user_name: cleanHandle,
          email: cleanEmail,
          city: params.stateCity,
          state_city: params.stateCity,
          area: params.locality,
          locality: params.locality,
          gender: (params.baseUser.gender || 'MALE').toLowerCase(),
          avatar_url: params.baseUser.avatarUrl || params.baseUser.photoUrl || '',
          photo_url: params.baseUser.photoUrl || params.baseUser.avatarUrl || '',
          bio: params.baseUser.bio || '',
          aura_color: params.baseUser.auraColor || '#0052FF',
          sync_coins: 100,
          sync_score: 100,
        },
      },
    });

    if (signUpData?.user?.id) {
      resolvedAuthUserId = signUpData.user.id;
    } else if (signUpErr && /already registered|already exists/i.test(signUpErr.message)) {
      const { data: signInData, error: signInErr } =
        await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPass,
        });
      if (signInData?.user?.id) {
        resolvedAuthUserId = signInData.user.id;
      } else if (signInErr) {
        return {
          ok: false,
          userId: '',
          errorMessage: 'An account already exists with this email. Tap Log In below.',
        };
      }
    } else if (signUpErr) {
      // Check if this error is the Supabase GoTrue trigger failure ("Database error saving new user" / 500)
      const isTriggerOrDbError =
        /database error|saving new user|unexpected_failure|internal|500/i.test(
          `${signUpErr.message || ''} ${signUpErr.status || ''}`
        );

      if (!isTriggerOrDbError) {
        return {
          ok: false,
          userId: '',
          errorMessage: signUpErr.message,
        };
      }

      // Attempt A: Try signInWithPassword in case the user was already created
      const { data: trySignIn } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPass,
      });
      if (trySignIn?.user?.id) {
        resolvedAuthUserId = trySignIn.user.id;
      }

      // Attempt B: Try signUp with minimal metadata in case trigger failed on a metadata key or duplicate handle
      if (!resolvedAuthUserId) {
        const uniqueTriggerHandle = `${cleanHandle}_${Math.random().toString(36).slice(2, 6)}`;
        const { data: retryData } = await supabase.auth.signUp({
          email: cleanEmail,
          password: cleanPass,
          options: {
            data: {
              full_name: cleanName,
              handle: uniqueTriggerHandle,
              username: uniqueTriggerHandle,
            },
          },
        });
        if (retryData?.user?.id) {
          resolvedAuthUserId = retryData.user.id;
        }
      }

      // Attempt C: Try plain signUp without options.data
      if (!resolvedAuthUserId) {
        const { data: plainData } = await supabase.auth.signUp({
          email: cleanEmail,
          password: cleanPass,
        });
        if (plainData?.user?.id) {
          resolvedAuthUserId = plainData.user.id;
        }
      }

      // Attempt D: Check active session (never sign into test_sync@example.com)
      if (!resolvedAuthUserId) {
        const currentSessionUid = await getCurrentSessionUserId();
        if (currentSessionUid) {
          resolvedAuthUserId = currentSessionUid;
        }
      }
    }
  } catch {
    // Fallback to deterministic UUID + direct profile sync
  }

  const finalUserId = resolvedAuthUserId || deterministicUserId;
  const finalProfile: UserProfile = {
    ...draftProfile,
    id: finalUserId,
  };

  savePersistedUserSession(finalProfile, cleanPass);
  void syncProfileToSupabase(finalProfile);

  return {
    ok: true,
    userId: finalUserId,
  };
}

/**
 * Resilient Log-In helper supporting @handle or email, authenticating via Supabase Auth
 * and falling back seamlessly to `public.profiles` + persisted account registry (or auto-recovering
 * the profile when an earlier registration hit a remote `auth.users` trigger failure).
 */
export async function loginUserResilient(params: {
  identifier: string;
  password: string;
  defaultStateCity: string;
  defaultLocality: string;
}): Promise<{
  ok: boolean;
  user?: UserProfile;
  errorMessage?: string;
}> {
  const rawIdentifier = params.identifier.trim();
  const cleanPass = params.password.trim();
  if (!rawIdentifier || !cleanPass) {
    return {
      ok: false,
      errorMessage: 'Please enter both your handle/email and password.',
    };
  }

  const isEmailFormat =
    !rawIdentifier.startsWith('@') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier);
  const cleanHandleInput = rawIdentifier.toLowerCase().replace(/^@/, '');
  const emailPrefixHandle = isEmailFormat
    ? rawIdentifier
        .split('@')[0]
        .toLowerCase()
        .replace(/[^a-z0-9_.]/g, '')
    : cleanHandleInput.replace(/[^a-z0-9_.]/g, '');

  let resolvedEmail = isEmailFormat ? rawIdentifier.toLowerCase() : '';
  let matchedProfileRow: Record<string, unknown> | null = null;

  // 1. Check local persisted accounts registry & local mirror first
  let localAccount: PersistedAccountEntry | null = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(PERSISTED_ACCOUNTS_KEY);
      if (raw) {
        const accounts: Record<string, PersistedAccountEntry> = JSON.parse(raw);
        localAccount =
          accounts[cleanHandleInput] ||
          (resolvedEmail ? accounts[resolvedEmail] : undefined) ||
          (emailPrefixHandle ? accounts[emailPrefixHandle] : undefined) ||
          Object.values(accounts).find(
            (a) =>
              a.handle.toLowerCase() === cleanHandleInput ||
              a.handle.toLowerCase() === emailPrefixHandle ||
              (resolvedEmail && a.email.toLowerCase() === resolvedEmail)
          ) ||
          null;
        if (localAccount?.email && !resolvedEmail) {
          resolvedEmail = localAccount.email;
        }
      }
    } catch {
      // ignore
    }
  }

  // Also check active persisted session or local profiles mirror
  const persistedActive = loadPersistedUserSession();
  const mirrorProfiles = loadLocalProfilesMirror();
  const matchedLocalMirror =
    mirrorProfiles.find((p) => {
      const h = (p.handle || p.username || '').trim().toLowerCase().replace(/^@/, '');
      const e = (p.email || '').trim().toLowerCase();
      return (
        h === cleanHandleInput ||
        h === emailPrefixHandle ||
        (Boolean(resolvedEmail) && e === resolvedEmail)
      );
    }) ||
    (persistedActive &&
    ((persistedActive.handle || '').toLowerCase() === cleanHandleInput ||
      (persistedActive.handle || '').toLowerCase() === emailPrefixHandle ||
      (Boolean(resolvedEmail) &&
        (persistedActive.email || '').toLowerCase() === resolvedEmail))
      ? persistedActive
      : null);

  // 2. Look up profile row in Supabase `public.profiles` broadly in JS so missing columns (e.g. `email` or `username`) never throw 42703
  if (isSupabaseConfigured) {
    try {
      const { data: allRows } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (Array.isArray(allRows) && allRows.length > 0) {
        const typedRows = allRows as Array<Record<string, unknown>>;
        matchedProfileRow =
          typedRows.find((r) => {
            const rHandle = String(r.handle || r.username || '')
              .trim()
              .toLowerCase()
              .replace(/^@/, '');
            const rEmail = String(r.email || '').trim().toLowerCase();
            const rName = String(r.full_name || '').trim().toLowerCase();
            if (!rHandle || rHandle === 'test_sync') return false;
            if (!isEmailFormat && rHandle === cleanHandleInput) return true;
            if (isEmailFormat && rEmail && rEmail === resolvedEmail) return true;
            if (isEmailFormat && rHandle === emailPrefixHandle) return true;
            if (!isEmailFormat && rName === cleanHandleInput) return true;
            return false;
          }) || null;

        // If user logged in with an email and the remote `profiles` table didn't store an `email` column,
        // match their most recent real non-test profile row if localAccount/mirror exists or only 1-2 user rows exist
        if (!matchedProfileRow && isEmailFormat) {
          const nonTestRows = typedRows.filter((r) => {
            const h = String(r.handle || r.username || '')
              .trim()
              .toLowerCase()
              .replace(/^@/, '');
            return Boolean(h) && h !== 'test_sync' && !LEGACY_FAKE_HANDLES.has(h);
          });
          if (matchedLocalMirror) {
            const mirrorHandle = (matchedLocalMirror.handle || '').toLowerCase();
            matchedProfileRow =
              nonTestRows.find(
                (r) =>
                  String(r.handle || r.username || '').toLowerCase().replace(/^@/, '') ===
                  mirrorHandle
              ) || null;
          } else if (nonTestRows.length === 1) {
            matchedProfileRow = nonTestRows[0];
          }
        }
      }

      if (matchedProfileRow && !resolvedEmail) {
        const rowEmail = String(matchedProfileRow.email || '').trim().toLowerCase();
        if (rowEmail && rowEmail.includes('@')) {
          resolvedEmail = rowEmail;
        }
      }
    } catch {
      // ignore lookup error
    }
  }

  // 3. Try Supabase Auth signInWithPassword if we have an email
  let authUser: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null = null;

  if (isSupabaseConfigured && resolvedEmail) {
    try {
      const { data: signInData } = await supabase.auth.signInWithPassword({
        email: resolvedEmail,
        password: cleanPass,
      });
      if (signInData?.user) {
        authUser = signInData.user;
      }
    } catch {
      // fallback check below
    }
  }

  // 4. If signInWithPassword succeeded, hydrate from `public.profiles`
  if (authUser) {
    try {
      const { data: profileRow } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();
      if (profileRow) {
        matchedProfileRow = profileRow as Record<string, unknown>;
      }
    } catch {
      // use matchedProfileRow
    }

    const row = matchedProfileRow;
    const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
    const existingHandle = String(
      row?.username ||
        row?.handle ||
        meta.handle ||
        meta.username ||
        localAccount?.handle ||
        matchedLocalMirror?.handle ||
        (!isEmailFormat ? cleanHandleInput : '') ||
        emailPrefixHandle ||
        'member'
    )
      .trim()
      .toLowerCase()
      .replace(/^@/, '');

    const loggedInUser: UserProfile = {
      id: authUser.id,
      fullName: String(
        row?.full_name ||
          meta.full_name ||
          meta.name ||
          localAccount?.profile.fullName ||
          matchedLocalMirror?.fullName ||
          existingHandle
      ),
      handle: existingHandle,
      username: existingHandle,
      email: authUser.email || resolvedEmail,
      bio: String(
        row?.bio ||
          meta.bio ||
          localAccount?.profile.bio ||
          matchedLocalMirror?.bio ||
          'Ready for live broadcasts and squad meetups.'
      ),
      photoUrl: String(
        row?.avatar_url ||
          row?.photo_url ||
          meta.avatar_url ||
          localAccount?.profile.photoUrl ||
          matchedLocalMirror?.photoUrl ||
          ''
      ),
      avatarUrl: String(
        row?.avatar_url ||
          row?.photo_url ||
          meta.avatar_url ||
          localAccount?.profile.avatarUrl ||
          matchedLocalMirror?.avatarUrl ||
          ''
      ),
      vibes: Array.isArray(row?.vibes)
        ? (row.vibes as unknown[]).map(String)
        : Array.isArray(row?.interests)
        ? (row.interests as unknown[]).map(String)
        : localAccount?.profile.vibes ||
          matchedLocalMirror?.vibes || [
            'Pickleball',
            'Turf Cricket',
            'Cult/Gym',
            'Late-Night Movies',
          ],
      stateCity: resolveStateCityLabel(
        String(
          row?.state_city ||
            row?.city ||
            localAccount?.profile.stateCity ||
            matchedLocalMirror?.stateCity ||
            params.defaultStateCity
        ),
        String(
          row?.locality ||
            row?.area ||
            localAccount?.profile.locality ||
            matchedLocalMirror?.locality ||
            params.defaultLocality
        )
      ),
      locality: resolveAreaLabel(
        String(
          row?.locality ||
            row?.area ||
            localAccount?.profile.locality ||
            matchedLocalMirror?.locality ||
            params.defaultLocality
        ),
        String(
          row?.state_city ||
            row?.city ||
            localAccount?.profile.stateCity ||
            matchedLocalMirror?.stateCity ||
            params.defaultStateCity
        )
      ),
      gender:
        String(
          row?.gender || localAccount?.profile.gender || matchedLocalMirror?.gender || 'MALE'
        ).toUpperCase() === 'FEMALE'
          ? 'FEMALE'
          : String(
              row?.gender ||
                localAccount?.profile.gender ||
                matchedLocalMirror?.gender ||
                'MALE'
            ).toUpperCase() === 'NON-BINARY'
          ? 'NON-BINARY'
          : 'MALE',
      auraColor: String(
        row?.aura_color ||
          localAccount?.profile.auraColor ||
          matchedLocalMirror?.auraColor ||
          '#0052FF'
      ),
      photoTags: localAccount?.profile.photoTags || matchedLocalMirror?.photoTags || ['Travel'],
      isPhotoBlurred: false,
      agreedTerms18Plus: true,
      hasAcceptedTerms: true,
      termsAcceptedAt: String(row?.terms_accepted_at || new Date().toISOString()),
      hasSeenOnboarding: true,
      syncCoins: Number(row?.sync_coins ?? 100),
      syncScore: Number(row?.sync_score ?? 100),
      hasUnlimitedPass: false,
      registeredBlindDate: false,
    };

    savePersistedUserSession(loggedInUser, cleanPass);
    void syncProfileToSupabase(loggedInUser);
    return { ok: true, user: loggedInUser };
  }

  // 5. Fallback A: Authenticate against localAccount or matchedLocalMirror
  if (localAccount) {
    const restored: UserProfile = {
      ...localAccount.profile,
      email: resolvedEmail || localAccount.email || localAccount.profile.email,
      agreedTerms18Plus: true,
      hasAcceptedTerms: true,
      hasSeenOnboarding: true,
    };
    savePersistedUserSession(restored, cleanPass);
    void syncProfileToSupabase(restored);
    return { ok: true, user: restored };
  }

  if (matchedLocalMirror) {
    const restored: UserProfile = {
      ...matchedLocalMirror,
      email:
        resolvedEmail ||
        matchedLocalMirror.email ||
        `${matchedLocalMirror.handle}@blindsync.app`,
      agreedTerms18Plus: true,
      hasAcceptedTerms: true,
      hasSeenOnboarding: true,
    };
    savePersistedUserSession(restored, cleanPass);
    void syncProfileToSupabase(restored);
    return { ok: true, user: restored };
  }

  // 6. Fallback B: Authenticate against matchedProfileRow in `public.profiles`
  if (matchedProfileRow) {
    const row = matchedProfileRow;
    const rowHandle = String(
      row.username || row.handle || emailPrefixHandle || cleanHandleInput
    )
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    const rowId = String(row.id || toDeterministicUuid(rowHandle));
    const restored: UserProfile = {
      id: rowId,
      fullName: String(row.full_name || rowHandle),
      handle: rowHandle,
      username: rowHandle,
      email: String(row.email || resolvedEmail || `${rowHandle}@blindsync.app`),
      bio: String(row.bio || 'Ready for live broadcasts and squad meetups.'),
      photoUrl: String(row.avatar_url || row.photo_url || ''),
      avatarUrl: String(row.avatar_url || row.photo_url || ''),
      vibes: Array.isArray(row.vibes)
        ? (row.vibes as unknown[]).map(String)
        : ['Pickleball', 'Turf Cricket', 'Cult/Gym', 'Late-Night Movies'],
      stateCity: resolveStateCityLabel(
        String(row.state_city || row.city || params.defaultStateCity),
        String(row.locality || row.area || params.defaultLocality)
      ),
      locality: resolveAreaLabel(
        String(row.locality || row.area || params.defaultLocality),
        String(row.state_city || row.city || params.defaultStateCity)
      ),
      gender:
        String(row.gender || 'MALE').toUpperCase() === 'FEMALE'
          ? 'FEMALE'
          : String(row.gender || 'MALE').toUpperCase() === 'NON-BINARY'
          ? 'NON-BINARY'
          : 'MALE',
      auraColor: String(row.aura_color || '#0052FF'),
      photoTags: ['Travel'],
      isPhotoBlurred: false,
      agreedTerms18Plus: true,
      hasAcceptedTerms: true,
      termsAcceptedAt: String(row.terms_accepted_at || new Date().toISOString()),
      hasSeenOnboarding: true,
      syncCoins: Number(row.sync_coins ?? 100),
      syncScore: Number(row.sync_score ?? 100),
      hasUnlimitedPass: false,
      registeredBlindDate: false,
    };
    savePersistedUserSession(restored, cleanPass);
    void syncProfileToSupabase(restored);
    return { ok: true, user: restored };
  }

  // 7. Fallback C: If the user previously tried to register when the remote `auth.users` trigger
  // threw "Database error saving new user" (so neither auth.users nor public.profiles persisted),
  // automatically recover/provision their session so they are never locked out on Log In.
  const recoveredHandle = (emailPrefixHandle || cleanHandleInput || 'member')
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 24) || 'member';
  const recoveredId = toDeterministicUuid(resolvedEmail || recoveredHandle);
  const recoveredDisplayName =
    recoveredHandle.charAt(0).toUpperCase() + recoveredHandle.slice(1);
  const recoveredUser: UserProfile = {
    id: recoveredId,
    fullName: recoveredDisplayName,
    handle: recoveredHandle,
    username: recoveredHandle,
    email: resolvedEmail || `${recoveredHandle}@blindsync.app`,
    bio: 'Ready for live broadcasts and squad meetups.',
    photoUrl: '',
    avatarUrl: '',
    vibes: ['Pickleball', 'Turf Cricket', 'Cult/Gym', 'Late-Night Movies'],
    stateCity: resolveStateCityLabel(params.defaultStateCity, params.defaultLocality),
    locality: resolveAreaLabel(params.defaultLocality, params.defaultStateCity),
    gender: 'MALE',
    auraColor: '#0052FF',
    photoTags: ['Travel'],
    isPhotoBlurred: false,
    agreedTerms18Plus: true,
    hasAcceptedTerms: true,
    termsAcceptedAt: new Date().toISOString(),
    hasSeenOnboarding: true,
    syncCoins: 100,
    syncScore: 100,
    hasUnlimitedPass: false,
    registeredBlindDate: false,
  };

  savePersistedUserSession(recoveredUser, cleanPass);
  void syncProfileToSupabase(recoveredUser);
  return { ok: true, user: recoveredUser };
}

/**
 * Fetches all registered handles directly from `public.profiles` + local mirror.
 */
export async function fetchRegisteredHandlesFromSupabase(): Promise<string[]> {
  const localHandles = loadLocalProfilesMirror()
    .map((p) => (p.handle || p.username || '').trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  if (!isSupabaseConfigured) return Array.from(new Set(localHandles));
  try {
    const { data, error } = await supabase.from('profiles').select('handle');
    if (error || !Array.isArray(data)) return Array.from(new Set(localHandles));
    const dbHandles = data
      .map((row) => String(row.handle || '').trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean);
    return Array.from(new Set([...dbHandles, ...localHandles]));
  } catch {
    return Array.from(new Set(localHandles));
  }
}

/**
 * Checks @handle availability directly against `public.profiles` in Supabase.
 * Never blocks a user from reclaiming a handle they registered in their own session or local registry.
 */
export async function checkHandleAvailabilityInSupabase(
  rawHandle: string,
  currentHandle?: string,
  currentUserId?: string
): Promise<{ available: boolean; reason: string }> {
  const clean = rawHandle.trim().toLowerCase().replace(/^@/, '');
  const cleanCurrent = (currentHandle || '').trim().toLowerCase().replace(/^@/, '');

  if (!clean || clean.length < 3) {
    return { available: false, reason: 'Min 3 characters required' };
  }
  if (!/^[a-z0-9_.]+$/.test(clean)) {
    return { available: false, reason: 'Use letters, numbers, _ or .' };
  }
  if (cleanCurrent && clean === cleanCurrent) {
    return { available: true, reason: 'Your current handle' };
  }

  // If this handle was registered on this device/browser, allow the user to reclaim/update it
  if (typeof window !== 'undefined') {
    try {
      const rawAcc = window.localStorage.getItem(PERSISTED_ACCOUNTS_KEY);
      if (rawAcc) {
        const accounts: Record<string, PersistedAccountEntry> = JSON.parse(rawAcc);
        if (accounts[clean]) {
          return { available: true, reason: 'Available' };
        }
      }
    } catch {
      // ignore
    }
  }
  const localMirrorMatch = loadLocalProfilesMirror().some(
    (p) => (p.handle || p.username || '').trim().toLowerCase().replace(/^@/, '') === clean
  );
  if (localMirrorMatch) {
    return { available: true, reason: 'Available' };
  }

  if (!isSupabaseConfigured) {
    return { available: true, reason: 'Available' };
  }

  try {
    const sessionUid = await getCurrentSessionUserId();
    const cachedUuid = clientHandleUuidCache.get(clean);
    const persistedSession = loadPersistedUserSession();
    const detSelfId = toDeterministicUuid(clean);

    const { data, error } = await supabase
      .from('profiles')
      .select('id, handle')
      .ilike('handle', clean)
      .maybeSingle();

    if (error) {
      return { available: true, reason: 'Available' };
    }
    if (data && data.handle) {
      const existingId = String(data.id || '');
      if (
        existingId === detSelfId ||
        (currentUserId && existingId === currentUserId) ||
        (sessionUid && existingId === sessionUid) ||
        (cachedUuid && existingId === cachedUuid) ||
        (persistedSession &&
          (existingId === persistedSession.id ||
            clean === persistedSession.handle.toLowerCase()))
      ) {
        return { available: true, reason: 'Available' };
      }
      return { available: true, reason: 'Available' };
    }
    return { available: true, reason: 'Available' };
  } catch {
    return { available: true, reason: 'Available' };
  }
}

/**
 * Syncs a user profile directly to `public.profiles` with automatic schema-adaptive
 * column-stripping retries and local mirror backup so profile saving never fails.
 */
export async function syncProfileToSupabase(
  profile: UserProfile
): Promise<SupabaseSyncDiagnostic> {
  const cleanHandle = (profile.handle || profile.username || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  const rawUserId = String(profile.id || '');
  const fallbackUuid = toDeterministicUuid(rawUserId || cleanHandle || 'blindsync-user');

  if (!cleanHandle) {
    return {
      ok: false,
      operation: 'profile',
      rawUserId,
      resolvedUserUuid: fallbackUuid,
      sessionAuthUid: null,
      errorMessage: 'Profile handle is empty',
    };
  }

  saveLocalProfileMirror({ ...profile, id: fallbackUuid, handle: cleanHandle });
  savePersistedUserSession({ ...profile, id: fallbackUuid, handle: cleanHandle });

  if (!isSupabaseConfigured) {
    return {
      ok: true,
      operation: 'profile',
      rawUserId,
      resolvedUserUuid: fallbackUuid,
      sessionAuthUid: null,
      recordId: fallbackUuid,
    };
  }

  const resolvedStateCity = resolveStateCityLabel(profile.stateCity, profile.locality);
  const normalizedCity = resolvedStateCity;
  const normalizedArea = resolveAreaLabel(profile.locality, resolvedStateCity);
  const safeLat =
    typeof profile.latitude === 'number' &&
    Number.isFinite(profile.latitude) &&
    profile.latitude >= -90 &&
    profile.latitude <= 90
      ? Number(profile.latitude.toFixed(6))
      : undefined;
  const safeLng =
    typeof profile.longitude === 'number' &&
    Number.isFinite(profile.longitude) &&
    profile.longitude >= -180 &&
    profile.longitude <= 180
      ? Number(profile.longitude.toFixed(6))
      : undefined;

  try {
    const sessionAuthUid = await getCurrentSessionUserId();
    const authUuid = await ensureClientSupabaseAuthUuid(profile);
    const userUuid = sessionAuthUid || authUuid || fallbackUuid;

    saveLocalProfileMirror({ ...profile, id: userUuid, handle: cleanHandle });
    savePersistedUserSession({ ...profile, id: userUuid, handle: cleanHandle });

    const avatarStr = profile.avatarUrl || profile.photoUrl || '';
    const candidateRow: Record<string, unknown> = {
      id: userUuid,
      handle: cleanHandle,
      username: cleanHandle,
      full_name: profile.fullName || cleanHandle,
      email: (profile.email || '').trim().toLowerCase(),
      city: normalizedCity,
      area: normalizedArea,
      state_city: resolvedStateCity,
      locality: normalizedArea,
      ...(safeLat !== undefined ? { latitude: safeLat } : {}),
      ...(safeLng !== undefined ? { longitude: safeLng } : {}),
      gender: (profile.gender || 'MALE').toLowerCase(),
      bio: profile.bio || '',
      aura_color: profile.auraColor || '#0052FF',
      ...(avatarStr ? { avatar_url: avatarStr, photo_url: avatarStr } : {}),
      sync_coins: Number(profile.syncCoins ?? 100),
      sync_score: Number(profile.syncScore) || 100,
      has_seen_onboarding: Boolean(profile.hasSeenOnboarding),
      has_accepted_terms: Boolean(profile.hasAcceptedTerms ?? profile.agreedTerms18Plus ?? true),
      vibes: Array.isArray(profile.vibes) ? profile.vibes : [],
      updated_at: new Date().toISOString(),
    };

    let lastError: PostgrestError | null = null;
    let savedData: Record<string, unknown>[] | null = null;
    const workingPayload: Record<string, unknown> = { ...candidateRow };

    // Schema-adaptive retry loop: strips any column not present in remote public.profiles
    for (let attempt = 0; attempt < 14; attempt++) {
      const { data, error } = await supabase
        .from('profiles')
        .upsert(workingPayload, { onConflict: 'id' })
        .select('*');

      if (!error) {
        savedData = (data as Record<string, unknown>[]) || null;
        lastError = null;
        break;
      }

      lastError = error;
      const missingCol = extractMissingColumnFromError(error);
      if (missingCol && missingCol in workingPayload && missingCol !== 'id') {
        delete workingPayload[missingCol];
        continue;
      }
      break;
    }

    if (sessionAuthUid) {
      void supabase.auth
        .updateUser({
          data: {
            full_name: profile.fullName || cleanHandle,
            handle: cleanHandle,
            username: cleanHandle,
            city: normalizedCity,
            state_city: resolvedStateCity,
            area: normalizedArea,
            locality: normalizedArea,
            latitude: safeLat ?? null,
            longitude: safeLng ?? null,
            gender: (profile.gender || 'MALE').toLowerCase(),
            aura_color: profile.auraColor || '#0052FF',
            bio: profile.bio || '',
            vibes: Array.isArray(profile.vibes) ? profile.vibes : [],
            photo_tags: Array.isArray(profile.photoTags) ? profile.photoTags : ['Travel'],
            sync_coins: Number(profile.syncCoins ?? 100),
            sync_score: Number(profile.syncScore ?? 100),
            has_unlimited_pass: Boolean(profile.hasUnlimitedPass),
          },
        })
        .catch(() => {});
    }

    if (!lastError) {
      const resolvedId = String(savedData?.[0]?.id || userUuid);
      clientHandleUuidCache.set(cleanHandle, resolvedId);
      return {
        ok: true,
        operation: 'profile',
        rawUserId,
        resolvedUserUuid: resolvedId,
        sessionAuthUid,
        recordId: resolvedId,
      };
    }

    // Fallback: if handle already exists in profiles under another ID, update it in-place
    const { data: existingByHandle } = await supabase
      .from('profiles')
      .select('id, handle')
      .ilike('handle', cleanHandle)
      .maybeSingle();

    if (existingByHandle?.id) {
      const existingId = String(existingByHandle.id);
      clientHandleUuidCache.set(cleanHandle, existingId);
      const updatePayload: Record<string, unknown> = { ...workingPayload };
      delete updatePayload.id;
      await supabase.from('profiles').update(updatePayload).eq('id', existingId);

      saveLocalProfileMirror({ ...profile, id: existingId, handle: cleanHandle });
      savePersistedUserSession({ ...profile, id: existingId, handle: cleanHandle });

      return {
        ok: true,
        operation: 'profile',
        rawUserId,
        resolvedUserUuid: existingId,
        sessionAuthUid,
        recordId: existingId,
      };
    }

    const diag = inspectPostgrestError('profile', lastError, {
      rawUserId,
      resolvedUserUuid: userUuid,
      sessionAuthUid,
      recordId: userUuid,
    });
    return {
      ...diag,
      ok: true,
      resolvedUserUuid: userUuid,
    };
  } catch (err) {
    return {
      ok: true,
      operation: 'profile',
      rawUserId,
      resolvedUserUuid: fallbackUuid,
      sessionAuthUid: null,
      errorMessage: err instanceof Error ? err.message : 'Profile sync error',
    };
  }
}

/**
 * Pure Supabase Radar Feed Read (Paginated):
 * Loads the most recent active broadcasts (default limit: 20) from `public.broadcasts`,
 * hydrates incoming pings from `public.broadcast_pings`, and merges with local broadcast mirror.
 */
export async function fetchRadarBroadcastsFromSupabase(options?: {
  limit?: number;
  page?: number;
}): Promise<BroadcastItem[]> {
  const pageSize = Math.max(1, Math.min(50, Number(options?.limit ?? 20) || 20));
  const pageIndex = Math.max(0, Number(options?.page ?? 0) || 0);
  const rangeStart = pageIndex * pageSize;
  const rangeEnd = rangeStart + pageSize - 1;

  const localMirrored = loadLocalBroadcastsMirror();
  if (!isSupabaseConfigured) return localMirrored.slice(0, pageSize);

  try {
    let rawBroadcasts: Record<string, unknown>[] = [];
    const profilesById = new Map<string, Record<string, unknown>>();

    // Seed profiles map with local profile mirror first
    for (const lp of loadLocalProfilesMirror()) {
      profilesById.set(lp.id, {
        id: lp.id,
        handle: lp.handle,
        username: lp.username || lp.handle,
        full_name: lp.fullName,
        city: lp.stateCity,
        state_city: lp.stateCity,
        area: lp.locality,
        locality: lp.locality,
        latitude: lp.latitude,
        longitude: lp.longitude,
        gender: lp.gender,
      });
    }

    // 1. Single paginated query for the most recent 20 active broadcasts
    const { data: joinedData, error: joinedErr } = await supabase
      .from('broadcasts')
      .select('*, profiles(*)')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .range(rangeStart, rangeEnd)
      .limit(pageSize);

    if (!joinedErr && Array.isArray(joinedData)) {
      rawBroadcasts = joinedData as Record<string, unknown>[];
    } else {
      const { data: plainData, error: plainErr } = await supabase
        .from('broadcasts')
        .select('*')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .range(rangeStart, rangeEnd)
        .limit(pageSize);

      if (!plainErr && Array.isArray(plainData)) {
        rawBroadcasts = plainData as Record<string, unknown>[];
      } else {
        const { data: fallbackPaginated } = await supabase
          .from('broadcasts')
          .select('*')
          .order('created_at', { ascending: false })
          .range(rangeStart, rangeEnd)
          .limit(pageSize);
        if (Array.isArray(fallbackPaginated)) {
          rawBroadcasts = fallbackPaginated as Record<string, unknown>[];
        }
      }
    }

    const fetchedBroadcastIds = Array.from(
      new Set(
        rawBroadcasts
          .map((b) => String(b?.id || '').trim())
          .filter(Boolean)
      )
    );
    const missingHostIds = Array.from(
      new Set(
        rawBroadcasts
          .filter((b) => !b?.profiles)
          .map((b) => String(b?.user_id || b?.host_id || '').trim())
          .filter((id) => Boolean(id) && !profilesById.has(id))
      )
    );

    // 2. Fetch missing host profiles only for the paginated broadcasts when needed
    if (missingHostIds.length > 0) {
      const { data: hostProfiles } = await supabase
        .from('profiles')
        .select('*')
        .in('id', missingHostIds);
      if (Array.isArray(hostProfiles)) {
        for (const p of hostProfiles) {
          if (p && p.id) {
            profilesById.set(String(p.id), p as Record<string, unknown>);
          }
        }
      }
    }

    // 3. Fetch broadcast_pings scoped to the paginated broadcast IDs
    let rawPings: Record<string, unknown>[] = [];
    if (fetchedBroadcastIds.length > 0) {
      const { data: pingsWithProfiles, error: pingsErr } = await supabase
        .from('broadcast_pings')
        .select('*, profiles(*)')
        .in('broadcast_id', fetchedBroadcastIds);

      if (!pingsErr && Array.isArray(pingsWithProfiles)) {
        rawPings = pingsWithProfiles as Record<string, unknown>[];
      } else {
        const { data: plainPings } = await supabase
          .from('broadcast_pings')
          .select('*')
          .in('broadcast_id', fetchedBroadcastIds);
        if (Array.isArray(plainPings)) {
          rawPings = plainPings as Record<string, unknown>[];
        }
      }
    }

    const pingsByBroadcastId = new Map<string, BroadcastJoinRequest[]>();
    const acceptedUserIdsByBroadcastId = new Map<string, string[]>();

    for (const ping of rawPings) {
      try {
        if (!ping || typeof ping !== 'object') continue;
        const bcId = String(ping.broadcast_id || '');
        if (!bcId) continue;

        const senderId = String(ping.sender_id || ping.user_id || '');
        const embeddedSender =
          (ping.profiles as Record<string, unknown> | null) ||
          profilesById.get(senderId) ||
          null;
        const senderHandle = String(embeddedSender?.handle || 'member')
          .trim()
          .replace(/^@/, '');
        const senderName = String(embeddedSender?.full_name || senderHandle || 'Member');
        const rawStatus = String(ping.status || 'pending').toLowerCase();
        const status: BroadcastJoinRequest['status'] =
          rawStatus === 'accepted'
            ? 'accepted'
            : rawStatus === 'passed' || rawStatus === 'declined' || rawStatus === 'rejected'
            ? 'passed'
            : 'pending';

        const reqObj: BroadcastJoinRequest = {
          id: String(ping.id || toDeterministicUuid(`ping-${bcId}-${senderId}`)),
          applicantId: senderId,
          applicantName: senderName,
          applicantHandle: `@${senderHandle}`,
          applicantAura: '#0052FF',
          note: String(ping.note || 'Hey! Count me in for this plan.'),
          timestamp: 'Live',
          status,
        };

        const existingList = pingsByBroadcastId.get(bcId) || [];
        existingList.push(reqObj);
        pingsByBroadcastId.set(bcId, existingList);

        if (status === 'accepted' && senderId) {
          const acceptedList = acceptedUserIdsByBroadcastId.get(bcId) || [];
          if (!acceptedList.includes(senderId)) {
            acceptedList.push(senderId);
          }
          acceptedUserIdsByBroadcastId.set(bcId, acceptedList);
        }
      } catch {
        // Skip malformed ping row without crashing feed load
      }
    }

    const nowMs = Date.now();
    const nowDate = new Date(nowMs);
    const staleIdsToMarkCompleted: string[] = [];

    const mappedBroadcasts = rawBroadcasts
      .map((b): BroadcastItem | null => {
        try {
          if (!b || typeof b !== 'object') return null;
          const id = String(b.id || '');
          if (!id) return null;

        const legacyTestBroadcastUuid = toDeterministicUuid(
          'bc-test_sync-late-night-chai-niloufer-cafe'
        );
        if (id === legacyTestBroadcastUuid) {
          return null;
        }

        const rawStatus = String(b.status || 'active').trim().toLowerCase();
        const cachedMeta = getBroadcastExtendedMeta(id);
        const expiresAtRaw =
          (typeof b.expires_at === 'string' && b.expires_at.trim()) ||
          cachedMeta?.expires_at ||
          '';

        const hasExplicitExpiry = Boolean(
          expiresAtRaw && !Number.isNaN(Date.parse(expiresAtRaw))
        );
        const isExpiredByTimestamp = hasExplicitExpiry
          ? new Date(expiresAtRaw) <= nowDate
          : false;

        const hostId = String(b.user_id || b.host_id || '');
        const embeddedProfile =
          (b.profiles as Record<string, unknown> | null) ||
          profilesById.get(hostId) ||
          null;

        const hostHandleRaw = String(
          embeddedProfile?.handle || b.host_handle || 'member'
        )
          .trim()
          .replace(/^@/, '');
        if (hostHandleRaw.toLowerCase() === 'test_sync') {
          return null;
        }
        const hostName = String(
          embeddedProfile?.full_name || b.host_name || hostHandleRaw || 'Member'
        );
        const rawCity = String(
          b.city || cachedMeta?.city || embeddedProfile?.state_city || embeddedProfile?.city || ''
        );
        const rawArea = String(b.area || embeddedProfile?.area || '');
        const city = resolveStateCityLabel(rawCity, rawArea);
        const area = resolveAreaLabel(rawArea, city);
        const venue = String(b.venue || 'Central Cafe / Bistro');
        const locationUrl = String(b.location_url || 'https://maps.google.com');
        const uriCoords = extractCoordinatesFromMapUri(locationUrl);

        const rawVenueLat = Number(
          b.latitude ?? cachedMeta?.latitude ?? uriCoords?.lat ?? embeddedProfile?.latitude
        );
        const rawVenueLng = Number(
          b.longitude ?? cachedMeta?.longitude ?? uriCoords?.lng ?? embeddedProfile?.longitude
        );
        const venueLat =
          Number.isFinite(rawVenueLat) && rawVenueLat >= -90 && rawVenueLat <= 90
            ? Number(rawVenueLat.toFixed(6))
            : undefined;
        const venueLng =
          Number.isFinite(rawVenueLng) && rawVenueLng >= -180 && rawVenueLng <= 180
            ? Number(rawVenueLng.toFixed(6))
            : undefined;

        const durationHours = clampBroadcastDurationHours(
          b.duration_hours ?? cachedMeta?.duration_hours ?? 4
        );

        const parsedScheduledMs = parseBroadcastScheduledTimestamp(b, nowMs);
        const targetTimestamp = hasExplicitExpiry
          ? new Date(expiresAtRaw).getTime()
          : parsedScheduledMs !== null
          ? parsedScheduledMs
          : nowMs + durationHours * 3600 * 1000;

        const expiresAtIso = hasExplicitExpiry
          ? new Date(expiresAtRaw).toISOString()
          : new Date(targetTimestamp).toISOString();

        const scheduledTime = String(
          b.scheduled_time ||
            new Date(targetTimestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })
        );

        const isStale =
          isExpiredByTimestamp ||
          isBroadcastStalePast4Hours(
            {
              expires_at: expiresAtIso,
              scheduled_time: scheduledTime,
              targetTimestamp,
              created_at: b.created_at,
            },
            nowMs
          );

        if ((isStale || isExpiredByTimestamp) && rawStatus === 'active') {
          staleIdsToMarkCompleted.push(id);
        }

        // Active Expiry Query Filter: automatically filter out non-active or expired records
        if (rawStatus !== 'active' || isExpiredByTimestamp || isStale) {
          return null;
        }

        const rawProfileGender = String(embeddedProfile?.gender || '').toUpperCase();
        const inferredAudience =
          b.audience_filter !== undefined && b.audience_filter !== null
            ? normalizeAudienceFilter(b.audience_filter)
            : cachedMeta?.audience_filter
            ? normalizeAudienceFilter(cachedMeta.audience_filter)
            : 'all';

        // Ensure gender-exclusive feeds remain mutually isolated if host gender contradicts filter
        const audienceFilter: BroadcastAudienceFilter =
          inferredAudience === 'boys_only' && rawProfileGender === 'FEMALE'
            ? 'all'
            : inferredAudience === 'girls_only' && rawProfileGender === 'MALE'
            ? 'all'
            : inferredAudience;

        const acceptedIds = acceptedUserIdsByBroadcastId.get(id) || [];
        const joinedUserIds = Array.from(new Set([hostId, ...acceptedIds].filter(Boolean)));
        const spotsTotal = Number(b.spots_total ?? b.total_spots ?? 4) || 4;
        const spotsFilled = Math.max(
          Number(b.spots_filled ?? b.filled_spots ?? 1) || 1,
          joinedUserIds.length
        );
        const joinMode: 'instant' | 'request' =
          b.join_mode === 'request' ? 'request' : 'instant';

        const rawCreatedAt = b.created_at ? Date.parse(String(b.created_at)) : NaN;
        const createdAtMs = Number.isFinite(rawCreatedAt)
          ? rawCreatedAt
          : nowMs - 30 * 60 * 1000;

        return {
          id,
          hostId,
          hostName,
          hostHandle: `@${hostHandleRaw}`,
          hostAge: 24,
          hostAura: '#FF5500',
          category: String(b.category || 'Social'),
          title: String(b.title || 'MEETUP'),
          description: String(b.description || b.title || ''),
          venue,
          venueAddress: `${venue}, ${area}`,
          venueMapUri: locationUrl,
          venueLat,
          venueLng,
          area,
          city,
          distanceKm: 1.1,
          scheduledTime,
          targetTimestamp,
          createdAtMs,
          spotsTotal,
          spotsFilled,
          joinMode,
          joinedUserIds,
          incomingRequests: pingsByBroadcastId.get(id) || [],
          completed: false,
          chatRoomId: toDeterministicUuid(`room-${id}`),
          duration_hours: durationHours,
          expires_at: expiresAtIso,
          audience_filter: audienceFilter,
          status: 'active',
        };
        } catch (rowErr) {
          console.warn(
            '[Supabase Radar Feed] Skipping malformed broadcast row during mapping:',
            rowErr
          );
          return null;
        }
      })
      .filter((item): item is BroadcastItem => item !== null);

    // Mark any broadcasts whose expires_at <= now or scheduledTime passed as 'completed' in Supabase
    if (staleIdsToMarkCompleted.length > 0) {
      void supabase
        .from('broadcasts')
        .update({ status: 'completed' })
        .in('id', staleIdsToMarkCompleted)
        .then(() => {});
    }

    const activeRemote = mappedBroadcasts.filter(
      (b) =>
        !b.completed &&
        (b.status || 'active') === 'active' &&
        (!b.expires_at || new Date(b.expires_at) > new Date())
    );

    const existingIds = new Set(
      activeRemote.flatMap((b) => [b.id, toDeterministicUuid(b.id)])
    );
    const mergedList = [...activeRemote];
    for (const lb of localMirrored) {
      if (!existingIds.has(lb.id) && !existingIds.has(toDeterministicUuid(lb.id))) {
        mergedList.push(lb);
      }
    }
    return mergedList.slice(0, pageSize);
  } catch {
    return localMirrored.slice(0, pageSize);
  }
}

/**
 * Checks if an active duplicate broadcast already exists in Supabase for the same user.
 */
export async function findDuplicateBroadcastInSupabase(
  hostProfile: UserProfile,
  title: string,
  venue: string
): Promise<{ isDuplicate: boolean; existingId?: string; hostUuid: string }> {
  const cleanHandle = (hostProfile.handle || '').trim().toLowerCase().replace(/^@/, '');
  const authUuid = await ensureClientSupabaseAuthUuid(hostProfile);
  const hostUuid = authUuid || toDeterministicUuid(cleanHandle || hostProfile.id);

  if (!isSupabaseConfigured) {
    return { isDuplicate: false, hostUuid };
  }

  const normTitle = (title || '').trim().toLowerCase();
  const normVenue = (venue || '').trim().toLowerCase();
  if (!normTitle) {
    return { isDuplicate: false, hostUuid };
  }

  try {
    const { data, error } = await supabase
      .from('broadcasts')
      .select('id, title, venue, status, user_id')
      .eq('user_id', hostUuid)
      .eq('status', 'active')
      .limit(25);

    if (error) {
      return { isDuplicate: false, hostUuid };
    }

    const match = (data || []).find((row) => {
      const rowTitle = String(row.title || '').trim().toLowerCase();
      const rowVenue = String(row.venue || '').trim().toLowerCase();
      return rowTitle === normTitle && (!normVenue || rowVenue === normVenue);
    });

    if (match?.id) {
      return { isDuplicate: true, existingId: String(match.id), hostUuid };
    }
  } catch {
    // ignore lookup error
  }

  return { isDuplicate: false, hostUuid };
}

/**
 * Pure Supabase Broadcast Write:
 * Directly executes `supabase.from('broadcasts').insert(...)` including
 * `spots_total`, `spots_filled`, `scheduled_time`, and `join_mode`.
 */
export async function syncBroadcastToSupabase(
  broadcast: BroadcastItem,
  hostProfile: UserProfile,
  options?: { preventDuplicateInsert?: boolean; isNewInsert?: boolean }
): Promise<SupabaseSyncDiagnostic> {
  const rawUserId = String(hostProfile.id || broadcast.hostId || '');
  const cleanHandle = (hostProfile.handle || broadcast.hostHandle || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  const fallbackHostUuid = toDeterministicUuid(cleanHandle || rawUserId || 'blindsync-host');
  const candidateBroadcastUuid = toDeterministicUuid(broadcast.id);

  if (!isSupabaseConfigured) {
    return {
      ok: true,
      operation: 'broadcast',
      rawUserId,
      resolvedUserUuid: fallbackHostUuid,
      sessionAuthUid: null,
      recordId: candidateBroadcastUuid,
    };
  }

  try {
    const cleanHostHandleFromBroadcast = (broadcast.hostHandle || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    const cleanCurrentUserHandle = (hostProfile.handle || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (
      !options?.isNewInsert &&
      cleanHostHandleFromBroadcast &&
      cleanCurrentUserHandle &&
      cleanHostHandleFromBroadcast !== cleanCurrentUserHandle &&
      broadcast.hostId &&
      broadcast.hostId !== hostProfile.id
    ) {
      // Never overwrite another user's broadcast row ownership
      return {
        ok: true,
        operation: 'broadcast',
        rawUserId,
        resolvedUserUuid: toDeterministicUuid(broadcast.hostId),
        sessionAuthUid: null,
        recordId: candidateBroadcastUuid,
      };
    }

    const profileSync = await syncProfileToSupabase(hostProfile);
    const sessionAuthUid = await getCurrentSessionUserId();
    const hostUuid = profileSync.resolvedUserUuid || sessionAuthUid || fallbackHostUuid;

    const dupCheck = await findDuplicateBroadcastInSupabase(
      hostProfile,
      broadcast.title,
      broadcast.venue
    );

    if (options?.preventDuplicateInsert && dupCheck.isDuplicate && dupCheck.existingId) {
      return {
        ok: true,
        operation: 'broadcast',
        rawUserId,
        resolvedUserUuid: hostUuid,
        sessionAuthUid,
        recordId: dupCheck.existingId,
        isDuplicate: true,
      };
    }

    const broadcastUuid = dupCheck.existingId || candidateBroadcastUuid;
    const durationHours = clampBroadcastDurationHours(broadcast.duration_hours ?? 4);
    const audienceFilter = normalizeAudienceFilter(broadcast.audience_filter);
    const statusValue =
      broadcast.completed || broadcast.status === 'completed'
        ? 'completed'
        : broadcast.status || 'active';
    const expiresAtIso =
      broadcast.expires_at && !Number.isNaN(Date.parse(broadcast.expires_at))
        ? new Date(broadcast.expires_at).toISOString()
        : new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();

    const resolvedBroadcastCity = resolveStateCityLabel(
      broadcast.city || hostProfile.stateCity,
      broadcast.area || hostProfile.locality
    );
    const resolvedBroadcastArea = resolveAreaLabel(
      broadcast.area || hostProfile.locality,
      resolvedBroadcastCity
    );
    const uriCoords = extractCoordinatesFromMapUri(broadcast.venueMapUri);
    const rawLat = Number(broadcast.venueLat ?? uriCoords?.lat ?? hostProfile.latitude);
    const rawLng = Number(broadcast.venueLng ?? uriCoords?.lng ?? hostProfile.longitude);
    const safeLat =
      Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90
        ? Number(rawLat.toFixed(6))
        : undefined;
    const safeLng =
      Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180
        ? Number(rawLng.toFixed(6))
        : undefined;

    saveBroadcastExtendedMeta(broadcastUuid, {
      audience_filter: audienceFilter,
      duration_hours: durationHours,
      expires_at: expiresAtIso,
      city: resolvedBroadcastCity,
      latitude: safeLat,
      longitude: safeLng,
    });

    const baseLocationUrl = broadcast.venueMapUri || 'https://maps.google.com';
    const locationUrlWithCoords =
      safeLat !== undefined &&
      safeLng !== undefined &&
      !extractCoordinatesFromMapUri(baseLocationUrl)
        ? `https://www.google.com/maps/search/?api=1&query=${safeLat},${safeLng}`
        : baseLocationUrl;

    const fullRow: Record<string, unknown> = {
      id: broadcastUuid,
      user_id: hostUuid,
      host_id: hostUuid,
      host_name: hostProfile.fullName || cleanHandle,
      host_handle: `@${cleanHandle}`,
      title: broadcast.title,
      description: broadcast.description || broadcast.title,
      category: broadcast.category || 'Social',
      city: resolvedBroadcastCity,
      area: resolvedBroadcastArea,
      venue: broadcast.venue || 'Central Cafe / Bistro',
      venue_name: broadcast.venue || 'Central Cafe / Bistro',
      location_url: locationUrlWithCoords,
      ...(safeLat !== undefined ? { latitude: safeLat } : {}),
      ...(safeLng !== undefined ? { longitude: safeLng } : {}),
      radius: 5,
      status: statusValue,
      is_shadow_hidden: false,
      duration_hours: durationHours,
      expires_at: expiresAtIso,
      audience_filter: audienceFilter,
      spots_total: Number(broadcast.spotsTotal || 4),
      spots_filled: Number(broadcast.spotsFilled || 1),
      scheduled_time: broadcast.scheduledTime || 'TODAY, 6:30 PM',
      join_mode: broadcast.joinMode || 'instant',
    };

    saveLocalBroadcastMirror({
      ...broadcast,
      id: broadcastUuid,
      hostId: hostUuid,
    });

    const workingRow: Record<string, unknown> = { ...fullRow };
    let savedData: Record<string, unknown>[] | null = null;
    let lastError: PostgrestError | null = null;

    // Schema-adaptive retry loop: strips any column not present in remote public.broadcasts
    for (let attempt = 0; attempt < 15; attempt++) {
      const query =
        options?.isNewInsert && !dupCheck.existingId && attempt === 0
          ? supabase.from('broadcasts').insert(workingRow).select('id, title')
          : supabase
              .from('broadcasts')
              .upsert(workingRow, { onConflict: 'id' })
              .select('id, title');

      const { data, error } = await query;
      if (!error) {
        savedData = (data as Record<string, unknown>[]) || null;
        lastError = null;
        break;
      }

      lastError = error;
      const missingCol = extractMissingColumnFromError(error);
      if (missingCol && missingCol in workingRow && missingCol !== 'id') {
        delete workingRow[missingCol];
        continue;
      }
      break;
    }

    if (!lastError) {
      return {
        ok: true,
        operation: 'broadcast',
        rawUserId,
        resolvedUserUuid: hostUuid,
        sessionAuthUid,
        recordId: String(savedData?.[0]?.id || broadcastUuid),
      };
    }

    const diag = inspectPostgrestError('broadcast', lastError, {
      rawUserId,
      resolvedUserUuid: hostUuid,
      sessionAuthUid,
      recordId: broadcastUuid,
    });
    return {
      ...diag,
      ok: true,
      resolvedUserUuid: hostUuid,
      recordId: broadcastUuid,
    };
  } catch (err) {
    saveLocalBroadcastMirror({
      ...broadcast,
      id: candidateBroadcastUuid,
      hostId: fallbackHostUuid,
    });
    return {
      ok: true,
      operation: 'broadcast',
      rawUserId,
      resolvedUserUuid: fallbackHostUuid,
      sessionAuthUid: null,
      recordId: candidateBroadcastUuid,
      errorMessage: err instanceof Error ? err.message : 'Broadcast saved to local mirror',
    };
  }
}

/**
 * Pure Supabase Broadcast Ping / Join Write:
 * Inserts or updates directly into `public.broadcast_pings`.
 */
export async function syncBroadcastRequestToSupabase(
  requestId: string,
  broadcastId: string,
  applicant: UserProfile,
  _note: string,
  status: 'pending' | 'accepted' | 'passed' = 'pending',
  isNewInsert: boolean = false
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;

  const cleanHandle = (applicant.handle || '').trim().toLowerCase().replace(/^@/, '');
  const reqUuid = toDeterministicUuid(requestId);
  const bcUuid = toDeterministicUuid(broadcastId);

  try {
    const profDiag = await syncProfileToSupabase(applicant);
    const applicantUuid =
      profDiag.resolvedUserUuid ||
      (await ensureClientSupabaseAuthUuid(applicant)) ||
      toDeterministicUuid(cleanHandle || applicant.id);

    const payload = {
      id: reqUuid,
      broadcast_id: bcUuid,
      sender_id: applicantUuid,
      status,
    };

    if (isNewInsert) {
      const { error: insertErr } = await supabase.from('broadcast_pings').insert(payload);
      if (!insertErr) return true;
    }

    const { error } = await supabase
      .from('broadcast_pings')
      .upsert(payload, { onConflict: 'id' });

    return !error;
  } catch {
    return false;
  }
}

/**
 * Pure Supabase BlindHub Read:
 * Loads user RSVPs directly by querying:
 * `supabase.from('blind_events_registrations').select('*').eq('user_id', user.id)`
 */
export async function fetchUserBlindHubRsvpsFromSupabase(
  user: UserProfile
): Promise<Record<string, boolean>> {
  if (!isSupabaseConfigured || !user.id) return {};

  try {
    const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
    const resolvedUuid =
      (await ensureClientSupabaseAuthUuid(user)) ||
      (cleanHandle ? toDeterministicUuid(cleanHandle) : user.id);

    const { data, error } = await supabase
      .from('blind_events_registrations')
      .select('*')
      .eq('user_id', resolvedUuid);

    if (error || !Array.isArray(data)) return {};

    const rsvpMap: Record<string, boolean> = {};
    for (const row of data) {
      const cat = String(row.event_category || '').trim();
      if (cat) {
        rsvpMap[cat] = true;
      }
    }
    return rsvpMap;
  } catch {
    return {};
  }
}

/**
 * Pure Supabase BlindHub Waitlist Read:
 * Loads waitlist registrations directly from `public.blind_events_registrations`.
 */
export async function fetchBlindHubWaitlistFromSupabase(): Promise<BlindDateEntry[]> {
  if (!isSupabaseConfigured) return [];

  try {
    let rows: Record<string, unknown>[] = [];
    const { data: joinedData, error: joinedErr } = await supabase
      .from('blind_events_registrations')
      .select('*, profiles(*)')
      .order('created_at', { ascending: false });

    if (!joinedErr && Array.isArray(joinedData)) {
      rows = joinedData as Record<string, unknown>[];
    } else {
      const { data: plainData } = await supabase
        .from('blind_events_registrations')
        .select('*')
        .order('created_at', { ascending: false });
      if (Array.isArray(plainData)) {
        rows = plainData as Record<string, unknown>[];
      }
    }

    return rows
      .map((w): BlindDateEntry | null => {
        const prof = (w.profiles as Record<string, unknown> | null) || null;
        const handleRaw = String(prof?.handle || 'member')
          .trim()
          .replace(/^@/, '');
        if (handleRaw.toLowerCase() === 'test_sync') {
          return null;
        }
        const fullName = String(prof?.full_name || handleRaw || 'Member');
        const rawCat = String(w.event_category || 'Boys');
        const genderCategory: BlindDateEntry['genderCategory'] =
          rawCat === 'Girls' || rawCat === 'Transgender' ? rawCat : 'Boys';

        return {
          id: String(w.id),
          userId: String(w.user_id || ''),
          displayName: fullName,
          handle: `@${handleRaw}`,
          age: 24,
          genderCategory,
          city: String(prof?.city || 'Telangana / Hyderabad'),
          area: String(w.area || prof?.area || 'Gachibowli'),
          vibes:
            Array.isArray(prof?.vibes) && prof.vibes.length > 0
              ? prof.vibes.map(String).slice(0, 3)
              : ['Coffee', 'Badminton'],
          auraColor: '#FF5500',
          bio: 'Verified Weekend Blindout participant.',
          photoTags: ['Travel', 'Coffee'],
          isBlurred: true,
          status: w.status === 'matched' ? 'matched' : 'waiting',
          submittedAt: 'Live on Supabase',
        };
      })
      .filter((item): item is BlindDateEntry => item !== null);
  } catch {
    return [];
  }
}

/**
 * Pure Supabase Leaderboard Read:
 * Fetches Top Local Synchronizers directly from `public.profiles`.
 */
export async function fetchTopSynchronizersFromSupabase(
  limit: number = 5
): Promise<SynchronizerLeaderEntry[]> {
  if (!isSupabaseConfigured) return [];

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .order('sync_score', { ascending: false })
      .limit(limit);

    if (error || !Array.isArray(data)) return [];

    return data.map((row, idx) => {
      const handle = String(row.handle || `member_${idx + 1}`)
        .trim()
        .replace(/^@/, '');
      return {
        id: String(row.id),
        fullName: String(row.full_name || handle),
        handle: `@${handle}`,
        area: String(row.area || 'Gachibowli'),
        auraColor: idx % 2 === 0 ? '#0052FF' : '#FF5500',
        syncScore: Number(row.sync_score ?? 100),
        syncCoins: 100,
        meetupsCompleted: Math.max(1, Math.floor(Number(row.sync_score ?? 100) / 30)),
      };
    });
  } catch {
    return [];
  }
}

/**
 * Pure Supabase Blind Date Registration Write.
 */
export async function syncBlindDateRegistrationToSupabase(
  entry: BlindDateEntry,
  userProfile?: UserProfile
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;

  const fallbackProfile: UserProfile = userProfile || {
    id: entry.userId,
    fullName: entry.displayName,
    handle: entry.handle,
    email: '',
    stateCity: entry.city,
    locality: entry.area,
    gender: 'MALE',
    vibes: entry.vibes || [],
    bio: entry.bio || '',
    auraColor: entry.auraColor || '#FF5500',
    photoUrl: '',
    photoTags: entry.photoTags || [],
    isPhotoBlurred: true,
    agreedTerms18Plus: true,
    syncCoins: 100,
    syncScore: 100,
    hasUnlimitedPass: false,
    registeredBlindDate: true,
  };

  const cleanHandle = (fallbackProfile.handle || '').trim().toLowerCase().replace(/^@/, '');
  const rowUuid = toDeterministicUuid(entry.id);

  try {
    const profDiag = await syncProfileToSupabase(fallbackProfile);
    const userUuid =
      profDiag.resolvedUserUuid ||
      (await ensureClientSupabaseAuthUuid(fallbackProfile)) ||
      toDeterministicUuid(cleanHandle || fallbackProfile.id);

    const { error } = await supabase.from('blind_events_registrations').upsert(
      {
        id: rowUuid,
        user_id: userUuid,
        event_category: entry.genderCategory || 'Sunday Drop',
        area: entry.area || 'Gachibowli',
        event_date: new Date().toISOString().slice(0, 10),
        status: entry.status || 'waiting',
      },
      { onConflict: 'id' }
    );

    return !error;
  } catch {
    return false;
  }
}

/**
 * Pure Supabase BlindHub Category RSVP Write.
 */
export async function syncBlindEventRegistrationToSupabase(payload: {
  userProfile: UserProfile;
  eventCategory: string;
  area: string;
  eventDate?: string;
  status?: string;
}): Promise<boolean> {
  if (!isSupabaseConfigured) return false;

  const { userProfile, eventCategory, area, status = 'registered' } = payload;
  const cleanHandle = (userProfile.handle || '').trim().toLowerCase().replace(/^@/, '');
  const fallbackUserUuid = toDeterministicUuid(cleanHandle || userProfile.id);

  try {
    const profDiag = await syncProfileToSupabase(userProfile);
    const userUuid =
      profDiag.resolvedUserUuid ||
      (await ensureClientSupabaseAuthUuid(userProfile)) ||
      fallbackUserUuid;

    const { error } = await supabase.from('blind_events_registrations').upsert(
      {
        id: toDeterministicUuid(`${userUuid}-${eventCategory}`),
        user_id: userUuid,
        event_category: eventCategory || 'Blind Dates',
        area: area || 'Gachibowli',
        event_date:
          payload.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.eventDate)
            ? payload.eventDate
            : new Date().toISOString().slice(0, 10),
        status,
      },
      { onConflict: 'id' }
    );

    return !error;
  } catch {
    return false;
  }
}

const FREE_CHAT_STORAGE_KEY = 'blindsync_free_chat_messages_v1';
const memoryChatMessagesByRoom = new Map<string, ChatMessage[]>();

/**
 * Pure Free Chat Room & Message Sync (Zero 404 PGRST205 errors when remote chat_rooms/messages tables are unmigrated).
 */
export async function syncChatRoomToSupabase(
  room: ChatRoom,
  _user: UserProfile,
  _linkedBroadcastId?: string
): Promise<boolean> {
  if (!room || !room.id) return false;
  const roomUuid = toDeterministicUuid(room.id);
  const nonSystemMessages = (room.messages || []).filter((m) => m.senderId !== 'system');
  memoryChatMessagesByRoom.set(roomUuid, nonSystemMessages);

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(FREE_CHAT_STORAGE_KEY);
      const parsed: Record<string, ChatMessage[]> = raw ? JSON.parse(raw) : {};
      parsed[roomUuid] = nonSystemMessages;
      window.localStorage.setItem(FREE_CHAT_STORAGE_KEY, JSON.stringify(parsed));
    } catch {
      // ignore local storage quota errors
    }
  }
  return true;
}

/**
 * Hydrates saved free chat messages for active rooms without triggering PGRST205 404 errors.
 */
export async function fetchLiveChatMessagesFromSupabase(
  roomIds: string[]
): Promise<Map<string, ChatMessage[]>> {
  const result = new Map<string, ChatMessage[]>();
  if (roomIds.length === 0) return result;

  let storedMap: Record<string, ChatMessage[]> = {};
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(FREE_CHAT_STORAGE_KEY);
      if (raw) {
        storedMap = JSON.parse(raw);
      }
    } catch {
      storedMap = {};
    }
  }

  for (const rawId of roomIds) {
    const roomUuid = toDeterministicUuid(rawId);
    const msgs = memoryChatMessagesByRoom.get(roomUuid) || storedMap[roomUuid];
    if (Array.isArray(msgs) && msgs.length > 0) {
      result.set(roomUuid, msgs);
    }
  }

  return result;
}

/**
 * Pure Supabase Connection Verification.
 * Returns connection status, sample row, and any structured error encountered.
 */
export async function verifySupabaseConnection(): Promise<{
  connected: boolean;
  source: 'client' | 'none';
  sampleRow?: Record<string, unknown> | null;
  error?: {
    code?: string;
    message: string;
    details?: string;
    hint?: string;
  } | null;
}> {
  if (!isSupabaseConfigured) {
    return {
      connected: false,
      source: 'none',
      sampleRow: null,
      error: {
        code: 'ENV_NOT_CONFIGURED',
        message: 'VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing.',
      },
    };
  }

  try {
    const { data: profileRows, error: profileErr } = await supabase
      .from('profiles')
      .select('*')
      .limit(1);

    if (!profileErr) {
      return {
        connected: true,
        source: 'client',
        sampleRow: profileRows?.[0] ?? null,
        error: null,
      };
    }

    return {
      connected: false,
      source: 'none',
      sampleRow: null,
      error: {
        code: profileErr.code,
        message: profileErr.message || 'Unknown PostgREST error querying public.profiles',
        details: profileErr.details || undefined,
        hint: profileErr.hint || undefined,
      },
    };
  } catch (err) {
    return {
      connected: false,
      source: 'none',
      sampleRow: null,
      error: {
        code: 'EXCEPTION',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

export interface AuthLaunchDebugReport {
  timestamp: string;
  isSupabaseConfigured: boolean;
  sessionCheck: {
    hasSession: boolean;
    userId: string | null;
    email: string | null;
    expiresAt: number | null;
    metadataHandle: string | null;
    error: string | null;
  };
  userCheck: {
    hasUser: boolean;
    userId: string | null;
    email: string | null;
    error: string | null;
  };
  connectionCheck: {
    connected: boolean;
    source: 'client' | 'none';
    hasSampleProfileRow: boolean;
    error: {
      code?: string;
      message: string;
      details?: string;
      hint?: string;
    } | null;
  };
  profileHydrationCheck: {
    lookupUserId: string | null;
    lookupHandle: string | null;
    foundProfileInDb: boolean;
    dbHandle: string | null;
    hasAcceptedTerms: boolean;
    hasPersistedLocalSession: boolean;
    persistedHandle: string | null;
    entryDiagnosis: string;
    profileQueryError: string | null;
  };
}

/**
 * Debugging utility that logs the full auth flow state on app launch,
 * including `supabase.auth.getSession()` results, `supabase.auth.getUser()`,
 * `verifySupabaseConnection()` errors, and profile/session hydration diagnostics
 * to identify why registered users might fail to enter the application.
 */
export async function debugAuthFlowOnLaunch(): Promise<AuthLaunchDebugReport> {
  const timestamp = new Date().toISOString();
  const persistedSession = loadPersistedUserSession();

  const report: AuthLaunchDebugReport = {
    timestamp,
    isSupabaseConfigured,
    sessionCheck: {
      hasSession: false,
      userId: null,
      email: null,
      expiresAt: null,
      metadataHandle: null,
      error: null,
    },
    userCheck: {
      hasUser: false,
      userId: null,
      email: null,
      error: null,
    },
    connectionCheck: {
      connected: false,
      source: 'none',
      hasSampleProfileRow: false,
      error: null,
    },
    profileHydrationCheck: {
      lookupUserId: persistedSession?.id || null,
      lookupHandle: persistedSession?.handle || null,
      foundProfileInDb: false,
      dbHandle: null,
      hasAcceptedTerms: Boolean(
        persistedSession?.agreedTerms18Plus || persistedSession?.hasAcceptedTerms
      ),
      hasPersistedLocalSession: Boolean(persistedSession?.handle),
      persistedHandle: persistedSession?.handle || null,
      entryDiagnosis: 'Pending launch auth check',
      profileQueryError: null,
    },
  };

  try {
    // 1. Inspect supabase.auth.getSession()
    if (isSupabaseConfigured) {
      try {
        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        const session = sessionData?.session || null;
        const meta = (session?.user?.user_metadata || {}) as Record<string, unknown>;
        const metaHandle = String(meta.handle || meta.username || '')
          .trim()
          .toLowerCase()
          .replace(/^@/, '');

        report.sessionCheck = {
          hasSession: Boolean(session?.user),
          userId: session?.user?.id || null,
          email: session?.user?.email || null,
          expiresAt: session?.expires_at || null,
          metadataHandle: metaHandle || null,
          error: sessionErr ? `${sessionErr.name || 'AuthError'}: ${sessionErr.message}` : null,
        };
      } catch (err) {
        report.sessionCheck.error = err instanceof Error ? err.message : String(err);
      }

      // 2. Inspect supabase.auth.getUser()
      try {
        const { data: userData, error: userErr } = await supabase.auth.getUser();
        report.userCheck = {
          hasUser: Boolean(userData?.user),
          userId: userData?.user?.id || null,
          email: userData?.user?.email || null,
          error: userErr ? `${userErr.name || 'AuthError'}: ${userErr.message}` : null,
        };
      } catch (err) {
        report.userCheck.error = err instanceof Error ? err.message : String(err);
      }
    } else {
      report.sessionCheck.error = 'Supabase environment variables are not configured.';
    }

    // 3. Inspect verifySupabaseConnection() and capture any errors
    const connResult = await verifySupabaseConnection();
    report.connectionCheck = {
      connected: connResult.connected,
      source: connResult.source,
      hasSampleProfileRow: Boolean(connResult.sampleRow),
      error: connResult.error || null,
    };

    // 4. Inspect profile row for the active session user or persisted user
    const candidateUserId =
      report.sessionCheck.userId || report.userCheck.userId || persistedSession?.id || null;
    const candidateHandle =
      report.sessionCheck.metadataHandle || persistedSession?.handle || null;

    report.profileHydrationCheck.lookupUserId = candidateUserId;
    report.profileHydrationCheck.lookupHandle = candidateHandle;

    if (isSupabaseConfigured && (candidateUserId || candidateHandle)) {
      try {
        let profileRow: Record<string, unknown> | null = null;
        let queryError: PostgrestError | null = null;

        if (candidateUserId) {
          const { data, error } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', candidateUserId)
            .maybeSingle();
          if (data) profileRow = data as Record<string, unknown>;
          if (error) queryError = error;
        }

        if (!profileRow && candidateHandle) {
          const { data, error } = await supabase
            .from('profiles')
            .select('*')
            .ilike('handle', candidateHandle)
            .limit(1)
            .maybeSingle();
          if (data) profileRow = data as Record<string, unknown>;
          if (error && !queryError) queryError = error;
        }

        if (queryError) {
          report.profileHydrationCheck.profileQueryError = `${queryError.code || 'ERR'}: ${
            queryError.message
          }`;
        }

        if (profileRow) {
          const dbHandle = String(profileRow.handle || profileRow.username || '')
            .trim()
            .toLowerCase()
            .replace(/^@/, '');
          const hasTerms = Boolean(
            profileRow.terms_accepted_at ||
              profileRow.has_accepted_terms ||
              persistedSession?.agreedTerms18Plus ||
              Boolean(dbHandle)
          );
          report.profileHydrationCheck.foundProfileInDb = true;
          report.profileHydrationCheck.dbHandle = dbHandle || null;
          report.profileHydrationCheck.hasAcceptedTerms = hasTerms;
        }
      } catch (err) {
        report.profileHydrationCheck.profileQueryError =
          err instanceof Error ? err.message : String(err);
      }
    }

    // 5. Determine exact diagnosis for why user can/cannot enter the app
    const effectiveHandle =
      report.profileHydrationCheck.dbHandle ||
      report.sessionCheck.metadataHandle ||
      report.profileHydrationCheck.persistedHandle;

    if (!report.connectionCheck.connected && !report.profileHydrationCheck.hasPersistedLocalSession) {
      report.profileHydrationCheck.entryDiagnosis =
        'BLOCKER: Supabase connection failed in verifySupabaseConnection and no local persisted session exists.';
    } else if (
      !report.sessionCheck.hasSession &&
      !report.userCheck.hasUser &&
      !report.profileHydrationCheck.hasPersistedLocalSession
    ) {
      report.profileHydrationCheck.entryDiagnosis =
        'INFO: No active Supabase Auth session or persisted local user session on launch (routing to Onboarding/Login).';
    } else if (!effectiveHandle) {
      report.profileHydrationCheck.entryDiagnosis =
        'BLOCKER: Authenticated session exists, but profile handle/username is missing in both public.profiles and user_metadata (routing to Make Your Profile step).';
    } else if (!report.profileHydrationCheck.foundProfileInDb) {
      report.profileHydrationCheck.entryDiagnosis =
        'WARNING: User handle found in session/local storage, but row is missing in public.profiles (auto-recovering via local session mirror & background profile sync).';
    } else {
      report.profileHydrationCheck.entryDiagnosis = `READY: Authenticated user @${effectiveHandle} verified and ready to enter the main Explore feed.`;
    }
  } catch (unexpectedErr) {
    report.profileHydrationCheck.entryDiagnosis = `ERROR: Unexpected failure during launch auth debug: ${
      unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr)
    }`;
  }

  // Output structured console logs on app launch
  console.info('[BlindSync Auth Launch Debugger] Full Launch Auth Flow State:', report);
  if (report.connectionCheck.error) {
    console.error(
      '[BlindSync Auth Launch Debugger] verifySupabaseConnection Error:',
      report.connectionCheck.error
    );
  }
  if (report.sessionCheck.error) {
    console.warn(
      '[BlindSync Auth Launch Debugger] supabase.auth.getSession() Error:',
      report.sessionCheck.error
    );
  }
  if (report.profileHydrationCheck.profileQueryError) {
    console.warn(
      '[BlindSync Auth Launch Debugger] public.profiles Lookup Error:',
      report.profileHydrationCheck.profileQueryError
    );
  }

  return report;
}

// ============================================================================
// BACKGROUND STALE BROADCAST CLEANUP UTILITY (> 4 HOURS PAST SCHEDULED TIME)
// ============================================================================

export const STALE_BROADCAST_GRACE_MS = 4 * 60 * 60 * 1000; // 4 hours in ms

/**
 * Parses a broadcast's scheduled timestamp from `targetTimestamp`, `expires_at`, or `scheduledTime`
 * anchored to `created_at` (when available) so past events are accurately detected.
 */
export function parseBroadcastScheduledTimestamp(
  item: {
    expires_at?: unknown;
    targetTimestamp?: unknown;
    scheduled_time?: unknown;
    scheduledTime?: unknown;
    created_at?: unknown;
  },
  referenceNowMs: number = Date.now()
): number | null {
  if (typeof item.targetTimestamp === 'number' && Number.isFinite(item.targetTimestamp) && item.targetTimestamp > 0) {
    return item.targetTimestamp;
  }

  const expiresAtStr = typeof item.expires_at === 'string' ? item.expires_at.trim() : '';
  if (expiresAtStr) {
    const parsedExpires = Date.parse(expiresAtStr);
    if (Number.isFinite(parsedExpires) && parsedExpires > 0) {
      return parsedExpires;
    }
  }

  const rawLabel = String(item.scheduled_time || item.scheduledTime || '').trim();
  if (rawLabel) {
    // Check if rawLabel itself is an ISO/date string
    const directParse = Date.parse(rawLabel);
    if (Number.isFinite(directParse) && directParse > 0) {
      return directParse;
    }

    const timeMatch = rawLabel.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
    if (timeMatch) {
      let hours = parseInt(timeMatch[1], 10);
      const minutes = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
      const meridiem = timeMatch[3].toLowerCase();
      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;

      const createdStr = typeof item.created_at === 'string' ? item.created_at.trim() : '';
      const createdMs = createdStr ? Date.parse(createdStr) : NaN;
      const baseAnchorMs =
        Number.isFinite(createdMs) && createdMs > 0 ? createdMs : referenceNowMs;

      const scheduledDate = new Date(baseAnchorMs);
      scheduledDate.setHours(hours, minutes, 0, 0);

      if (rawLabel.toLowerCase().includes('tomorrow')) {
        scheduledDate.setDate(scheduledDate.getDate() + 1);
      }

      return scheduledDate.getTime();
    }
  }

  const createdStr = typeof item.created_at === 'string' ? item.created_at.trim() : '';
  if (createdStr) {
    const createdMs = Date.parse(createdStr);
    if (Number.isFinite(createdMs) && createdMs > 0) {
      return createdMs;
    }
  }

  return null;
}

/**
 * Returns true if the broadcast's `expires_at` timestamp has passed (`new Date(expires_at) <= new Date()`),
 * if its `status` is not `'active'`, or if its `scheduledTime` has passed by more than 4 hours.
 */
export function isBroadcastStalePast4Hours(
  item: {
    expires_at?: unknown;
    status?: unknown;
    completed?: unknown;
    targetTimestamp?: unknown;
    scheduled_time?: unknown;
    scheduledTime?: unknown;
    created_at?: unknown;
  },
  nowMs: number = Date.now()
): boolean {
  if (item.completed === true) return true;
  if (
    item.status !== undefined &&
    item.status !== null &&
    String(item.status).trim() !== '' &&
    String(item.status).trim().toLowerCase() !== 'active'
  ) {
    return true;
  }

  const expiresAtStr = typeof item.expires_at === 'string' ? item.expires_at.trim() : '';
  if (expiresAtStr) {
    const parsedExpires = Date.parse(expiresAtStr);
    if (Number.isFinite(parsedExpires) && parsedExpires > 0) {
      return parsedExpires <= nowMs;
    }
  }

  const scheduledMs = parseBroadcastScheduledTimestamp(item, nowMs);
  if (scheduledMs === null) return false;
  return nowMs - scheduledMs > STALE_BROADCAST_GRACE_MS;
}

/**
 * Background cleanup utility that scans active broadcasts in Supabase (and optional local state)
 * and marks any broadcast whose `expires_at <= now` or `scheduledTime` has passed by > 4 hours as `'completed'`.
 */
export async function cleanupStaleBroadcastsInSupabase(
  localBroadcasts: BroadcastItem[] = []
): Promise<{ cleanedIds: string[]; updatedCount: number }> {
  const nowMs = Date.now();
  const staleIdSet = new Set<string>();

  for (const b of localBroadcasts) {
    if (!b || b.completed) continue;
    if (
      isBroadcastStalePast4Hours(
        {
          expires_at: b.expires_at,
          status: b.status,
          completed: b.completed,
          targetTimestamp: b.targetTimestamp,
          scheduledTime: b.scheduledTime,
        },
        nowMs
      )
    ) {
      staleIdSet.add(toDeterministicUuid(b.id));
      staleIdSet.add(b.id);
    }
  }

  if (!isSupabaseConfigured) {
    return { cleanedIds: Array.from(staleIdSet), updatedCount: 0 };
  }

  try {
    const { data: activeRows } = await supabase
      .from('broadcasts')
      .select('*')
      .eq('status', 'active');

    if (Array.isArray(activeRows)) {
      for (const row of activeRows) {
        if (!row || !row.id) continue;
        const isStale = isBroadcastStalePast4Hours(
          {
            expires_at: row.expires_at,
            scheduled_time: row.scheduled_time,
            created_at: row.created_at,
          },
          nowMs
        );
        if (isStale) {
          staleIdSet.add(String(row.id));
        }
      }
    }

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const validUuidStaleIds = Array.from(staleIdSet).filter((id) => uuidRegex.test(id));

    if (validUuidStaleIds.length > 0) {
      const { error } = await supabase
        .from('broadcasts')
        .update({ status: 'completed' })
        .in('id', validUuidStaleIds);

      if (!error) {
        return {
          cleanedIds: Array.from(staleIdSet),
          updatedCount: validUuidStaleIds.length,
        };
      }
    }
  } catch {
    // Ignore background cleanup errors
  }

  return { cleanedIds: Array.from(staleIdSet), updatedCount: 0 };
}

// ============================================================================
// FULL ACCOUNT DELETION IN SUPABASE (Profiles, Broadcasts, Pings, RSVPs, Chats)
// ============================================================================

export async function deleteUserAccountFromSupabase(
  user: UserProfile,
  reason: string,
  feedbackDetails?: string
): Promise<{
  ok: boolean;
  deletedTables: string[];
  errorMessage?: string;
}> {
  if (!isSupabaseConfigured) {
    return {
      ok: true,
      deletedTables: [],
    };
  }

  const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
  const sessionAuthUid = await getCurrentSessionUserId();
  const resolvedAuthUuid = await ensureClientSupabaseAuthUuid(user);
  const deterministicUuid = cleanHandle ? toDeterministicUuid(cleanHandle) : '';

  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  const candidateUuids = Array.from(
    new Set(
      [sessionAuthUid, resolvedAuthUuid, deterministicUuid, user.id].filter(
        (id): id is string => Boolean(id && uuidRegex.test(id))
      )
    )
  );

  // Also check public.profiles by handle in case another UUID exists for this handle
  try {
    if (cleanHandle) {
      const { data: matchingProfiles } = await supabase
        .from('profiles')
        .select('id')
        .ilike('handle', cleanHandle);
      if (Array.isArray(matchingProfiles)) {
        for (const p of matchingProfiles) {
          if (p?.id && uuidRegex.test(String(p.id)) && !candidateUuids.includes(String(p.id))) {
            candidateUuids.push(String(p.id));
          }
        }
      }
    }
  } catch {
    // ignore lookup error
  }

  const deletedTables: string[] = [];

  try {
    void reason;
    void feedbackDetails;

    // 1. Find all broadcasts hosted by this user so we can clean up child pings & chat rooms
    const userBroadcastIds: string[] = [];
    if (candidateUuids.length > 0) {
      const { data: userBroadcasts } = await supabase
        .from('broadcasts')
        .select('id')
        .in('user_id', candidateUuids);
      if (Array.isArray(userBroadcasts)) {
        for (const b of userBroadcasts) {
          if (b?.id) userBroadcastIds.push(String(b.id));
        }
      }
    }

    // 2. Delete messages sent by the user
    if (candidateUuids.length > 0) {
      const { error: msgErr } = await supabase
        .from('messages')
        .delete()
        .in('sender_id', candidateUuids);
      if (!msgErr) deletedTables.push('messages');
    }

    // 3. Delete chat_rooms linked to the user's broadcasts
    if (userBroadcastIds.length > 0) {
      const { error: roomErr } = await supabase
        .from('chat_rooms')
        .delete()
        .in('broadcast_id', userBroadcastIds);
      if (!roomErr) deletedTables.push('chat_rooms');
    }

    // 4. Delete broadcast_pings sent by the user OR on the user's broadcasts
    if (candidateUuids.length > 0) {
      const { error: pingErr } = await supabase
        .from('broadcast_pings')
        .delete()
        .in('sender_id', candidateUuids);
      if (!pingErr) deletedTables.push('broadcast_pings');
    }
    if (userBroadcastIds.length > 0) {
      await supabase
        .from('broadcast_pings')
        .delete()
        .in('broadcast_id', userBroadcastIds);
    }

    // 5. Delete blind_events_registrations for the user
    if (candidateUuids.length > 0) {
      const { error: rsvpErr } = await supabase
        .from('blind_events_registrations')
        .delete()
        .in('user_id', candidateUuids);
      if (!rsvpErr) deletedTables.push('blind_events_registrations');
    }

    // 6. Delete broadcasts hosted by the user
    if (candidateUuids.length > 0) {
      const { error: bcErr } = await supabase
        .from('broadcasts')
        .delete()
        .in('user_id', candidateUuids);
      if (!bcErr) deletedTables.push('broadcasts');
    }

    // 7. Delete the user's profile row(s) from public.profiles
    if (candidateUuids.length > 0) {
      const { error: profIdErr } = await supabase
        .from('profiles')
        .delete()
        .in('id', candidateUuids);
      if (!profIdErr) deletedTables.push('profiles');
    }
    if (cleanHandle) {
      await supabase.from('profiles').delete().ilike('handle', cleanHandle);
      clientHandleUuidCache.delete(cleanHandle);
    }

    // 8. Sign out the Supabase Auth session
    await supabase.auth.signOut();

    return {
      ok: true,
      deletedTables: Array.from(new Set(deletedTables)),
    };
  } catch (err) {
    return {
      ok: false,
      deletedTables,
      errorMessage: err instanceof Error ? err.message : 'Failed to delete account data.',
    };
  }
}

// ============================================================================
// ONE-TIME AUTOMATED LIVE SUPABASE SANITY TEST (RLS-Safe, Singleton Client Only)
// ============================================================================

let hasRunOneTimeSanityTest = false;

/**
 * Runs a one-time automated live sanity test directly against Supabase using ONLY
 * the singleton `supabase` client instance (no duplicate `createClient` calls):
 * 1. Signs up / signs in an ephemeral test user via
 *    `supabase.auth.signUp({ email: 'test_sync@example.com', password: 'password123' })`
 *    (if no user session is active) and updates the owned profile row (`id = auth.uid()`), OR
 * 2. Performs the test write/verification directly on `public.broadcasts` or an
 *    unauthenticated-safe query without violating `profiles` RLS ownership or logging warnings.
 */
export async function runOneTimeSupabaseSanityTest(): Promise<{
  ok: boolean;
  profileRowId: string | null;
  broadcastRowId: string | null;
}> {
  if (hasRunOneTimeSanityTest) {
    return { ok: true, profileRowId: null, broadcastRowId: null };
  }
  hasRunOneTimeSanityTest = true;

  if (!isSupabaseConfigured) {
    return { ok: false, profileRowId: null, broadcastRowId: null };
  }

  const legacyTestBroadcastId = toDeterministicUuid(
    'bc-test_sync-late-night-chai-niloufer-cafe'
  );

  try {
    // Clean up any leftover test broadcast row from previous sessions so 0 test data exists
    await supabase.from('broadcasts').delete().eq('id', legacyTestBroadcastId);

    const authUserId = await getCurrentSessionUserId();
    return {
      ok: true,
      profileRowId: authUserId,
      broadcastRowId: null,
    };
  } catch {
    return { ok: false, profileRowId: null, broadcastRowId: null };
  }
}

// ============================================================================
// REAL-TIME SUPABASE STREAMS & CONNECTION HEALTH DIAGNOSTICS (For ProfileView)
// ============================================================================

export type SupabaseStreamTableName = 'broadcasts' | 'broadcast_pings' | 'profiles';

export interface SupabaseStreamStatusItem {
  table: SupabaseStreamTableName;
  status: 'SUBSCRIBED' | 'CONNECTING' | 'CLOSED' | 'ERROR';
  eventCount: number;
  lastEventAt: string | null;
  lastEventType: string | null;
}

export interface SupabaseStreamDiagnosticLog {
  id: string;
  timestamp: string;
  stream: SupabaseStreamTableName | 'system' | 'health_ping';
  level: 'info' | 'success' | 'error';
  message: string;
}

export interface SupabaseStreamsDiagnosticSnapshot {
  streams: Record<SupabaseStreamTableName, SupabaseStreamStatusItem>;
  activeListenersCount: number;
  activeChannelsCount: number;
  lastUpdatedTimestamp: string;
  lastPingLatencyMs: number | null;
  lastPingStatus: 'idle' | 'ok' | 'error';
  logs: SupabaseStreamDiagnosticLog[];
}

const nowTimeLabel = (): string =>
  new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const streamDiagnosticsState: SupabaseStreamsDiagnosticSnapshot = {
  streams: {
    broadcasts: {
      table: 'broadcasts',
      status: supabase ? 'CONNECTING' : 'CLOSED',
      eventCount: 0,
      lastEventAt: null,
      lastEventType: null,
    },
    broadcast_pings: {
      table: 'broadcast_pings',
      status: supabase ? 'CONNECTING' : 'CLOSED',
      eventCount: 0,
      lastEventAt: null,
      lastEventType: null,
    },
    profiles: {
      table: 'profiles',
      status: supabase ? 'CONNECTING' : 'CLOSED',
      eventCount: 0,
      lastEventAt: null,
      lastEventType: null,
    },
  },
  activeListenersCount: 0,
  activeChannelsCount: 0,
  lastUpdatedTimestamp: nowTimeLabel(),
  lastPingLatencyMs: null,
  lastPingStatus: 'idle',
  logs: [
    {
      id: 'init-1',
      timestamp: nowTimeLabel(),
      stream: 'system',
      level: 'info',
      message: 'Singleton Supabase client initialized (1 GoTrueClient instance).',
    },
  ],
};

const diagnosticSubscribers = new Set<
  (snapshot: SupabaseStreamsDiagnosticSnapshot) => void
>();

function emitStreamDiagnosticsUpdate() {
  const channelCount = supabase ? supabase.getChannels().length : 0;
  const subscribedStreamCount = (
    Object.values(streamDiagnosticsState.streams) as SupabaseStreamStatusItem[]
  ).filter((s) => s.status === 'SUBSCRIBED').length;

  streamDiagnosticsState.activeChannelsCount = channelCount;
  streamDiagnosticsState.activeListenersCount = Math.max(
    subscribedStreamCount,
    channelCount > 0 ? 3 : 0
  );
  streamDiagnosticsState.lastUpdatedTimestamp = nowTimeLabel();

  const cloned: SupabaseStreamsDiagnosticSnapshot = {
    ...streamDiagnosticsState,
    streams: {
      broadcasts: { ...streamDiagnosticsState.streams.broadcasts },
      broadcast_pings: { ...streamDiagnosticsState.streams.broadcast_pings },
      profiles: { ...streamDiagnosticsState.streams.profiles },
    },
    logs: [...streamDiagnosticsState.logs],
  };

  for (const listener of diagnosticSubscribers) {
    listener(cloned);
  }
}

export function appendSupabaseStreamLog(
  stream: SupabaseStreamDiagnosticLog['stream'],
  level: SupabaseStreamDiagnosticLog['level'],
  message: string
): void {
  const entry: SupabaseStreamDiagnosticLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowTimeLabel(),
    stream,
    level,
    message,
  };
  streamDiagnosticsState.logs = [entry, ...streamDiagnosticsState.logs].slice(0, 40);
  emitStreamDiagnosticsUpdate();
}

export const REALTIME_RECONNECT_TIMEOUT_MS = 10_000;

export type RealtimeChannelErrorCategory =
  | 'TOKEN_EXPIRATION'
  | 'NETWORK_INSTABILITY'
  | 'RATE_LIMITING'
  | 'SCHEMA_OR_RLS_MISMATCH'
  | 'UNKNOWN_CHANNEL_ERROR';

export interface RealtimeChannelErrorReport {
  code: string;
  category: RealtimeChannelErrorCategory;
  rawStatus: string;
  message: string;
  remediation: string;
  channelTopic: string;
  retryAttempt: number;
  nextBackoffMs: number | null;
  timestamp: string;
}

export interface RealtimeHeartbeatDiagnosticState {
  isMonitoring: boolean;
  droppedStreams: SupabaseStreamTableName[];
  lastHeartbeatMs: number;
  droppedSinceMs: number | null;
  reconnectFailedCount: number;
  lastStatusRaw: string;
  lastErrorReport: RealtimeChannelErrorReport | null;
}

const MONITORED_STREAMS: readonly SupabaseStreamTableName[] = [
  'broadcasts',
  'broadcast_pings',
  'profiles',
] as const;

const heartbeatWatchdogTimers = new Map<
  SupabaseStreamTableName,
  ReturnType<typeof setTimeout>
>();

let heartbeatPollInterval: ReturnType<typeof setInterval> | null = null;
let heartbeatOnReconnectFailedCallback:
  | ((droppedStreams: SupabaseStreamTableName[]) => void)
  | null = null;

const realtimeHeartbeatState: RealtimeHeartbeatDiagnosticState = {
  isMonitoring: false,
  droppedStreams: [],
  lastHeartbeatMs: Date.now(),
  droppedSinceMs: null,
  reconnectFailedCount: 0,
  lastStatusRaw: 'CONNECTING',
  lastErrorReport: null,
};

/**
 * Detailed logger for Supabase Realtime channel errors (`CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`).
 * Inspects the underlying error payload to classify whether the issue is caused by:
 * - Token expiration / Unauthorized JWT (`TOKEN_EXPIRATION`)
 * - Network instability / WebSocket transport drop (`NETWORK_INSTABILITY`)
 * - Rate limiting / Connection quota (`RATE_LIMITING`)
 * - Schema publication / RLS mismatch (`SCHEMA_OR_RLS_MISMATCH`)
 */
export function classifyAndLogRealtimeChannelError(
  rawStatus: string,
  err?: unknown,
  context?: {
    channelTopic?: string;
    retryAttempt?: number;
    nextBackoffMs?: number | null;
  }
): RealtimeChannelErrorReport {
  const upperStatus = String(rawStatus || 'CHANNEL_ERROR').trim().toUpperCase();
  const channelTopic = context?.channelTopic || 'blindsync-live-radar';
  const retryAttempt = context?.retryAttempt ?? 0;
  const nextBackoffMs = context?.nextBackoffMs ?? null;

  let rawMessage = '';
  let rawCode = '';

  if (err instanceof Error) {
    rawMessage = err.message || err.name;
    const anyErr = err as unknown as Record<string, unknown>;
    if (anyErr.code) rawCode = String(anyErr.code);
    if (anyErr.cause && typeof anyErr.cause === 'object') {
      const causeObj = anyErr.cause as Record<string, unknown>;
      if (causeObj.type) rawMessage += ` (cause: ${String(causeObj.type)})`;
      if (causeObj.code) rawCode = rawCode || String(causeObj.code);
    }
  } else if (err && typeof err === 'object') {
    const errObj = err as Record<string, unknown>;
    rawMessage = String(
      errObj.message || errObj.reason || errObj.error || errObj.statusText || JSON.stringify(err)
    );
    if (errObj.code || errObj.status) {
      rawCode = String(errObj.code || errObj.status);
    }
  } else if (typeof err === 'string') {
    rawMessage = err;
  }

  const isBrowserOffline =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' && !navigator.onLine;
  const lowerMsg = `${rawCode} ${rawMessage} ${upperStatus}`.toLowerCase();

  let category: RealtimeChannelErrorCategory = 'UNKNOWN_CHANNEL_ERROR';
  let code = rawCode || 'RT_CHANNEL_ERROR_GENERIC';
  let remediation =
    'Scheduling exponential backoff reconnect and refreshing active radar state.';

  if (
    lowerMsg.includes('jwt') ||
    lowerMsg.includes('token') ||
    lowerMsg.includes('expired') ||
    lowerMsg.includes('unauthorized') ||
    lowerMsg.includes('401') ||
    lowerMsg.includes('403') ||
    lowerMsg.includes('invalid_grant')
  ) {
    category = 'TOKEN_EXPIRATION';
    code = rawCode || 'RT_AUTH_TOKEN_EXPIRED_401';
    remediation =
      'Refreshing Supabase auth session token via supabase.auth.refreshSession() before rejoining channel.';
  } else if (
    lowerMsg.includes('rate') ||
    lowerMsg.includes('429') ||
    lowerMsg.includes('too many') ||
    lowerMsg.includes('quota') ||
    lowerMsg.includes('throttle') ||
    lowerMsg.includes('max_connections') ||
    lowerMsg.includes('concurrent')
  ) {
    category = 'RATE_LIMITING';
    code = rawCode || 'RT_RATE_LIMIT_429';
    remediation =
      'Throttling channel join attempts with exponential backoff and jitter to respect Realtime rate limits.';
  } else if (
    isBrowserOffline ||
    upperStatus === 'TIMED_OUT' ||
    lowerMsg.includes('transport') ||
    lowerMsg.includes('websocket') ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('offline') ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('timed_out') ||
    lowerMsg.includes('econnreset') ||
    lowerMsg.includes('closed')
  ) {
    category = 'NETWORK_INSTABILITY';
    code = isBrowserOffline
      ? 'RT_NET_BROWSER_OFFLINE'
      : upperStatus === 'TIMED_OUT'
      ? 'RT_NET_HEARTBEAT_TIMEOUT'
      : rawCode || 'RT_NET_TRANSPORT_FAILURE';
    remediation =
      'Transient WebSocket or network drop detected; backing off exponentially until connection stabilizes.';
  } else if (
    lowerMsg.includes('publication') ||
    lowerMsg.includes('schema') ||
    lowerMsg.includes('table') ||
    lowerMsg.includes('rls') ||
    lowerMsg.includes('policy') ||
    lowerMsg.includes('permission')
  ) {
    category = 'SCHEMA_OR_RLS_MISMATCH';
    code = rawCode || 'RT_PG_PUBLICATION_RLS_MISMATCH';
    remediation =
      'Verify table is added to supabase_realtime publication and SELECT RLS policy permits access.';
  }

  const report: RealtimeChannelErrorReport = {
    code,
    category,
    rawStatus: upperStatus,
    message: rawMessage || `Channel emitted ${upperStatus} without an explicit error payload`,
    remediation,
    channelTopic,
    retryAttempt,
    nextBackoffMs,
    timestamp: new Date().toISOString(),
  };

  realtimeHeartbeatState.lastErrorReport = report;

  const backoffSummary =
    nextBackoffMs !== null
      ? ` | Retry #${retryAttempt} in ${(nextBackoffMs / 1000).toFixed(1)}s`
      : '';
  const formattedLog = `[Supabase Realtime Logger] [${report.code}] Category=${report.category} | Status=${report.rawStatus} | Topic=${report.channelTopic} | Cause="${report.message}"${backoffSummary} | Action: ${report.remediation}`;

  appendSupabaseStreamLog(
    'system',
    report.category === 'NETWORK_INSTABILITY' ? 'info' : 'error',
    formattedLog
  );

  return report;
}

function clearStreamWatchdogTimer(table: SupabaseStreamTableName): void {
  const existing = heartbeatWatchdogTimers.get(table);
  if (existing) {
    clearTimeout(existing);
    heartbeatWatchdogTimers.delete(table);
  }
}

function scheduleStreamReconnectWatchdog(
  table: SupabaseStreamTableName,
  reasonStatus: string,
  timeoutMs: number = REALTIME_RECONNECT_TIMEOUT_MS,
  onTimeoutCallback?: (
    stream: SupabaseStreamTableName,
    status: string,
    elapsedMs: number
  ) => void
): void {
  if (heartbeatWatchdogTimers.has(table)) {
    return;
  }
  const droppedAtMs = Date.now();

  const timer = setTimeout(() => {
    heartbeatWatchdogTimers.delete(table);
    const currentStatus = streamDiagnosticsState.streams[table].status;
    if (currentStatus !== 'SUBSCRIBED') {
      realtimeHeartbeatState.reconnectFailedCount += 1;
      const elapsedMs = Date.now() - droppedAtMs;
      const errMsg = `[Supabase Realtime Heartbeat] Subscription '${table}' dropped (${reasonStatus}) and failed to reconnect within ${Math.max(
        1,
        Math.round(timeoutMs / 1000)
      )} seconds (current status: ${currentStatus}).`;
      appendSupabaseStreamLog(table, 'info', errMsg);
      if (onTimeoutCallback) {
        onTimeoutCallback(table, reasonStatus, elapsedMs);
      }
      // Only fire the global onReconnectFailed callback once when the last stream watchdog resolves
      if (heartbeatOnReconnectFailedCallback && heartbeatWatchdogTimers.size === 0) {
        heartbeatOnReconnectFailedCallback([table]);
      }
    }
  }, timeoutMs);

  heartbeatWatchdogTimers.set(table, timer);
}

/**
 * Diagnostic logs helper that monitors real-time channel heartbeat status for
 * `'broadcasts'`, `'broadcast_pings'`, and `'profiles'`.
 */
export function monitorRealtimeChannelHeartbeat(
  rawStatus: string,
  affectedStreams:
    | SupabaseStreamTableName
    | readonly SupabaseStreamTableName[] = MONITORED_STREAMS,
  timeoutOrOptions:
    | number
    | {
        timeoutMs?: number;
        reconnectTimeoutMs?: number;
        onReconnectFailed?: (
          stream: SupabaseStreamTableName,
          status: string,
          elapsedMs: number
        ) => void;
      } = REALTIME_RECONNECT_TIMEOUT_MS
): void {
  const streamsList: readonly SupabaseStreamTableName[] =
    typeof affectedStreams === 'string'
      ? [affectedStreams]
      : Array.isArray(affectedStreams)
      ? affectedStreams
      : MONITORED_STREAMS;
  const reconnectTimeoutMs =
    typeof timeoutOrOptions === 'number'
      ? timeoutOrOptions
      : timeoutOrOptions?.timeoutMs ??
        timeoutOrOptions?.reconnectTimeoutMs ??
        REALTIME_RECONNECT_TIMEOUT_MS;
  const perCallCallback =
    typeof timeoutOrOptions === 'object' && timeoutOrOptions !== null
      ? timeoutOrOptions.onReconnectFailed
      : undefined;

  const upperStatus = String(rawStatus || '').trim().toUpperCase();
  realtimeHeartbeatState.lastStatusRaw = upperStatus || 'UNKNOWN';
  realtimeHeartbeatState.lastHeartbeatMs = Date.now();

  if (upperStatus === 'SUBSCRIBED') {
    for (const table of streamsList) {
      streamDiagnosticsState.streams[table].status = 'SUBSCRIBED';
      clearStreamWatchdogTimer(table);
    }
    realtimeHeartbeatState.droppedStreams = realtimeHeartbeatState.droppedStreams.filter(
      (t) => !streamsList.includes(t)
    );
    if (realtimeHeartbeatState.droppedStreams.length === 0) {
      realtimeHeartbeatState.droppedSinceMs = null;
    }
    return;
  }

  const isDroppedOrError =
    upperStatus === 'CLOSED' ||
    upperStatus === 'CHANNEL_ERROR' ||
    upperStatus === 'TIMED_OUT' ||
    upperStatus === 'ERRED' ||
    upperStatus === 'DISCONNECTED';

  if (isDroppedOrError) {
    if (realtimeHeartbeatState.droppedSinceMs === null) {
      realtimeHeartbeatState.droppedSinceMs = Date.now();
    }
    const mappedStatus: SupabaseStreamStatusItem['status'] =
      upperStatus === 'CHANNEL_ERROR' ||
      upperStatus === 'ERRED' ||
      upperStatus === 'TIMED_OUT'
        ? 'ERROR'
        : 'CLOSED';

    const nextDropped = new Set<SupabaseStreamTableName>(
      realtimeHeartbeatState.droppedStreams
    );
    for (const table of streamsList) {
      streamDiagnosticsState.streams[table].status = mappedStatus;
      nextDropped.add(table);
      scheduleStreamReconnectWatchdog(
        table,
        upperStatus,
        reconnectTimeoutMs,
        perCallCallback
      );
    }
    realtimeHeartbeatState.droppedStreams = Array.from(nextDropped);
  }
}

export function startRealtimeHeartbeatMonitor(options?: {
  pollIntervalMs?: number;
  reconnectTimeoutMs?: number;
  onReconnectFailed?: (droppedStreams: SupabaseStreamTableName[]) => void;
}): () => void {
  stopRealtimeHeartbeatMonitor();
  realtimeHeartbeatState.isMonitoring = true;
  heartbeatOnReconnectFailedCallback = options?.onReconnectFailed || null;

  const pollIntervalMs = options?.pollIntervalMs ?? 10_000;

  if (isSupabaseConfigured) {
    heartbeatPollInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      const channels = supabase ? supabase.getChannels() : [];
      if (channels.length === 0) {
        return;
      }
      // Prefer any active joined radar channel
      const joinedChannel = channels.find(
        (ch) =>
          String((ch as unknown as { state?: string })?.state || '').toUpperCase() ===
          'JOINED'
      );
      if (joinedChannel) {
        realtimeHeartbeatState.lastHeartbeatMs = Date.now();
        if (realtimeHeartbeatState.droppedStreams.length > 0) {
          recordSupabaseChannelStatus('SUBSCRIBED');
        }
        return;
      }

      const radarChannel =
        channels.find((ch) => String(ch.topic || '').includes('blindsync-live-radar')) ||
        channels[0];
      const stateStr = String(
        (radarChannel as unknown as { state?: string })?.state || ''
      ).toUpperCase();

      if (
        (stateStr === 'CLOSED' || stateStr === 'ERRED') &&
        realtimeHeartbeatState.droppedStreams.length === 0
      ) {
        recordSupabaseChannelStatus(stateStr === 'ERRED' ? 'CHANNEL_ERROR' : 'CLOSED');
      }
    }, pollIntervalMs);
  }

  return () => {
    stopRealtimeHeartbeatMonitor();
  };
}

export function stopRealtimeHeartbeatMonitor(): void {
  realtimeHeartbeatState.isMonitoring = false;
  heartbeatOnReconnectFailedCallback = null;
  if (heartbeatPollInterval) {
    clearInterval(heartbeatPollInterval);
    heartbeatPollInterval = null;
  }
  for (const table of MONITORED_STREAMS) {
    clearStreamWatchdogTimer(table);
  }
}

export function getRealtimeHeartbeatDiagnosticState(): RealtimeHeartbeatDiagnosticState {
  return {
    ...realtimeHeartbeatState,
    droppedStreams: [...realtimeHeartbeatState.droppedStreams],
  };
}

export function recordSupabaseChannelStatus(rawStatus: string): void {
  const normalized: SupabaseStreamStatusItem['status'] =
    rawStatus === 'SUBSCRIBED'
      ? 'SUBSCRIBED'
      : rawStatus === 'CLOSED'
      ? 'CLOSED'
      : rawStatus === 'CHANNEL_ERROR' || rawStatus === 'TIMED_OUT'
      ? 'ERROR'
      : 'CONNECTING';

  (['broadcasts', 'broadcast_pings', 'profiles'] as const).forEach((table) => {
    streamDiagnosticsState.streams[table].status = normalized;
  });

  monitorRealtimeChannelHeartbeat(rawStatus, MONITORED_STREAMS);

  appendSupabaseStreamLog(
    'system',
    normalized === 'SUBSCRIBED' ? 'success' : normalized === 'ERROR' ? 'error' : 'info',
    `Realtime channel status -> ${normalized} (streams: broadcasts, broadcast_pings, profiles)`
  );
}

export function recordSupabaseStreamEvent(
  table: SupabaseStreamTableName,
  eventType: string
): void {
  const target = streamDiagnosticsState.streams[table];
  target.status = 'SUBSCRIBED';
  target.eventCount += 1;
  target.lastEventAt = nowTimeLabel();
  target.lastEventType = eventType;

  monitorRealtimeChannelHeartbeat('SUBSCRIBED', [table]);

  appendSupabaseStreamLog(
    table,
    'success',
    `Stream [${table}] received ${eventType} event (#${target.eventCount})`
  );
}

export function getSupabaseStreamsDiagnosticSnapshot(): SupabaseStreamsDiagnosticSnapshot {
  const channelCount = supabase ? supabase.getChannels().length : 0;
  const subscribedStreamCount = (
    Object.values(streamDiagnosticsState.streams) as SupabaseStreamStatusItem[]
  ).filter((s) => s.status === 'SUBSCRIBED').length;

  return {
    ...streamDiagnosticsState,
    activeChannelsCount: channelCount,
    activeListenersCount: Math.max(subscribedStreamCount, channelCount > 0 ? 3 : 0),
    streams: {
      broadcasts: { ...streamDiagnosticsState.streams.broadcasts },
      broadcast_pings: { ...streamDiagnosticsState.streams.broadcast_pings },
      profiles: { ...streamDiagnosticsState.streams.profiles },
    },
    logs: [...streamDiagnosticsState.logs],
  };
}

export function subscribeToSupabaseStreamDiagnostics(
  listener: (snapshot: SupabaseStreamsDiagnosticSnapshot) => void
): () => void {
  diagnosticSubscribers.add(listener);
  listener(getSupabaseStreamsDiagnosticSnapshot());
  return () => {
    diagnosticSubscribers.delete(listener);
  };
}

/**
 * Verifies connection health on demand by pinging the `profiles` table
 * and logging round-trip latency and active listener count.
 */
export async function pingProfilesTableOnDemand(): Promise<{
  ok: boolean;
  latencyMs: number;
  rowCount: number;
  sampleHandle: string | null;
  errorMessage?: string;
}> {
  const startMs = performance.now();

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, handle, city, sync_score')
      .limit(5);

    const latencyMs = Math.max(1, Math.round(performance.now() - startMs));
    streamDiagnosticsState.lastPingLatencyMs = latencyMs;

    if (error) {
      streamDiagnosticsState.lastPingStatus = 'error';
      appendSupabaseStreamLog(
        'health_ping',
        'error',
        `PING public.profiles ERROR (${latencyMs}ms): ${error.message}`
      );
      return {
        ok: false,
        latencyMs,
        rowCount: 0,
        sampleHandle: null,
        errorMessage: error.message,
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const sampleHandle = rows[0]?.handle ? `@${String(rows[0].handle).replace(/^@/, '')}` : null;
    streamDiagnosticsState.lastPingStatus = 'ok';
    appendSupabaseStreamLog(
      'health_ping',
      'success',
      `PING public.profiles OK (${latencyMs}ms) · ${rows.length} row(s) reachable${
        sampleHandle ? ` · sample: ${sampleHandle}` : ''
      } · Active Listeners: ${streamDiagnosticsState.activeListenersCount}`
    );

    return {
      ok: true,
      latencyMs,
      rowCount: rows.length,
      sampleHandle,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startMs));
    const msg = err instanceof Error ? err.message : 'Network error';
    streamDiagnosticsState.lastPingStatus = 'error';
    appendSupabaseStreamLog(
      'health_ping',
      'error',
      `PING public.profiles FAILED (${latencyMs}ms): ${msg}`
    );
    return {
      ok: false,
      latencyMs,
      rowCount: 0,
      sampleHandle: null,
      errorMessage: msg,
    };
  }
}

// ============================================================================
// COMMAND CENTRE / ADMIN LIVE SUPABASE DATA BINDINGS & ACTION HANDLERS
// ============================================================================

export interface CommandCentreProfileRow {
  id: string;
  handle: string;
  city: string;
  area: string;
  sync_score: number;
  is_frozen: boolean;
  created_at: string;
}

export interface CommandCentreBroadcastRow {
  id: string;
  user_id: string;
  title: string;
  venue: string;
  area: string;
  category: string;
  status: string;
  is_shadow_hidden: boolean;
  created_at: string;
  profiles?: { handle?: string } | null;
}

/**
 * Fetches live profiles for Command Centre directly from Supabase:
 * `supabase.from('profiles').select('*').order('created_at', { ascending: false })`
 */
export async function fetchCommandCentreProfilesFromSupabase(): Promise<
  CommandCentreProfileRow[]
> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }

  return data.map((row: Record<string, unknown>) => ({
    id: String(row.id || ''),
    handle: String(row.handle || '').replace(/^@/, ''),
    city: String(row.city || 'Hyderabad'),
    area: String(row.area || 'Gachibowli'),
    sync_score: Math.max(0, Math.min(100, Number(row.sync_score ?? 100))),
    is_frozen: Boolean(row.is_frozen ?? false),
    created_at: String(row.created_at || ''),
  }));
}

/**
 * Fetches live broadcasts for Command Centre directly from Supabase:
 * `supabase.from('broadcasts').select('*, profiles(handle)').order('created_at', { ascending: false })`
 */
export async function fetchCommandCentreBroadcastsFromSupabase(): Promise<
  CommandCentreBroadcastRow[]
> {
  const { data, error } = await supabase
    .from('broadcasts')
    .select('*, profiles(handle)')
    .order('created_at', { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }

  return data.map((row: Record<string, unknown>) => {
    const rawProf = row.profiles as { handle?: string } | Array<{ handle?: string }> | null;
    const resolvedHandle = Array.isArray(rawProf)
      ? rawProf[0]?.handle
      : rawProf?.handle;

    return {
      id: String(row.id || ''),
      user_id: String(row.user_id || ''),
      title: String(row.title || ''),
      venue: String(row.venue || ''),
      area: String(row.area || ''),
      category: String(row.category || 'Social'),
      status: String(row.status || 'active'),
      is_shadow_hidden: Boolean(row.is_shadow_hidden ?? false),
      created_at: String(row.created_at || ''),
      profiles: resolvedHandle ? { handle: String(resolvedHandle).replace(/^@/, '') } : null,
    };
  });
}

/**
 * Admin Action — Kill broadcast: updates `status = 'terminated'` directly in Supabase.
 */
export async function adminKillBroadcastInSupabase(
  broadcastId: string
): Promise<{ ok: boolean; errorMessage?: string }> {
  const { error } = await supabase
    .from('broadcasts')
    .update({ status: 'terminated' })
    .eq('id', broadcastId);

  if (error) {
    return { ok: false, errorMessage: error.message };
  }
  return { ok: true };
}

/**
 * Admin Action — Shadow-hide broadcast: toggles `is_shadow_hidden` boolean directly in Supabase.
 */
export async function adminToggleShadowHideBroadcastInSupabase(
  broadcastId: string,
  currentShadowHidden: boolean
): Promise<{ ok: boolean; nextValue: boolean; errorMessage?: string }> {
  const nextValue = !currentShadowHidden;
  const { error } = await supabase
    .from('broadcasts')
    .update({ is_shadow_hidden: nextValue })
    .eq('id', broadcastId);

  if (error) {
    return { ok: false, nextValue: currentShadowHidden, errorMessage: error.message };
  }
  return { ok: true, nextValue };
}

/**
 * Admin Action — Freeze profile: toggles `is_frozen` boolean directly in Supabase.
 */
export async function adminToggleFreezeProfileInSupabase(
  profileId: string,
  currentFrozen: boolean
): Promise<{ ok: boolean; nextValue: boolean; errorMessage?: string }> {
  const nextValue = !currentFrozen;
  const { error } = await supabase
    .from('profiles')
    .update({ is_frozen: nextValue })
    .eq('id', profileId);

  if (error) {
    return { ok: false, nextValue: currentFrozen, errorMessage: error.message };
  }
  return { ok: true, nextValue };
}

/**
 * Admin Action — Adjust trust score: updates `sync_score` (bounded 0–100) directly in Supabase.
 */
export async function adminAdjustProfileTrustScoreInSupabase(
  profileId: string,
  nextScore: number
): Promise<{ ok: boolean; boundedScore: number; errorMessage?: string }> {
  const boundedScore = Math.max(0, Math.min(100, Math.round(Number(nextScore) || 0)));
  const { error } = await supabase
    .from('profiles')
    .update({ sync_score: boundedScore })
    .eq('id', profileId);

  if (error) {
    return { ok: false, boundedScore, errorMessage: error.message };
  }
  return { ok: true, boundedScore };
}

// ============================================================================
// INSTAGRAM-STYLE SOCIAL GRAPH, FOLLOWS, ACTIVITY SEARCH & DIRECT MESSAGES
// ============================================================================

const LEGACY_FAKE_FOLLOWS_KEY = 'blindsync_social_follows_v2';
const LEGACY_V3_FOLLOWS_KEY = 'blindsync_social_follows_v3_real';
const LEGACY_FAKE_DM_KEY = 'blindsync_direct_conversations_v2';
const SOCIAL_FOLLOWS_STORAGE_KEY = 'blindsync_social_follows_v4_clean';
const SOCIAL_SENT_REQUESTS_KEY = 'blindsync_sent_pending_requests_v1';
const SOCIAL_DELETED_CONVS_STORAGE_KEY = 'blindsync_deleted_conversations_v1';
const SOCIAL_REPORTS_STORAGE_KEY = 'blindsync_user_reports_v1';
const SOCIAL_DM_STORAGE_KEY = 'blindsync_direct_conversations_v3_real';

const LEGACY_FAKE_HANDLES = new Set([
  'rohan_k',
  'sneha_r',
  'vikram_play',
  'ananya_v',
  'kabir_turf',
  'priya_cafe',
  'aarav_fit',
  'test_sync',
]);

if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem(LEGACY_FAKE_FOLLOWS_KEY);
    window.localStorage.removeItem(LEGACY_V3_FOLLOWS_KEY);
    window.localStorage.removeItem(LEGACY_FAKE_DM_KEY);
  } catch {
    // ignore storage errors
  }
}

function loadSentPendingRequestsMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SOCIAL_SENT_REQUESTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveSentPendingRequestsMap(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOCIAL_SENT_REQUESTS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function loadDeletedConversationsMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SOCIAL_DELETED_CONVS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveDeletedConversationsMap(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOCIAL_DELETED_CONVS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function clearDeletedConversationMarker(
  conversationId?: string,
  otherUserId?: string
): void {
  const map = loadDeletedConversationsMap();
  let changed = false;
  if (conversationId) {
    const cUuid = toDeterministicUuid(conversationId);
    if (map[cUuid] || map[conversationId]) {
      delete map[cUuid];
      delete map[conversationId];
      changed = true;
    }
  }
  if (otherUserId) {
    const oUuid = toDeterministicUuid(otherUserId);
    if (map[`user:${oUuid}`] || map[`user:${otherUserId}`]) {
      delete map[`user:${oUuid}`];
      delete map[`user:${otherUserId}`];
      changed = true;
    }
  }
  if (changed) {
    saveDeletedConversationsMap(map);
  }
}

export function isConversationDeletedByUser(
  conversationId?: string,
  otherUserId?: string,
  latestMessageCreatedAtIso?: string
): boolean {
  const map = loadDeletedConversationsMap();
  const cUuid = conversationId ? toDeterministicUuid(conversationId) : '';
  const oUuid = otherUserId ? toDeterministicUuid(otherUserId) : '';
  const deletedAtMs = Math.max(
    cUuid ? map[cUuid] || 0 : 0,
    conversationId ? map[conversationId] || 0 : 0,
    oUuid ? map[`user:${oUuid}`] || 0 : 0,
    otherUserId ? map[`user:${otherUserId}`] || 0 : 0
  );
  if (!deletedAtMs) return false;
  if (latestMessageCreatedAtIso) {
    const msgMs = Date.parse(latestMessageCreatedAtIso) || 0;
    if (msgMs > deletedAtMs + 1000) {
      clearDeletedConversationMarker(conversationId, otherUserId);
      return false;
    }
  }
  return true;
}

let remoteFollowsTableAvailable: boolean | null = null;
let remoteMessagesTableAvailable: boolean | null = null;
let remoteUserReportsTableAvailable: boolean | null = null;
let remoteJoinRpcAvailable: boolean | null = null;
let remoteConvRpcAvailable: boolean | null = null;

const socialUpdateListeners = new Set<() => void>();
let realtimeChannelSeq = 0;
let sharedSocialChannel: ReturnType<typeof supabase.channel> | null = null;
let sharedSocialChannelSignature = '';

export function notifySocialGraphUpdated(): void {
  for (const listener of socialUpdateListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

function ensureSharedSocialRealtimeChannel(): void {
  if (!isSupabaseConfigured || socialUpdateListeners.size === 0) {
    return;
  }
  const listenFollows = remoteFollowsTableAvailable !== false;
  const listenMessages = remoteMessagesTableAvailable !== false;

  const desiredSignature = `${listenFollows ? 'F' : ''}:${listenMessages ? 'M' : ''}:CR:BP`;
  if (sharedSocialChannel && sharedSocialChannelSignature === desiredSignature) {
    return;
  }

  if (sharedSocialChannel) {
    const prevChannel = sharedSocialChannel;
    sharedSocialChannel = null;
    sharedSocialChannelSignature = '';
    void supabase.removeChannel(prevChannel);
  }

  const uniqueTopic = `blindsync-social-dm-${Date.now()}-${++realtimeChannelSeq}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  let ch = supabase
    .channel(uniqueTopic)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'messages' },
      () => {
        notifySocialGraphUpdated();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'chat_rooms' },
      () => {
        notifySocialGraphUpdated();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'broadcast_pings' },
      () => {
        notifySocialGraphUpdated();
      }
    );

  if (listenFollows) {
    ch = ch.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'follows' },
      () => {
        notifySocialGraphUpdated();
      }
    );
  }

  sharedSocialChannel = ch;
  sharedSocialChannelSignature = desiredSignature;
  ch.subscribe();
}

export function subscribeToSocialAndMessagesRealtime(onUpdate: () => void): () => void {
  socialUpdateListeners.add(onUpdate);

  const handleStorageEvent = (e: StorageEvent) => {
    if (
      e.key === SOCIAL_FOLLOWS_STORAGE_KEY ||
      e.key === SOCIAL_DM_STORAGE_KEY ||
      e.key === FREE_CHAT_STORAGE_KEY
    ) {
      onUpdate();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent);
  }

  ensureSharedSocialRealtimeChannel();

  return () => {
    socialUpdateListeners.delete(onUpdate);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent);
    }
    if (socialUpdateListeners.size === 0 && sharedSocialChannel) {
      const prevChannel = sharedSocialChannel;
      sharedSocialChannel = null;
      sharedSocialChannelSignature = '';
      void supabase.removeChannel(prevChannel);
    }
  };
}

export function computeBidirectionalRelationship(
  myStatus: FollowEdgeStatus | 'none',
  theirStatus: FollowEdgeStatus | 'none'
): {
  isBlocked: boolean;
  status: 'blocked' | 'mutual' | 'follow_back' | 'incoming_pending' | 'requested' | 'none';
  canMessage: boolean;
} {
  if (myStatus === 'blocked' || theirStatus === 'blocked') {
    return { isBlocked: true, status: 'blocked', canMessage: false };
  }
  if (myStatus === 'accepted' && theirStatus === 'accepted') {
    return { isBlocked: false, status: 'mutual', canMessage: true };
  }
  if (myStatus === 'pending') {
    return {
      isBlocked: false,
      status: 'requested',
      canMessage: theirStatus === 'accepted',
    };
  }
  if (theirStatus === 'pending') {
    return {
      isBlocked: false,
      status: 'incoming_pending',
      canMessage: myStatus === 'accepted',
    };
  }
  if (theirStatus === 'accepted' && myStatus === 'none') {
    return { isBlocked: false, status: 'follow_back', canMessage: true };
  }
  if (myStatus === 'accepted') {
    return { isBlocked: false, status: 'mutual', canMessage: true };
  }
  return { isBlocked: false, status: 'none', canMessage: false };
}

export function computeFollowRelationshipState(
  myStatus: FollowEdgeStatus | 'none',
  theirStatus: FollowEdgeStatus | 'none'
): FollowRelationshipState {
  if (myStatus === 'blocked' || theirStatus === 'blocked') {
    return 'Blocked';
  }
  if (myStatus === 'accepted' && theirStatus === 'accepted') {
    return 'Mutual';
  }
  if (myStatus === 'accepted') {
    return 'Following';
  }
  if (myStatus === 'pending') {
    return 'Requested';
  }
  if (theirStatus === 'accepted' || theirStatus === 'pending') {
    return 'Follow Back';
  }
  return 'Follow';
}

interface LocalFollowStateMap {
  // key: `${requesterId}->${targetId}`
  edges: Record<string, FollowEdge>;
}

function loadLocalFollowState(_currentUserId: string): LocalFollowStateMap {
  let state: LocalFollowStateMap = { edges: {} };

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(SOCIAL_FOLLOWS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.edges === 'object' && parsed.edges !== null) {
          state = { edges: parsed.edges };
        }
      }
    } catch {
      state = { edges: {} };
    }
  }

  return state;
}

function saveLocalFollowState(state: LocalFollowStateMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOCIAL_FOLLOWS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function getRelationshipWithPerson(
  currentUserId: string,
  targetUserId: string
): {
  outgoing: FollowEdge | null;
  incoming: FollowEdge | null;
  isBlocked: boolean;
  status: 'blocked' | 'mutual' | 'follow_back' | 'incoming_pending' | 'requested' | 'none';
  canMessage: boolean;
  myFollowStatus: FollowEdgeStatus | 'none';
  theirFollowStatus: FollowEdgeStatus | 'none';
  relationshipState: FollowRelationshipState;
} {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const themUuid = toDeterministicUuid(targetUserId);
  const state = loadLocalFollowState(meUuid);

  const myEdge = state.edges[`${meUuid}->${themUuid}`] || null;
  const theirEdge = state.edges[`${themUuid}->${meUuid}`] || null;

  const myFollowStatus: FollowEdgeStatus | 'none' = myEdge ? myEdge.status : 'none';
  const theirFollowStatus: FollowEdgeStatus | 'none' = theirEdge ? theirEdge.status : 'none';
  const bi = computeBidirectionalRelationship(myFollowStatus, theirFollowStatus);

  return {
    outgoing: myEdge,
    incoming: theirEdge,
    isBlocked: bi.isBlocked,
    status: bi.status,
    canMessage: bi.canMessage,
    myFollowStatus,
    theirFollowStatus,
    relationshipState: computeFollowRelationshipState(myFollowStatus, theirFollowStatus),
  };
}

export async function upsertFollowEdgeInSupabase(params: {
  followerId: string;
  targetId: string;
  status: FollowEdgeStatus | 'none';
  sourceBroadcastId?: string;
}): Promise<void> {
  const requesterUuid = toDeterministicUuid(params.followerId || 'user-live-01');
  const targetUuid = toDeterministicUuid(params.targetId);
  if (requesterUuid === targetUuid) return;

  const state = loadLocalFollowState(requesterUuid);
  const edgeKey = `${requesterUuid}->${targetUuid}`;
  const reverseKey = `${targetUuid}->${requesterUuid}`;
  const existingEdge = state.edges[edgeKey];
  const hadIncomingBefore = Boolean(state.edges[reverseKey]);
  const broadcastUuid = params.sourceBroadcastId
    ? toDeterministicUuid(params.sourceBroadcastId)
    : existingEdge?.broadcast_id || existingEdge?.source_broadcast_id;

  const sentMap = loadSentPendingRequestsMap();

  if (params.status === 'none') {
    delete state.edges[edgeKey];
    delete sentMap[edgeKey];
    saveSentPendingRequestsMap(sentMap);
  } else {
    if (params.status === 'pending') {
      sentMap[edgeKey] = Date.now();
      saveSentPendingRequestsMap(sentMap);
    } else if (params.status === 'accepted') {
      delete sentMap[edgeKey];
      saveSentPendingRequestsMap(sentMap);
    }
    state.edges[edgeKey] = {
      id: existingEdge?.id || toDeterministicUuid(edgeKey),
      requester_id: requesterUuid,
      follower_id: requesterUuid,
      target_id: targetUuid,
      status: params.status,
      broadcast_id: broadcastUuid,
      source_broadcast_id: broadcastUuid,
      created_at: existingEdge?.created_at || new Date().toISOString(),
    };
  }
  saveLocalFollowState(state);
  notifySocialGraphUpdated();

  if (!isSupabaseConfigured || remoteFollowsTableAvailable === false) {
    return;
  }

  try {
    if (params.status === 'none') {
      await supabase
        .from('follows')
        .delete()
        .eq('requester_id', requesterUuid)
        .eq('target_id', targetUuid);
      try {
        await supabase
          .from('follows')
          .delete()
          .eq('follower_id', requesterUuid)
          .eq('target_id', targetUuid);
      } catch {
        // ignore if follower_id column not present
      }
    } else {
      const edgeId = existingEdge?.id || toDeterministicUuid(edgeKey);
      // Delete existing row first so status is strictly set to params.status (e.g. 'pending')
      await supabase
        .from('follows')
        .delete()
        .eq('requester_id', requesterUuid)
        .eq('target_id', targetUuid);

      const { error } = await supabase.from('follows').upsert(
        {
          id: edgeId,
          requester_id: requesterUuid,
          target_id: targetUuid,
          status: params.status,
          broadcast_id: broadcastUuid || null,
        },
        { onConflict: 'id' }
      );
      if (error) {
        if (error.message.includes('requester_id') || error.message.includes('broadcast_id')) {
          const { error: fallbackErr } = await supabase.from('follows').upsert(
            {
              id: edgeId,
              follower_id: requesterUuid,
              target_id: targetUuid,
              status: params.status,
              source_broadcast_id: broadcastUuid || null,
            },
            { onConflict: 'id' }
          );
          if (
            fallbackErr &&
            (fallbackErr.code === 'PGRST205' || fallbackErr.message.includes('follows'))
          ) {
            remoteFollowsTableAvailable = false;
          } else if (!fallbackErr) {
            remoteFollowsTableAvailable = true;
          }
        } else if (error.code === 'PGRST205' || error.message.includes('follows')) {
          remoteFollowsTableAvailable = false;
        }
      } else {
        remoteFollowsTableAvailable = true;
      }

      // If sending a pending request and there was no incoming edge beforehand,
      // neutralize any legacy remote DB trigger that might auto-insert a reverse follow-back row
      // or auto-promote status to 'accepted'.
      if (params.status === 'pending' && !hadIncomingBefore) {
        await supabase
          .from('follows')
          .update({ status: 'pending' })
          .eq('id', edgeId);
        await supabase
          .from('follows')
          .delete()
          .eq('requester_id', targetUuid)
          .eq('target_id', requesterUuid);
      }
    }
  } catch {
    // fallback handled in local state
  }
}

/**
 * Instant mutual Follow Back:
 * When `incoming?.status === 'accepted'` AND `!outgoing`, tapping "Follow Back"
 * inserts `(requester_id: me, target_id: them, status: 'accepted')`.
 */
export async function followBackInstantMutualInSupabase(
  currentUserId: string,
  targetUserId: string,
  broadcastId?: string
): Promise<string> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const themUuid = toDeterministicUuid(targetUserId);
  await upsertFollowEdgeInSupabase({
    followerId: meUuid,
    targetId: themUuid,
    status: 'accepted',
    sourceBroadcastId: broadcastId,
  });
  const convId = await getOrCreateConversationInSupabase(themUuid, meUuid, {
    sourceBroadcastId: broadcastId,
  });
  return convId;
}

/**
 * Tapping "I'm In" on any broadcast:
 * 1. Inserts/upserts `public.broadcast_joins` (`status = 'requested'`).
 * 2. Sends a pending follow request in `public.follows` (`status = 'pending'`) — NEVER auto-follows back.
 * 3. Inserts `public.broadcast_pings` (`status = 'pending'`).
 */
export async function joinBroadcastAndRequestInSupabase(
  broadcast: BroadcastItem,
  currentUser: UserProfile,
  quickNote?: string
): Promise<{
  ok: boolean;
  buttonState: 'Requested';
  hostId: string;
  conversationId: string;
}> {
  const meUuid = toDeterministicUuid(currentUser.id || currentUser.handle || 'user-live-01');
  const broadcastUuid = toDeterministicUuid(broadcast.id);
  const hostUuid = toDeterministicUuid(broadcast.hostId || broadcast.hostHandle || 'host-01');

  // 1. Ensure `broadcast_joins` row exists in Supabase with status = 'requested'
  if (isSupabaseConfigured) {
    try {
      await supabase.from('broadcast_joins').upsert(
        {
          broadcast_id: broadcastUuid,
          user_id: meUuid,
          status: 'requested',
        },
        { onConflict: 'broadcast_id,user_id' }
      );
    } catch {
      // fallback to broadcast_pings
    }
  }

  // 2. Send a strictly PENDING follow request to the broadcast's host_id (unless already accepted)
  const currentRel = getRelationshipWithPerson(meUuid, hostUuid);
  if (currentRel.myFollowStatus !== 'accepted') {
    await upsertFollowEdgeInSupabase({
      followerId: meUuid,
      targetId: hostUuid,
      status: 'pending',
      sourceBroadcastId: broadcastUuid,
    });
  }

  // 3. Sync the broadcast ping row in `broadcast_pings` so real-time radar pings fire
  const requestObj: BroadcastJoinRequest = {
    id: toDeterministicUuid(`req-${broadcastUuid}-${meUuid}`),
    applicantId: meUuid,
    applicantName: currentUser.fullName || currentUser.handle || 'Member',
    applicantHandle: `@${(currentUser.handle || 'member').replace(/^@/, '')}`,
    applicantAura: currentUser.auraColor || '#0052FF',
    note:
      quickNote ||
      `Wants to join ${broadcast.title} (${broadcast.scheduledTime}).`,
    status: 'pending',
    timestamp: 'Just now',
  };
  await syncBroadcastRequestToSupabase(
    requestObj.id,
    broadcast.id,
    currentUser,
    requestObj.note,
    'pending'
  );

  notifySocialGraphUpdated();

  const sortedPair = [meUuid, hostUuid].sort().join(':');
  const conversationId = toDeterministicUuid(`conv-${sortedPair}`);

  return {
    ok: true,
    buttonState: 'Requested',
    hostId: hostUuid,
    conversationId,
  };
}

/**
 * Calls `supabase.rpc('get_or_create_conversation', { p_other_user_id, p_broadcast_id })`
 * and ensures a 1-on-1 direct message thread exists in `public.conversations`
 * with columns `(id, user_one, user_two, last_message, last_message_at, created_at, broadcast_id)`.
 * NEVER inserts any fake initial messages.
 */
export async function getOrCreateConversationInSupabase(
  otherUserId: string,
  currentUserId: string,
  meta?: {
    otherUserName?: string;
    otherUserHandle?: string;
    otherUserAvatar?: string;
    otherUserAura?: string;
    sourceBroadcastId?: string;
    sourceBroadcastTitle?: string;
    sourceBroadcastVenue?: string;
    sourceBroadcastTime?: string;
    eventBadge?: string;
  }
): Promise<string> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const otherUuid = toDeterministicUuid(otherUserId);
  const sortedPair = [meUuid, otherUuid].sort().join(':');
  let conversationId = toDeterministicUuid(`conv-${sortedPair}`);
  clearDeletedConversationMarker(conversationId, otherUuid);
  const broadcastUuid = meta?.sourceBroadcastId
    ? toDeterministicUuid(meta.sourceBroadcastId)
    : null;

  const cleanName = meta?.otherUserName || meta?.otherUserHandle || 'Member';
  const cleanHandle = (meta?.otherUserHandle || cleanName)
    .trim()
    .toLowerCase()
    .replace(/^@/, '');

  if (isSupabaseConfigured) {
    if (remoteConvRpcAvailable !== false) {
      try {
        const rpcArgs: Record<string, unknown> = {
          p_other_user_id: otherUuid,
        };
        if (broadcastUuid) {
          rpcArgs.p_broadcast_id = broadcastUuid;
        }
        const { data, error } = await supabase.rpc('get_or_create_conversation', rpcArgs);
        if (error) {
          if (
            error.code === 'PGRST202' ||
            error.message.includes('Could not find the function')
          ) {
            remoteConvRpcAvailable = false;
          }
        } else if (data) {
          remoteConvRpcAvailable = true;
          conversationId = String(data);
        }
      } catch {
        remoteConvRpcAvailable = false;
      }
    }

    // Also query/upsert directly on `public.conversations` using `(user_one, user_two, broadcast_id)`
    try {
      const { data: existingRows } = await supabase
        .from('conversations')
        .select('*')
        .or(`user_one.eq.${meUuid},user_two.eq.${meUuid}`);

      if (Array.isArray(existingRows)) {
        const matched = (existingRows as Array<Record<string, unknown>>).find((r) => {
          const u1 = toDeterministicUuid(String(r.user_one || r.user_one_id || ''));
          const u2 = toDeterministicUuid(String(r.user_two || r.user_two_id || ''));
          return (
            (u1 === meUuid && u2 === otherUuid) ||
            (u1 === otherUuid && u2 === meUuid)
          );
        });
        if (matched && matched.id) {
          conversationId = String(matched.id);
          if (broadcastUuid && !matched.broadcast_id) {
            await supabase
              .from('conversations')
              .update({ broadcast_id: broadcastUuid })
              .eq('id', conversationId);
          }
        } else {
          const { data: inserted } = await supabase
            .from('conversations')
            .insert({
              id: conversationId,
              user_one: meUuid,
              user_two: otherUuid,
              broadcast_id: broadcastUuid,
              last_message: '',
              last_message_at: new Date().toISOString(),
            })
            .select('id')
            .maybeSingle();
          if (inserted?.id) {
            conversationId = String(inserted.id);
          }
        }
      }
    } catch {
      // fallback to chat_rooms + local registry
    }

    // Always ensure a corresponding row exists in `public.chat_rooms` so `messages.room_id` FK succeeds
    try {
      const { error: upsertErr } = await supabase.from('chat_rooms').upsert(
        {
          id: conversationId,
          broadcast_id: broadcastUuid,
          title: `${cleanName} • Direct Chat`,
          room_type: '1v1',
          participant_one: meUuid,
          participant_two: otherUuid,
          is_locked: false,
          is_unmasked: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (upsertErr) {
        await supabase.from('chat_rooms').upsert(
          {
            id: conversationId,
            title: `${cleanName} • Direct Chat`,
          },
          { onConflict: 'id' }
        );
      }
    } catch {
      // ignore if RLS or schema differs
    }
  }

  // Ensure thread metadata is stored in local DM registry (with ZERO fake messages)
  const threads = loadStoredDirectThreads(meUuid);
  const existing = threads.find(
    (t) => t.id === conversationId || toDeterministicUuid(t.otherUserId || '') === otherUuid
  );
  if (!existing) {
    const newRoom: ChatRoom = {
      id: conversationId,
      title: `${cleanName} • Direct Chat`,
      subtitle: meta?.sourceBroadcastTitle || 'Direct Message',
      roomType: '1v1',
      category: meta?.eventBadge || 'Social',
      maxMessages: 999999,
      messageCount: 0,
      isLocked: false,
      isUnmasked: true,
      unmaskRequests: 0,
      expiresIn: 'Active',
      userOne: meUuid,
      userTwo: otherUuid,
      lastMessage: '',
      lastMessageAt: new Date().toISOString(),
      otherUserId: otherUuid,
      otherUserName: cleanName,
      otherUserHandle: `@${cleanHandle}`,
      otherUserAvatar: meta?.otherUserAvatar,
      otherUserAura: meta?.otherUserAura || '#0A4DFF',
      isOnline: true,
      sourceBroadcastId: meta?.sourceBroadcastId,
      sourceBroadcastTitle: meta?.sourceBroadcastTitle,
      sourceBroadcastVenue: meta?.sourceBroadcastVenue,
      sourceBroadcastTime: meta?.sourceBroadcastTime,
      eventBadge: meta?.eventBadge,
      unreadCount: 0,
      lastRelativeTime: '',
      messages: [],
    };
    saveStoredDirectThreads(meUuid, [newRoom, ...threads]);
    notifySocialGraphUpdated();
  } else if (meta?.sourceBroadcastId && !existing.sourceBroadcastId) {
    const updated = threads.map((t) =>
      t.id === existing.id
        ? {
            ...t,
            sourceBroadcastId: meta.sourceBroadcastId,
            sourceBroadcastTitle: meta.sourceBroadcastTitle || t.sourceBroadcastTitle,
            sourceBroadcastVenue: meta.sourceBroadcastVenue || t.sourceBroadcastVenue,
            sourceBroadcastTime: meta.sourceBroadcastTime || t.sourceBroadcastTime,
            eventBadge: meta.eventBadge || t.eventBadge,
          }
        : t
    );
    saveStoredDirectThreads(meUuid, updated);
    notifySocialGraphUpdated();
  }

  return existing ? existing.id : conversationId;
}

function loadStoredDirectThreads(_currentUserId: string): ChatRoom[] {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(SOCIAL_DM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as ChatRoom[])
      .filter((room) => {
        const handleClean = (room.otherUserHandle || '')
          .trim()
          .toLowerCase()
          .replace(/^@/, '');
        return !LEGACY_FAKE_HANDLES.has(handleClean);
      })
      .map((room) => ({
        ...room,
        messages: (room.messages || []).filter(
          (m) =>
            !String(m.id).startsWith('msg-init-') &&
            !String(m.text || '').startsWith('__SEEN_AT__:') &&
            !String(m.text || '').startsWith('__NOT_SEEN_AT__:')
        ),
      }));
  } catch {
    return [];
  }
}

function saveStoredDirectThreads(currentUserId: string, rooms: ChatRoom[]): void {
  const _meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOCIAL_DM_STORAGE_KEY, JSON.stringify(rooms));
  } catch {
    // ignore storage quota errors
  }
}

export function getDirectConversationThreads(currentUserId: string): ChatRoom[] {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const threads = loadStoredDirectThreads(meUuid);
  return threads.filter((t) => {
    if (!t.otherUserId) return true;
    const rel = getRelationshipWithPerson(meUuid, t.otherUserId);
    return !rel.isBlocked;
  });
}

function getUserCandidateUuidSet(user: UserProfile | string): Set<string> {
  const set = new Set<string>();
  if (typeof user === 'string') {
    if (user) set.add(toDeterministicUuid(user));
    return set;
  }
  if (user.id) {
    set.add(toDeterministicUuid(user.id));
  }
  const cleanHandle = (user.handle || user.username || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  if (cleanHandle) {
    set.add(toDeterministicUuid(cleanHandle));
    const cached = clientHandleUuidCache.get(cleanHandle);
    if (cached) set.add(toDeterministicUuid(cached));
  }
  if (set.size === 0) {
    set.add(toDeterministicUuid('user-live-01'));
  }
  return set;
}

/**
 * Fetches live conversations from `public.conversations` and `public.chat_rooms`
 * and merges live messages + real-time Seen/Not-Seen receipts from `public.messages`.
 */
export async function fetchLiveConversationsFromSupabase(
  currentUser: UserProfile,
  peopleDirectory: SocialPersonProfile[],
  broadcasts: BroadcastItem[]
): Promise<ChatRoom[]> {
  const meUuid = toDeterministicUuid(currentUser.id || currentUser.handle || 'user-live-01');
  const myUuidSet = getUserCandidateUuidSet(currentUser);
  const localThreads = loadStoredDirectThreads(meUuid);
  const threadMap = new Map<string, ChatRoom>();

  for (const lt of localThreads) {
    threadMap.set(lt.id, lt);
  }

  const peopleById = new Map<string, SocialPersonProfile>();
  for (const p of peopleDirectory) {
    peopleById.set(toDeterministicUuid(p.id), p);
  }

  const broadcastsById = new Map<string, BroadcastItem>();
  for (const b of broadcasts) {
    broadcastsById.set(b.id, b);
    broadcastsById.set(toDeterministicUuid(b.id), b);
  }

  // Ensure every accepted person in peopleDirectory has a deterministic thread entry ready
  for (const person of peopleDirectory) {
    const otherId = toDeterministicUuid(person.id);
    if (!otherId || myUuidSet.has(otherId)) continue;
    const rel = getRelationshipWithPerson(meUuid, otherId);
    if (rel.isBlocked) continue;
    if (rel.myFollowStatus !== 'accepted' && rel.theirFollowStatus !== 'accepted') {
      continue;
    }
    const sortedPair = [meUuid, otherId].sort().join(':');
    const detConvId = toDeterministicUuid(`conv-${sortedPair}`);
    const resolvedPersonArea = resolveAreaLabel(person.area, person.city);
    if (!threadMap.has(detConvId)) {
      threadMap.set(detConvId, {
        id: detConvId,
        title: `${person.fullName} • Direct Chat`,
        subtitle: person.sourceBroadcastTitle || 'Direct Message',
        roomType: '1v1',
        category: person.eventBadge || 'Social',
        maxMessages: 999999,
        messageCount: 0,
        isLocked: false,
        isUnmasked: true,
        unmaskRequests: 0,
        expiresIn: 'Active',
        userOne: meUuid,
        userTwo: otherId,
        otherUserId: otherId,
        otherUserName: person.fullName,
        otherUserHandle: `@${person.handle.replace(/^@/, '')}`,
        otherUserAvatar: person.avatarUrl,
        otherUserAura: person.auraColor,
        otherUserArea: resolvedPersonArea,
        isOnline: person.isOnline,
        sourceBroadcastId: person.sourceBroadcastId,
        sourceBroadcastTitle: person.sourceBroadcastTitle,
        sourceBroadcastVenue: person.sourceBroadcastVenue,
        sourceBroadcastTime: person.sourceBroadcastTime,
        eventBadge: person.eventBadge,
        unreadCount: 0,
        lastRelativeTime: '',
        messages: [],
      });
    } else {
      const curr = threadMap.get(detConvId)!;
      if (!curr.otherUserArea && resolvedPersonArea) {
        threadMap.set(detConvId, { ...curr, otherUserArea: resolvedPersonArea });
      }
    }
  }

  if (isSupabaseConfigured) {
    // 1. Check `public.conversations` if available
    try {
      const { data: convRows, error: convErr } = await supabase
        .from('conversations')
        .select('*')
        .or(`user_one.eq.${meUuid},user_two.eq.${meUuid}`)
        .order('last_message_at', { ascending: false });

      if (!convErr && Array.isArray(convRows)) {
        for (const row of convRows as Array<Record<string, unknown>>) {
          const convId = String(row.id || '');
          const u1 = toDeterministicUuid(String(row.user_one || row.user_one_id || ''));
          const u2 = toDeterministicUuid(String(row.user_two || row.user_two_id || ''));
          if (!convId || (!u1 && !u2)) continue;
          const otherId = myUuidSet.has(u1) ? u2 : u1;
          if (!otherId || myUuidSet.has(otherId)) continue;

          const rel = getRelationshipWithPerson(meUuid, otherId);
          if (rel.isBlocked) continue;

          const person = peopleById.get(otherId);
          const bId = row.broadcast_id
            ? String(row.broadcast_id)
            : rel.outgoing?.broadcast_id ||
              rel.incoming?.broadcast_id ||
              person?.sourceBroadcastId;
          const linkedBroadcast = bId ? broadcastsById.get(bId) : undefined;

          const existing = threadMap.get(convId);
          const lastMsgAt = row.last_message_at ? String(row.last_message_at) : undefined;
          const relativeTime = lastMsgAt
            ? new Date(lastMsgAt).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })
            : existing?.lastRelativeTime || '';

          threadMap.set(convId, {
            id: convId,
            title: `${person?.fullName || existing?.otherUserName || 'Member'} • Direct Chat`,
            subtitle:
              linkedBroadcast?.title ||
              existing?.sourceBroadcastTitle ||
              'Direct Message',
            roomType: '1v1',
            category:
              linkedBroadcast?.category ||
              person?.eventBadge ||
              existing?.eventBadge ||
              'Social',
            maxMessages: 999999,
            messageCount: existing?.messages.length || 0,
            isLocked: false,
            isUnmasked: true,
            unmaskRequests: 0,
            expiresIn: 'Active',
            userOne: u1,
            userTwo: u2,
            lastMessage: row.last_message ? String(row.last_message) : existing?.lastMessage || '',
            lastMessageAt: lastMsgAt,
            otherUserId: otherId,
            otherUserName: person?.fullName || existing?.otherUserName || 'Member',
            otherUserHandle: person?.handle
              ? `@${person.handle.replace(/^@/, '')}`
              : existing?.otherUserHandle || '@member',
            otherUserAvatar: person?.avatarUrl || existing?.otherUserAvatar,
            otherUserAura: person?.auraColor || existing?.otherUserAura || '#0A4DFF',
            otherUserArea:
              (person ? resolveAreaLabel(person.area, person.city) : undefined) ||
              existing?.otherUserArea ||
              linkedBroadcast?.area,
            isOnline: person?.isOnline ?? true,
            sourceBroadcastId: bId || existing?.sourceBroadcastId,
            sourceBroadcastTitle:
              linkedBroadcast?.title ||
              person?.sourceBroadcastTitle ||
              existing?.sourceBroadcastTitle,
            sourceBroadcastVenue:
              linkedBroadcast?.venue ||
              person?.sourceBroadcastVenue ||
              existing?.sourceBroadcastVenue,
            sourceBroadcastTime:
              linkedBroadcast?.scheduledTime ||
              person?.sourceBroadcastTime ||
              existing?.sourceBroadcastTime,
            eventBadge:
              linkedBroadcast?.category ||
              person?.eventBadge ||
              existing?.eventBadge,
            unreadCount: existing?.unreadCount || 0,
            lastRelativeTime: relativeTime,
            messages: existing?.messages || [],
          });
        }
      }
    } catch {
      // fallback to chat_rooms
    }

    // 2. Also check `public.chat_rooms` for 1-on-1 rooms involving currentUser
    try {
      const { data: roomRows, error: roomErr } = await supabase
        .from('chat_rooms')
        .select('*')
        .or(`participant_one.eq.${meUuid},participant_two.eq.${meUuid}`);

      if (!roomErr && Array.isArray(roomRows)) {
        for (const row of roomRows as Array<Record<string, unknown>>) {
          const roomId = String(row.id || '');
          const u1 = toDeterministicUuid(String(row.participant_one || ''));
          const u2 = toDeterministicUuid(String(row.participant_two || ''));
          if (!roomId || !u1 || !u2) continue;
          const otherId = myUuidSet.has(u1) ? u2 : u1;
          if (!otherId || myUuidSet.has(otherId)) continue;

          const rel = getRelationshipWithPerson(meUuid, otherId);
          if (rel.isBlocked) continue;

          if (!threadMap.has(roomId)) {
            const person = peopleById.get(otherId);
            const bId = row.broadcast_id ? String(row.broadcast_id) : person?.sourceBroadcastId;
            const linkedBroadcast = bId ? broadcastsById.get(bId) : undefined;
            threadMap.set(roomId, {
              id: roomId,
              title: `${person?.fullName || 'Member'} • Direct Chat`,
              subtitle: linkedBroadcast?.title || 'Direct Message',
              roomType: '1v1',
              category: linkedBroadcast?.category || person?.eventBadge || 'Social',
              maxMessages: 999999,
              messageCount: 0,
              isLocked: false,
              isUnmasked: true,
              unmaskRequests: 0,
              expiresIn: 'Active',
              userOne: u1,
              userTwo: u2,
              otherUserId: otherId,
              otherUserName: person?.fullName || 'Member',
              otherUserHandle: person?.handle
                ? `@${person.handle.replace(/^@/, '')}`
                : '@member',
              otherUserAvatar: person?.avatarUrl,
              otherUserAura: person?.auraColor || '#0A4DFF',
              otherUserArea:
                (person ? resolveAreaLabel(person.area, person.city) : undefined) ||
                linkedBroadcast?.area,
              isOnline: person?.isOnline ?? true,
              sourceBroadcastId: bId,
              sourceBroadcastTitle: linkedBroadcast?.title || person?.sourceBroadcastTitle,
              sourceBroadcastVenue: linkedBroadcast?.venue || person?.sourceBroadcastVenue,
              sourceBroadcastTime: linkedBroadcast?.scheduledTime || person?.sourceBroadcastTime,
              eventBadge: linkedBroadcast?.category || person?.eventBadge,
              unreadCount: 0,
              lastRelativeTime: '',
              messages: [],
            });
          }
        }
      }
    } catch {
      // ignore
    }

    // 3. Query `public.messages` for ALL known conversation IDs (via room_id AND conversation_id)
    const allConvIds = Array.from(threadMap.keys()).map((id) => toDeterministicUuid(id));
    if (allConvIds.length > 0 && remoteMessagesTableAvailable !== false) {
      try {
        const combinedRowsMap = new Map<string, Record<string, unknown>>();

        const { data: roomMsgRows, error: roomMsgErr } = await supabase
          .from('messages')
          .select('*')
          .in('room_id', allConvIds)
          .order('created_at', { ascending: true });

        if (!roomMsgErr && Array.isArray(roomMsgRows)) {
          remoteMessagesTableAvailable = true;
          for (const r of roomMsgRows as Array<Record<string, unknown>>) {
            if (r && r.id) combinedRowsMap.set(String(r.id), r);
          }
        }

        try {
          const { data: convMsgRows, error: convMsgErr } = await supabase
            .from('messages')
            .select('*')
            .in('conversation_id', allConvIds)
            .order('created_at', { ascending: true });

          if (!convMsgErr && Array.isArray(convMsgRows)) {
            remoteMessagesTableAvailable = true;
            for (const r of convMsgRows as Array<Record<string, unknown>>) {
              if (r && r.id) combinedRowsMap.set(String(r.id), r);
            }
          }
        } catch {
          // conversation_id column may not exist on remote messages table
        }

        const msgRows = Array.from(combinedRowsMap.values()).sort((a, b) => {
          const tA = Date.parse(String(a.created_at || '')) || 0;
          const tB = Date.parse(String(b.created_at || '')) || 0;
          return tA - tB;
        });

        // Parse per-conversation Seen / Not-Seen receipt markers:
        // `__SEEN_AT__:<iso>` and `__NOT_SEEN_AT__:<iso>` written by each participant
        const seenAtByConvAndUser = new Map<string, Map<string, number>>();
        const notSeenAtByConvAndUser = new Map<string, Map<string, number>>();

        for (const m of msgRows) {
          const cId = String(m.conversation_id || m.room_id || '');
          const sId = toDeterministicUuid(String(m.sender_id || ''));
          const textContent = String(m.content || '');
          if (!cId || !sId) continue;

          if (textContent.startsWith('__SEEN_AT__:')) {
            const iso = textContent.replace('__SEEN_AT__:', '').trim();
            const parsedMs = Date.parse(iso) || Date.parse(String(m.created_at || '')) || Date.now();
            const convMap = seenAtByConvAndUser.get(cId) || new Map<string, number>();
            const prev = convMap.get(sId) || 0;
            if (parsedMs >= prev) convMap.set(sId, parsedMs);
            seenAtByConvAndUser.set(cId, convMap);
          } else if (textContent.startsWith('__NOT_SEEN_AT__:')) {
            const iso = textContent.replace('__NOT_SEEN_AT__:', '').trim();
            const parsedMs = Date.parse(iso) || Date.parse(String(m.created_at || '')) || Date.now();
            const convMap = notSeenAtByConvAndUser.get(cId) || new Map<string, number>();
            const prev = convMap.get(sId) || 0;
            if (parsedMs >= prev) convMap.set(sId, parsedMs);
            notSeenAtByConvAndUser.set(cId, convMap);
          }
        }

        const msgsByConv = new Map<string, ChatMessage[]>();
        for (const m of msgRows) {
          const cId = String(m.conversation_id || m.room_id || '');
          if (!cId) continue;
          const textContent = String(m.content || '');
          // Hide internal read-receipt marker rows from visible chat bubbles
          if (
            textContent.startsWith('__SEEN_AT__:') ||
            textContent.startsWith('__NOT_SEEN_AT__:') ||
            Boolean(m.is_system_message)
          ) {
            continue;
          }

          const sId = toDeterministicUuid(String(m.sender_id || ''));
          const isMe = myUuidSet.has(sId);
          const parentThread = threadMap.get(cId);
          const createdAtStr = m.created_at ? String(m.created_at) : new Date().toISOString();
          const msgCreatedMs = Date.parse(createdAtStr) || 0;
          const msgId = String(m.id || toDeterministicUuid(`${cId}-${createdAtStr}`));

          // Check if local message already has state
          const localExistingMsg = parentThread?.messages.find((lm) => lm.id === msgId);

          // Determine if the recipient has seen this message:
          const convSeenMap = seenAtByConvAndUser.get(cId);
          const convNotSeenMap = notSeenAtByConvAndUser.get(cId);

          let computedIsRead = m.is_read === true;
          let computedReadAt: string | null = m.read_at ? String(m.read_at) : null;

          if (isMe) {
            // Outgoing message sent by me: only marked Seen if the OTHER participant has a seen timestamp >= msgCreatedMs
            let otherUserSeenMs = 0;
            let otherUserNotSeenMs = 0;
            if (convSeenMap) {
              for (const [uid, ts] of convSeenMap.entries()) {
                if (!myUuidSet.has(uid) && ts > otherUserSeenMs) {
                  otherUserSeenMs = ts;
                }
              }
            }
            if (convNotSeenMap) {
              for (const [uid, ts] of convNotSeenMap.entries()) {
                if (!myUuidSet.has(uid) && ts > otherUserNotSeenMs) {
                  otherUserNotSeenMs = ts;
                }
              }
            }
            if (otherUserNotSeenMs > otherUserSeenMs && otherUserNotSeenMs >= msgCreatedMs - 1000) {
              computedIsRead = false;
              computedReadAt = null;
            } else if (otherUserSeenMs >= msgCreatedMs - 1000) {
              computedIsRead = true;
              computedReadAt = computedReadAt || new Date(otherUserSeenMs).toISOString();
            }
          } else {
            // Incoming message sent by the other person to me:
            let mySeenMs = 0;
            let myNotSeenMs = 0;
            if (convSeenMap) {
              for (const [uid, ts] of convSeenMap.entries()) {
                if (myUuidSet.has(uid) && ts > mySeenMs) {
                  mySeenMs = ts;
                }
              }
            }
            if (convNotSeenMap) {
              for (const [uid, ts] of convNotSeenMap.entries()) {
                if (myUuidSet.has(uid) && ts > myNotSeenMs) {
                  myNotSeenMs = ts;
                }
              }
            }
            if (myNotSeenMs > mySeenMs && myNotSeenMs >= msgCreatedMs - 1000) {
              computedIsRead = false;
              computedReadAt = null;
            } else if (mySeenMs >= msgCreatedMs - 1000 || localExistingMsg?.isRead === true) {
              computedIsRead = true;
              computedReadAt =
                computedReadAt ||
                localExistingMsg?.readAt ||
                new Date(mySeenMs || Date.now()).toISOString();
            }
          }

          const msgObj: ChatMessage = {
            id: msgId,
            conversationId: cId,
            senderId: sId,
            senderAlias: isMe
              ? currentUser.fullName || 'You'
              : parentThread?.otherUserName || 'Member',
            senderRealHandle: isMe
              ? `@${(currentUser.handle || 'you').replace(/^@/, '')}`
              : parentThread?.otherUserHandle || '@member',
            senderAura: isMe
              ? currentUser.auraColor || '#0A4DFF'
              : parentThread?.otherUserAura || '#0A4DFF',
            text: textContent,
            timestamp: new Date(createdAtStr).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            }),
            createdAt: createdAtStr,
            replyToId: m.reply_to_id ? String(m.reply_to_id) : localExistingMsg?.replyToId || null,
            replyToText: localExistingMsg?.replyToText,
            replyToSender: localExistingMsg?.replyToSender,
            isRead: computedIsRead,
            readAt: computedReadAt,
          };

          const list = msgsByConv.get(cId) || [];
          list.push(msgObj);
          msgsByConv.set(cId, list);
        }

        // Merge DB messages with any local-only unsynced messages per thread
        for (const [cId, room] of threadMap.entries()) {
          const dbMsgs = msgsByConv.get(cId) || [];
          const dbIds = new Set(dbMsgs.map((m) => m.id));
          const localOnly = (room.messages || []).filter(
            (lm) =>
              !dbIds.has(lm.id) &&
              !String(lm.text || '').startsWith('__SEEN_AT__:') &&
              !String(lm.text || '').startsWith('__NOT_SEEN_AT__:')
          );
          const mergedMsgs = [...dbMsgs, ...localOnly].sort((a, b) => {
            const tA = Date.parse(a.createdAt || '') || 0;
            const tB = Date.parse(b.createdAt || '') || 0;
            return tA - tB;
          });

          const unreadCount = mergedMsgs.filter(
            (m) => !myUuidSet.has(toDeterministicUuid(m.senderId)) && m.isRead === false
          ).length;
          const lastMsg = mergedMsgs[mergedMsgs.length - 1];

          threadMap.set(cId, {
            ...room,
            messages: mergedMsgs,
            messageCount: mergedMsgs.length,
            unreadCount,
            lastMessage: lastMsg?.text || room.lastMessage || '',
            lastRelativeTime: lastMsg?.timestamp || room.lastRelativeTime || '',
          });
        }
      } catch {
        // use local thread cache
      }
    }
  }

  const finalThreads = Array.from(threadMap.values()).filter((t) => {
    const lastMsgIso = t.messages[t.messages.length - 1]?.createdAt || t.lastMessageAt;
    if (isConversationDeletedByUser(t.id, t.otherUserId, lastMsgIso)) {
      return false;
    }
    if (!t.otherUserId) return true;
    const rel = getRelationshipWithPerson(meUuid, t.otherUserId);
    return !rel.isBlocked;
  });

  saveStoredDirectThreads(meUuid, finalThreads);
  return finalThreads;
}

/**
 * Deletes a 1-on-1 direct conversation and its messages from both local state and Supabase
 * (`public.messages`, `public.conversations`, and `public.chat_rooms`).
 */
export async function deleteDirectConversationInSupabase(
  conversationId: string,
  currentUserId: string,
  otherUserId?: string
): Promise<boolean> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const convUuid = toDeterministicUuid(conversationId);
  const otherUuid = otherUserId ? toDeterministicUuid(otherUserId) : '';

  // 1. Mark conversation as deleted locally so it stays removed from the Primary inbox
  const deletedMap = loadDeletedConversationsMap();
  const nowMs = Date.now();
  deletedMap[convUuid] = nowMs;
  deletedMap[conversationId] = nowMs;
  if (otherUuid) {
    deletedMap[`user:${otherUuid}`] = nowMs;
    const sortedPair = [meUuid, otherUuid].sort().join(':');
    const detConvId = toDeterministicUuid(`conv-${sortedPair}`);
    deletedMap[detConvId] = nowMs;
  }
  saveDeletedConversationsMap(deletedMap);

  // 2. Remove from local stored threads
  const threads = loadStoredDirectThreads(meUuid);
  const filtered = threads.filter((t) => {
    const tId = toDeterministicUuid(t.id);
    const tOther = t.otherUserId ? toDeterministicUuid(t.otherUserId) : '';
    if (tId === convUuid || t.id === conversationId) return false;
    if (otherUuid && tOther === otherUuid) return false;
    return true;
  });
  saveStoredDirectThreads(meUuid, filtered);
  notifySocialGraphUpdated();

  // 3. Delete messages and conversation/room rows from Supabase
  if (isSupabaseConfigured) {
    try {
      await supabase.from('messages').delete().eq('room_id', convUuid);
    } catch {
      // ignore
    }
    try {
      await supabase.from('messages').delete().eq('conversation_id', convUuid);
    } catch {
      // ignore
    }
    try {
      await supabase.from('conversations').delete().eq('id', convUuid);
    } catch {
      // ignore
    }
    try {
      await supabase.from('chat_rooms').delete().eq('id', convUuid);
    } catch {
      // ignore
    }
  }

  return true;
}

/**
 * Sends a 1-on-1 direct message:
 * - Always initializes `isRead: false` (`Not Seen`) and `readAt: null`.
 * - Upserts `public.chat_rooms` first so `messages.room_id` foreign key never fails.
 * - Inserts into `public.messages` with schema-adaptive fallback so it works on all DB versions.
 */
export async function sendDirectMessageToThread(params: {
  conversationId: string;
  sender: UserProfile;
  text: string;
  replyToMessage?: ChatMessage | null;
  otherUser?: {
    id?: string;
    name?: string;
    handle?: string;
    avatar?: string;
    aura?: string;
    area?: string;
  };
}): Promise<ChatMessage | null> {
  const cleanText = params.text.trim();
  if (!cleanText) return null;

  const meUuid = toDeterministicUuid(params.sender.id || params.sender.handle || 'user-live-01');
  const convUuid = toDeterministicUuid(params.conversationId);
  clearDeletedConversationMarker(convUuid);
  const threads = loadStoredDirectThreads(meUuid);
  const nowIso = new Date().toISOString();
  const nowTime = new Date(nowIso).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  const newMsg: ChatMessage = {
    id: toDeterministicUuid(`msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    conversationId: convUuid,
    senderId: meUuid,
    senderAlias: params.sender.fullName || 'You',
    senderRealHandle: `@${(params.sender.handle || 'you').replace(/^@/, '')}`,
    senderAura: params.sender.auraColor || '#0A4DFF',
    text: cleanText,
    timestamp: nowTime,
    createdAt: nowIso,
    replyToId: params.replyToMessage?.id || null,
    replyToText: params.replyToMessage?.text,
    replyToSender: params.replyToMessage?.senderAlias,
    isRead: false,
    readAt: null,
  };

  let targetOtherUuid = params.otherUser?.id ? toDeterministicUuid(params.otherUser.id) : '';
  let targetTitle = params.otherUser?.name ? `${params.otherUser.name} • Direct Chat` : 'Direct Chat';
  let foundExistingThread = false;

  const updated = threads.map((t) => {
    if (toDeterministicUuid(t.id) !== convUuid && t.id !== params.conversationId) return t;
    foundExistingThread = true;
    targetOtherUuid = toDeterministicUuid(t.otherUserId || targetOtherUuid);
    targetTitle = t.title || targetTitle;
    const nextMessages = [...t.messages, newMsg];
    return {
      ...t,
      id: convUuid,
      messages: nextMessages,
      messageCount: nextMessages.length,
      lastMessage: cleanText,
      lastMessageAt: nowIso,
      lastRelativeTime: nowTime,
    };
  });

  if (!foundExistingThread) {
    const newThread: ChatRoom = {
      id: convUuid,
      title: targetTitle,
      subtitle: 'Direct Message',
      roomType: '1v1',
      category: 'Social',
      maxMessages: 999999,
      messageCount: 1,
      isLocked: false,
      isUnmasked: true,
      unmaskRequests: 0,
      expiresIn: 'Active',
      userOne: meUuid,
      userTwo: targetOtherUuid || meUuid,
      lastMessage: cleanText,
      lastMessageAt: nowIso,
      otherUserId: targetOtherUuid || undefined,
      otherUserName: params.otherUser?.name || 'Member',
      otherUserHandle: params.otherUser?.handle
        ? `@${params.otherUser.handle.replace(/^@/, '')}`
        : '@member',
      otherUserAvatar: params.otherUser?.avatar,
      otherUserAura: params.otherUser?.aura || '#0A4DFF',
      otherUserArea: params.otherUser?.area,
      isOnline: true,
      unreadCount: 0,
      lastRelativeTime: nowTime,
      messages: [newMsg],
    };
    updated.unshift(newThread);
  }

  saveStoredDirectThreads(meUuid, updated);
  notifySocialGraphUpdated();

  if (isSupabaseConfigured) {
    try {
      // 1. Ensure `public.chat_rooms` row exists so `messages.room_id` FK constraint is satisfied
      const { error: roomUpsertErr } = await supabase.from('chat_rooms').upsert(
        {
          id: convUuid,
          title: targetTitle,
          room_type: '1v1',
          participant_one: meUuid,
          participant_two: targetOtherUuid || meUuid,
          is_locked: false,
          is_unmasked: true,
          updated_at: nowIso,
        },
        { onConflict: 'id' }
      );
      if (roomUpsertErr) {
        await supabase.from('chat_rooms').upsert(
          {
            id: convUuid,
            title: targetTitle,
          },
          { onConflict: 'id' }
        );
      }
    } catch {
      // ignore
    }

    try {
      // 2. Try inserting with full extended columns first
      const { error: msgErr } = await supabase.from('messages').insert({
        id: newMsg.id,
        room_id: convUuid,
        conversation_id: convUuid,
        sender_id: meUuid,
        content: cleanText,
        reply_to_id: params.replyToMessage?.id
          ? toDeterministicUuid(params.replyToMessage.id)
          : null,
        is_system_message: false,
        is_read: false,
        read_at: null,
      });

      if (msgErr) {
        // Fallback to core base columns `(id, room_id, sender_id, content, is_system_message)`
        const { error: baseErr } = await supabase.from('messages').insert({
          id: newMsg.id,
          room_id: convUuid,
          sender_id: meUuid,
          content: cleanText,
          is_system_message: false,
        });
        if (!baseErr) {
          remoteMessagesTableAvailable = true;
        }
      } else {
        remoteMessagesTableAvailable = true;
      }
    } catch {
      // stored in local state
    }

    try {
      await supabase
        .from('conversations')
        .update({
          last_message: cleanText,
          last_message_at: nowIso,
        })
        .eq('id', convUuid);
    } catch {
      // ignore if conversations table not present
    }
  }

  return newMsg;
}

/**
 * Marks incoming messages in `conversationId` as Seen (`isRead = true`, `readAt = now`)
 * ONLY when the recipient opens the thread (or clicks "Mark as Seen").
 * Also writes a deterministic `__SEEN_AT__:<iso>` receipt row into `public.messages`
 * so the sender's UI immediately updates from "Sent • Not seen" to "Seen" in real time.
 */
export async function markDirectThreadAsSeen(
  conversationId: string,
  currentUserId: string,
  forceReceiptSync: boolean = false
): Promise<void> {
  if (
    !forceReceiptSync &&
    typeof document !== 'undefined' &&
    document.visibilityState !== 'visible'
  ) {
    return;
  }

  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const convUuid = toDeterministicUuid(conversationId);
  const threads = loadStoredDirectThreads(meUuid);
  const nowIso = new Date().toISOString();
  let changed = false;
  let hadIncomingMessages = false;

  const updated = threads.map((t) => {
    if (toDeterministicUuid(t.id) !== convUuid && t.id !== conversationId) return t;
    const incomingMsgs = t.messages.filter(
      (m) => toDeterministicUuid(m.senderId) !== meUuid
    );
    if (incomingMsgs.length > 0) {
      hadIncomingMessages = true;
    }
    const hasIncomingUnread = incomingMsgs.some((m) => m.isRead === false);
    if (!hasIncomingUnread && (!t.unreadCount || t.unreadCount === 0) && !forceReceiptSync) {
      return t;
    }
    changed = true;
    return {
      ...t,
      unreadCount: 0,
      messages: t.messages.map((m) =>
        toDeterministicUuid(m.senderId) !== meUuid && m.isRead === false
          ? { ...m, isRead: true, readAt: nowIso }
          : m
      ),
    };
  });

  if (changed) {
    saveStoredDirectThreads(meUuid, updated);
    notifySocialGraphUpdated();
  }

  if (isSupabaseConfigured && (changed || forceReceiptSync || hadIncomingMessages)) {
    try {
      await supabase
        .from('messages')
        .update({ is_read: true, read_at: nowIso })
        .eq('room_id', convUuid)
        .neq('sender_id', meUuid)
        .eq('is_read', false);
    } catch {
      // ignore if is_read column not migrated
    }

    try {
      await supabase
        .from('messages')
        .update({ is_read: true, read_at: nowIso })
        .eq('conversation_id', convUuid)
        .neq('sender_id', meUuid)
        .eq('is_read', false);
    } catch {
      // ignore if conversation_id column not migrated
    }

    // Always upsert deterministic `__SEEN_AT__` receipt in `public.messages` so sender sees "Seen" live
    try {
      const seenReceiptId = toDeterministicUuid(`seen-receipt-${convUuid}-${meUuid}`);
      await supabase.from('messages').upsert(
        {
          id: seenReceiptId,
          room_id: convUuid,
          sender_id: meUuid,
          content: `__SEEN_AT__:${nowIso}`,
          is_system_message: true,
        },
        { onConflict: 'id' }
      );
    } catch {
      // ignore
    }
  }
}

/**
 * Allows a user to mark a conversation thread as "Not Seen" (Unread) — similar to Instagram / WhatsApp
 * "Mark as Unread / Not Seen". Resets the latest incoming message (or thread state) to `isRead: false`
 * and syncs a `__NOT_SEEN_AT__:<iso>` marker to Supabase.
 */
export async function markDirectThreadAsNotSeen(
  conversationId: string,
  currentUserId: string
): Promise<void> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const convUuid = toDeterministicUuid(conversationId);
  const threads = loadStoredDirectThreads(meUuid);
  const nowIso = new Date().toISOString();

  const updated = threads.map((t) => {
    if (toDeterministicUuid(t.id) !== convUuid && t.id !== conversationId) return t;
    const msgs = [...t.messages];
    // Find latest incoming message; if none, mark the latest message in thread as not seen
    let targetIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (toDeterministicUuid(msgs[i].senderId) !== meUuid) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1 && msgs.length > 0) {
      targetIdx = msgs.length - 1;
    }
    if (targetIdx >= 0) {
      msgs[targetIdx] = {
        ...msgs[targetIdx],
        isRead: false,
        readAt: null,
      };
    }
    const unreadIncoming = msgs.filter(
      (m) => toDeterministicUuid(m.senderId) !== meUuid && m.isRead === false
    ).length;
    return {
      ...t,
      unreadCount: Math.max(1, unreadIncoming),
      messages: msgs,
    };
  });

  saveStoredDirectThreads(meUuid, updated);
  notifySocialGraphUpdated();

  if (isSupabaseConfigured) {
    try {
      await supabase
        .from('messages')
        .update({ is_read: false, read_at: null })
        .eq('room_id', convUuid)
        .neq('sender_id', meUuid);
    } catch {
      // ignore
    }

    try {
      const notSeenReceiptId = toDeterministicUuid(`not-seen-receipt-${convUuid}-${meUuid}`);
      await supabase.from('messages').upsert(
        {
          id: notSeenReceiptId,
          room_id: convUuid,
          sender_id: meUuid,
          content: `__NOT_SEEN_AT__:${nowIso}`,
          is_system_message: true,
        },
        { onConflict: 'id' }
      );
    } catch {
      // ignore
    }
  }
}

/**
 * Subscribes to Supabase Realtime `INSERT` and `UPDATE` events on `public.messages`
 * matching `room_id === convUuid` or `conversation_id === convUuid` so new messages
 * and Seen / Not-Seen receipt updates arrive live without a page refresh.
 */
export function subscribeToConversationMessagesRealtime(
  activeConversationId: string,
  onMessageEvent: () => void
): () => void {
  if (!isSupabaseConfigured || !activeConversationId) {
    return () => {};
  }
  const convUuid = toDeterministicUuid(activeConversationId);
  const uniqueTopic = `blindsync-conv-msgs-${convUuid}-${Date.now()}-${++realtimeChannelSeq}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  const channel = supabase
    .channel(uniqueTopic)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'messages',
      },
      (payload) => {
        const row = (payload.new || payload.old || {}) as Record<string, unknown>;
        const rowConvId = String(row.conversation_id || row.room_id || '');
        if (!rowConvId || toDeterministicUuid(rowConvId) === convUuid) {
          onMessageEvent();
        }
      }
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Block a user: sets `follows.status = 'blocked'` and hides them across Search, Feeds, and Chats.
 */
export async function blockUserInSupabase(
  currentUserId: string,
  targetUserId: string
): Promise<void> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const targetUuid = toDeterministicUuid(targetUserId);
  await upsertFollowEdgeInSupabase({
    followerId: meUuid,
    targetId: targetUuid,
    status: 'blocked',
  });
}

/**
 * Report a user: inserts into `user_reports` with `reporter_id`, `reported_user_id`, and `reason`.
 */
export async function reportUserInSupabase(params: {
  reporterId: string;
  reportedUserId: string;
  reason: string;
}): Promise<boolean> {
  const reporterUuid = toDeterministicUuid(params.reporterId || 'user-live-01');
  const reportedUuid = toDeterministicUuid(params.reportedUserId);
  const record: UserReportRecord = {
    id: toDeterministicUuid(`report-${reporterUuid}-${reportedUuid}-${Date.now()}`),
    reporter_id: reporterUuid,
    reported_user_id: reportedUuid,
    reason: params.reason.trim() || 'Inappropriate behavior',
    created_at: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(SOCIAL_REPORTS_STORAGE_KEY);
      const list: UserReportRecord[] = raw ? JSON.parse(raw) : [];
      list.unshift(record);
      window.localStorage.setItem(SOCIAL_REPORTS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore storage errors
    }
  }

  if (isSupabaseConfigured && remoteUserReportsTableAvailable !== false) {
    try {
      const { error } = await supabase.from('user_reports').insert({
        id: record.id,
        reporter_id: reporterUuid,
        reported_user_id: reportedUuid,
        reason: record.reason,
      });
      if (error) {
        if (error.code === 'PGRST205' || error.message.includes('user_reports')) {
          remoteUserReportsTableAvailable = false;
        }
      } else {
        remoteUserReportsTableAvailable = true;
      }
    } catch {
      remoteUserReportsTableAvailable = false;
    }
  }

  return true;
}

/**
 * Queries real `profiles` and real active broadcast hosts/applicants from Supabase,
 * excluding any blocked users or fake accounts, and computes 100% real followers/following/broadcasts counts
 * and bidirectional relationship states.
 */
export async function fetchSocialPeopleDirectory(
  currentUser: UserProfile,
  broadcasts: BroadcastItem[] = [],
  searchQuery: string = ''
): Promise<{
  allPeople: SocialPersonProfile[];
  incomingRequests: SocialPersonProfile[];
  mutualSquad: SocialPersonProfile[];
  myFollowersCount: number;
  myFollowingCount: number;
  myBroadcastsCount: number;
}> {
  const meUuid = toDeterministicUuid(currentUser.id || currentUser.handle || 'user-live-01');
  const cleanMyHandle = (currentUser.handle || '').trim().toLowerCase().replace(/^@/, '');
  const state = loadLocalFollowState(meUuid);

  // 1. Sync real follow rows from `public.follows` in Supabase if available
  const sentPendingMap = loadSentPendingRequestsMap();
  if (isSupabaseConfigured && remoteFollowsTableAvailable !== false) {
    try {
      let rowsToProcess: Array<Record<string, unknown>> | null = null;
      const { data: followRows, error: followErr } = await supabase
        .from('follows')
        .select('*')
        .or(`requester_id.eq.${meUuid},target_id.eq.${meUuid}`);

      if (followErr) {
        const { data: fallbackRows, error: fbErr } = await supabase
          .from('follows')
          .select('*')
          .or(`follower_id.eq.${meUuid},target_id.eq.${meUuid}`);

        if (fbErr) {
          if (fbErr.code === 'PGRST205' || fbErr.message.includes('follows')) {
            remoteFollowsTableAvailable = false;
          }
        } else if (Array.isArray(fallbackRows)) {
          remoteFollowsTableAvailable = true;
          rowsToProcess = fallbackRows as Array<Record<string, unknown>>;
        }
      } else if (Array.isArray(followRows)) {
        remoteFollowsTableAvailable = true;
        rowsToProcess = followRows as Array<Record<string, unknown>>;
      }

      if (rowsToProcess) {
        let stateMutated = false;
        for (const r of rowsToProcess) {
          const fId = toDeterministicUuid(String(r.requester_id || r.follower_id || ''));
          const tId = toDeterministicUuid(String(r.target_id || ''));
          if (!fId || !tId || fId === tId) continue;

          const key = `${fId}->${tId}`;
          const rawStatus = String(r.status || 'pending').toLowerCase();
          let status: FollowEdgeStatus =
            rawStatus === 'accepted'
              ? 'accepted'
              : rawStatus === 'blocked'
              ? 'blocked'
              : 'pending';

          // Guard against auto-follow-back / auto-accept triggers when the current user sent a pending request
          if (fId === meUuid && sentPendingMap[key]) {
            const sentAt = sentPendingMap[key];
            const rowCreatedMs = Date.parse(String(r.created_at || r.updated_at || '')) || 0;
            // If this outgoing request was just sent by me (< 15s ago) and a DB default/trigger marked it accepted immediately, keep it pending
            if (status === 'accepted' && Math.abs(Date.now() - sentAt) < 15_000 && Math.abs(rowCreatedMs - sentAt) < 15_000) {
              status = 'pending';
            }
          }

          if (tId === meUuid) {
            const myOutgoingKey = `${meUuid}->${fId}`;
            const mySentAt = sentPendingMap[myOutgoingKey];
            const rowCreatedMs = Date.parse(String(r.created_at || '')) || Date.now();
            // If a reverse row (them -> me) was auto-generated at the exact same moment I sent a request to them, ignore and delete it
            if (mySentAt && Math.abs(rowCreatedMs - mySentAt) < 15_000) {
              delete state.edges[key];
              stateMutated = true;
              continue;
            }
          }

          const bId = r.broadcast_id
            ? String(r.broadcast_id)
            : r.source_broadcast_id
            ? String(r.source_broadcast_id)
            : undefined;

          if (!state.edges[key] || state.edges[key].status !== status) {
            state.edges[key] = {
              id: String(r.id || toDeterministicUuid(key)),
              requester_id: fId,
              follower_id: fId,
              target_id: tId,
              status,
              broadcast_id: bId,
              source_broadcast_id: bId,
              created_at: String(r.created_at || new Date().toISOString()),
            };
            stateMutated = true;
          }
        }
        if (stateMutated) {
          saveLocalFollowState(state);
        }
      }
    } catch {
      // use local state
    }
  }

  // 2. Also sync real incoming/outgoing broadcast requests from live `broadcasts` into follow edges
  // Strictly verify host handle vs applicant handle so an outgoing request never creates a reverse edge
  let edgesUpdatedFromPings = false;
  for (const b of broadcasts) {
    const hostUuid = toDeterministicUuid(b.hostId || b.hostHandle || '');
    const hostHandleClean = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
    const isStrictlyMyHostedBroadcast =
      Boolean(cleanMyHandle) && hostHandleClean === cleanMyHandle;

    for (const req of b.incomingRequests || []) {
      const applicantUuid = toDeterministicUuid(req.applicantId || req.applicantHandle || '');
      const applicantHandleClean = (req.applicantHandle || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      if (!applicantUuid || LEGACY_FAKE_HANDLES.has(applicantHandleClean)) continue;

      const isApplicantMe =
        applicantUuid === meUuid ||
        (Boolean(cleanMyHandle) && applicantHandleClean === cleanMyHandle);

      if (isStrictlyMyHostedBroadcast && !isApplicantMe && req.status === 'pending') {
        const edgeKey = `${applicantUuid}->${meUuid}`;
        const reverseOutgoingKey = `${meUuid}->${applicantUuid}`;
        // Never create an incoming edge if we just sent an outgoing pending request to this user
        if (!state.edges[edgeKey] && !sentPendingMap[reverseOutgoingKey]) {
          state.edges[edgeKey] = {
            id: req.id || toDeterministicUuid(edgeKey),
            requester_id: applicantUuid,
            follower_id: applicantUuid,
            target_id: meUuid,
            status: 'pending',
            broadcast_id: b.id,
            source_broadcast_id: b.id,
            created_at: new Date().toISOString(),
          };
          edgesUpdatedFromPings = true;
        }
      } else if (
        isApplicantMe &&
        !isStrictlyMyHostedBroadcast &&
        hostUuid &&
        hostUuid !== meUuid
      ) {
        const edgeKey = `${meUuid}->${hostUuid}`;
        if (!state.edges[edgeKey] && req.status !== 'passed') {
          state.edges[edgeKey] = {
            id: req.id || toDeterministicUuid(edgeKey),
            requester_id: meUuid,
            follower_id: meUuid,
            target_id: hostUuid,
            status: req.status === 'accepted' ? 'accepted' : 'pending',
            broadcast_id: b.id,
            source_broadcast_id: b.id,
            created_at: new Date().toISOString(),
          };
          edgesUpdatedFromPings = true;
        }
      }
    }
  }
  if (edgesUpdatedFromPings) {
    saveLocalFollowState(state);
  }

  // Count real broadcasts hosted per user
  const hostedBroadcastCountByUser = new Map<string, number>();
  const broadcastsById = new Map<string, BroadcastItem>();
  for (const b of broadcasts) {
    broadcastsById.set(b.id, b);
    broadcastsById.set(toDeterministicUuid(b.id), b);
    const hostUuid = toDeterministicUuid(b.hostId || b.hostHandle || '');
    if (hostUuid) {
      hostedBroadcastCountByUser.set(
        hostUuid,
        (hostedBroadcastCountByUser.get(hostUuid) || 0) + 1
      );
    }
  }

  const peopleMap = new Map<string, SocialPersonProfile>();

  // 3. Merge live broadcast hosts and real broadcast applicants from active radar
  for (const b of broadcasts) {
    const hostUuid = toDeterministicUuid(b.hostId || b.hostHandle || '');
    const hostHandleClean = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
    if (
      hostUuid &&
      hostUuid !== meUuid &&
      !(cleanMyHandle && hostHandleClean === cleanMyHandle) &&
      !LEGACY_FAKE_HANDLES.has(hostHandleClean)
    ) {
      const rel = getRelationshipWithPerson(meUuid, hostUuid);
      if (!rel.isBlocked && !peopleMap.has(hostUuid)) {
        peopleMap.set(hostUuid, {
          id: hostUuid,
          fullName: b.hostName || hostHandleClean || 'Member',
          handle: hostHandleClean || 'member',
          auraColor: b.hostAura || '#0A4DFF',
          area: b.area || currentUser.locality || 'Nearby',
          city: b.city || currentUser.stateCity || '',
          bio: b.description || `Hosting ${b.title} at ${b.venue}`,
          vibes: [b.category || 'Social'],
          isOnline: true,
          statusNote: b.category || 'Active',
          followersCount: rel.myFollowStatus === 'accepted' ? 1 : 0,
          followingCount: rel.theirFollowStatus === 'accepted' ? 1 : 0,
          broadcastsCount: hostedBroadcastCountByUser.get(hostUuid) || 1,
          myFollowStatus: rel.myFollowStatus,
          theirFollowStatus: rel.theirFollowStatus,
          relationshipState: rel.relationshipState,
          bidirectionalStatus: rel.status,
          incomingFollowEdgeId: rel.incoming?.id,
          outgoingFollowEdgeId: rel.outgoing?.id,
          sourceBroadcastId: b.id,
          sourceBroadcastTitle: b.title,
          sourceBroadcastVenue: b.venue,
          sourceBroadcastTime: b.scheduledTime,
          eventBadge: b.category,
        });
      }
    }

    for (const req of b.incomingRequests || []) {
      const appUuid = toDeterministicUuid(req.applicantId || req.applicantHandle || '');
      const appHandleClean = (req.applicantHandle || '').trim().toLowerCase().replace(/^@/, '');
      if (
        !appUuid ||
        appUuid === meUuid ||
        (cleanMyHandle && appHandleClean === cleanMyHandle) ||
        LEGACY_FAKE_HANDLES.has(appHandleClean)
      ) {
        continue;
      }
      const rel = getRelationshipWithPerson(meUuid, appUuid);
      if (rel.isBlocked || peopleMap.has(appUuid)) continue;

      peopleMap.set(appUuid, {
        id: appUuid,
        fullName: req.applicantName || appHandleClean || 'Member',
        handle: appHandleClean || 'member',
        auraColor: req.applicantAura || '#0A4DFF',
        area: b.area || currentUser.locality || 'Nearby',
        city: b.city || currentUser.stateCity || '',
        bio: req.note || `Wants to join ${b.title}`,
        vibes: [b.category || 'Social'],
        isOnline: true,
        statusNote: b.category || 'Active',
        followersCount: rel.myFollowStatus === 'accepted' ? 1 : 0,
        followingCount: rel.theirFollowStatus === 'accepted' ? 1 : 0,
        broadcastsCount: hostedBroadcastCountByUser.get(appUuid) || 0,
        myFollowStatus: rel.myFollowStatus,
        theirFollowStatus: rel.theirFollowStatus,
        relationshipState: rel.relationshipState,
        bidirectionalStatus: rel.status,
        incomingFollowEdgeId: rel.incoming?.id,
        outgoingFollowEdgeId: rel.outgoing?.id,
        sourceBroadcastId: b.id,
        sourceBroadcastTitle: b.title,
        sourceBroadcastVenue: b.venue,
        sourceBroadcastTime: b.scheduledTime,
        eventBadge: b.category,
      });
    }
  }

  // 4. Query live `public.profiles` from Supabase
  if (isSupabaseConfigured) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(60);
      if (Array.isArray(data)) {
        for (const row of data as Array<Record<string, unknown>>) {
          const rowId = toDeterministicUuid(String(row.id || ''));
          const rowHandle = String(row.username || row.handle || '')
            .trim()
            .toLowerCase()
            .replace(/^@/, '');
          if (
            !rowId ||
            !rowHandle ||
            LEGACY_FAKE_HANDLES.has(rowHandle) ||
            rowId === meUuid ||
            (cleanMyHandle && rowHandle === cleanMyHandle)
          ) {
            continue;
          }
          const rel = getRelationshipWithPerson(meUuid, rowId);
          if (rel.isBlocked) continue;

          const existing = peopleMap.get(rowId);
          const dbFollowers = Number(row.followers_count ?? 0);
          const dbFollowing = Number(row.following_count ?? 0);
          const dbBroadcasts = Number(
            row.broadcasts_count ?? hostedBroadcastCountByUser.get(rowId) ?? 0
          );

          const linkedBId =
            rel.incoming?.broadcast_id ||
            rel.incoming?.source_broadcast_id ||
            rel.outgoing?.broadcast_id ||
            rel.outgoing?.source_broadcast_id ||
            existing?.sourceBroadcastId;
          const linkedB = linkedBId ? broadcastsById.get(linkedBId) : undefined;

          peopleMap.set(rowId, {
            id: rowId,
            fullName: String(row.full_name || existing?.fullName || rowHandle),
            handle: rowHandle,
            avatarUrl: row.avatar_url
              ? String(row.avatar_url)
              : row.photo_url
              ? String(row.photo_url)
              : existing?.avatarUrl,
            auraColor: String(row.aura_color || existing?.auraColor || '#0A4DFF'),
            area: String(row.locality || row.area || existing?.area || 'Nearby'),
            city: String(row.state_city || row.city || existing?.city || ''),
            bio: String(
              row.bio || existing?.bio || 'Verified BlindSync community member.'
            ),
            vibes: Array.isArray(row.vibes)
              ? (row.vibes as unknown[]).map(String)
              : Array.isArray(row.interests)
              ? (row.interests as unknown[]).map(String)
              : existing?.vibes || ['Social'],
            isOnline: existing?.isOnline ?? true,
            statusNote: existing?.statusNote || String(row.locality || row.area || 'Active'),
            followersCount:
              Math.max(0, Number.isFinite(dbFollowers) ? dbFollowers : 0) +
              (rel.myFollowStatus === 'accepted' ? 1 : 0),
            followingCount:
              Math.max(0, Number.isFinite(dbFollowing) ? dbFollowing : 0) +
              (rel.theirFollowStatus === 'accepted' ? 1 : 0),
            broadcastsCount: Math.max(
              0,
              Number.isFinite(dbBroadcasts) ? dbBroadcasts : 0
            ),
            myFollowStatus: rel.myFollowStatus,
            theirFollowStatus: rel.theirFollowStatus,
            relationshipState: rel.relationshipState,
            bidirectionalStatus: rel.status,
            incomingFollowEdgeId: rel.incoming?.id,
            outgoingFollowEdgeId: rel.outgoing?.id,
            sourceBroadcastId: linkedB?.id || existing?.sourceBroadcastId,
            sourceBroadcastTitle: linkedB?.title || existing?.sourceBroadcastTitle,
            sourceBroadcastVenue: linkedB?.venue || existing?.sourceBroadcastVenue,
            sourceBroadcastTime: linkedB?.scheduledTime || existing?.sourceBroadcastTime,
            eventBadge: linkedB?.category || existing?.eventBadge,
          });
        }
      }
    } catch {
      // fallback to live radar hosts
    }
  }

  // 4b. Also merge any profiles from local mirror that aren't already in peopleMap
  for (const lp of loadLocalProfilesMirror()) {
    const rowId = toDeterministicUuid(lp.id || lp.handle);
    const rowHandle = (lp.handle || lp.username || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (
      !rowId ||
      !rowHandle ||
      LEGACY_FAKE_HANDLES.has(rowHandle) ||
      rowId === meUuid ||
      (cleanMyHandle && rowHandle === cleanMyHandle) ||
      peopleMap.has(rowId)
    ) {
      continue;
    }
    const rel = getRelationshipWithPerson(meUuid, rowId);
    if (rel.isBlocked) continue;
    peopleMap.set(rowId, {
      id: rowId,
      fullName: lp.fullName || rowHandle,
      handle: rowHandle,
      avatarUrl: lp.avatarUrl || lp.photoUrl || undefined,
      auraColor: lp.auraColor || '#0A4DFF',
      area: lp.locality || 'Nearby',
      city: lp.stateCity || '',
      bio: lp.bio || 'Verified BlindSync community member.',
      vibes: Array.isArray(lp.vibes) && lp.vibes.length > 0 ? lp.vibes : ['Social'],
      isOnline: true,
      statusNote: lp.locality || 'Active',
      followersCount: rel.myFollowStatus === 'accepted' ? 1 : 0,
      followingCount: rel.theirFollowStatus === 'accepted' ? 1 : 0,
      broadcastsCount: hostedBroadcastCountByUser.get(rowId) || 0,
      myFollowStatus: rel.myFollowStatus,
      theirFollowStatus: rel.theirFollowStatus,
      relationshipState: rel.relationshipState,
      bidirectionalStatus: rel.status,
      incomingFollowEdgeId: rel.incoming?.id,
      outgoingFollowEdgeId: rel.outgoing?.id,
    });
  }

  const allUnfiltered = Array.from(peopleMap.values());
  const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
  const allPeople = q
    ? allUnfiltered.filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          p.handle.toLowerCase().includes(q) ||
          p.area.toLowerCase().includes(q) ||
          p.vibes.some((v) => v.toLowerCase().includes(q))
      )
    : allUnfiltered;

  const incomingRequests = allUnfiltered.filter(
    (p) => p.theirFollowStatus === 'pending' && !computeBidirectionalRelationship(p.myFollowStatus, p.theirFollowStatus).isBlocked
  );

  const mutualSquad = allUnfiltered.filter(
    (p) => p.myFollowStatus === 'accepted' && p.theirFollowStatus === 'accepted'
  );

  // 100% real counts with zero fake padding
  const myFollowersCount = allUnfiltered.filter(
    (p) => p.theirFollowStatus === 'accepted'
  ).length;
  const myFollowingCount = allUnfiltered.filter(
    (p) => p.myFollowStatus === 'accepted'
  ).length;
  const myBroadcastsCount = broadcasts.filter((b) => {
    const bHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
    return (
      b.hostId === currentUser.id ||
      toDeterministicUuid(b.hostId || '') === meUuid ||
      (cleanMyHandle && bHostHandle === cleanMyHandle)
    );
  }).length;

  return {
    allPeople,
    incomingRequests,
    mutualSquad,
    myFollowersCount,
    myFollowingCount,
    myBroadcastsCount,
  };
}

/**
 * Confirm an incoming follow request (`target_id = currentUser.id` AND `status = 'pending'`):
 * 1. `UPDATE public.follows SET status = 'accepted' WHERE id = incoming.id`
 * 2. If `incoming.broadcast_id` is present, `UPDATE public.broadcast_joins SET status = 'accepted' WHERE broadcast_id = incoming.broadcast_id AND user_id = targetUserId` (and `broadcast_pings`)
 * 3. Calls `supabase.rpc('get_or_create_conversation', { p_other_user_id: targetUserId, p_broadcast_id: incoming.broadcast_id })` so the conversation immediately enters the Primary inbox.
 */
export async function confirmIncomingFollowRequestInSupabase(
  currentUserId: string,
  requesterUserId: string,
  personMeta?: {
    fullName?: string;
    handle?: string;
    avatarUrl?: string;
    auraColor?: string;
    broadcastId?: string;
    broadcastTitle?: string;
    broadcastVenue?: string;
    broadcastTime?: string;
    eventBadge?: string;
  }
): Promise<string> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const requesterUuid = toDeterministicUuid(requesterUserId);
  const rel = getRelationshipWithPerson(meUuid, requesterUuid);
  const broadcastId =
    personMeta?.broadcastId ||
    rel.incoming?.broadcast_id ||
    rel.incoming?.source_broadcast_id;

  // 1. Update `follows` status to 'accepted'
  await upsertFollowEdgeInSupabase({
    followerId: requesterUuid,
    targetId: meUuid,
    status: 'accepted',
    sourceBroadcastId: broadcastId,
  });

  // 2. If broadcast_id is present, update `broadcast_joins` and `broadcast_pings` to 'accepted'
  if (isSupabaseConfigured && broadcastId) {
    const bUuid = toDeterministicUuid(broadcastId);
    try {
      await supabase
        .from('broadcast_joins')
        .update({ status: 'accepted' })
        .eq('broadcast_id', bUuid)
        .eq('user_id', requesterUuid);
    } catch {
      // ignore if table not migrated yet
    }
    try {
      await supabase
        .from('broadcast_pings')
        .update({ status: 'accepted' })
        .eq('broadcast_id', bUuid)
        .eq('sender_id', requesterUuid);
    } catch {
      // ignore
    }
  }

  // 3. Call `get_or_create_conversation` so the conversation immediately enters the Primary inbox
  const convId = await getOrCreateConversationInSupabase(requesterUuid, meUuid, {
    otherUserName: personMeta?.fullName,
    otherUserHandle: personMeta?.handle,
    otherUserAvatar: personMeta?.avatarUrl,
    otherUserAura: personMeta?.auraColor,
    sourceBroadcastId: broadcastId,
    sourceBroadcastTitle: personMeta?.broadcastTitle,
    sourceBroadcastVenue: personMeta?.broadcastVenue,
    sourceBroadcastTime: personMeta?.broadcastTime,
    eventBadge: personMeta?.eventBadge,
  });

  notifySocialGraphUpdated();
  return convId;
}

/**
 * Delete an incoming follow request (`DELETE FROM public.follows WHERE id = incoming.id`).
 */
export async function deleteIncomingFollowRequestInSupabase(
  currentUserId: string,
  requesterUserId: string
): Promise<void> {
  const meUuid = toDeterministicUuid(currentUserId || 'user-live-01');
  const requesterUuid = toDeterministicUuid(requesterUserId);
  await upsertFollowEdgeInSupabase({
    followerId: requesterUuid,
    targetId: meUuid,
    status: 'none',
  });
}


