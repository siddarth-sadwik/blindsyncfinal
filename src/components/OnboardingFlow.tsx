import React, { useState, useEffect, useRef } from 'react';
import {
  Eye,
  EyeOff,
  Check,
  MapPin,
  ArrowUpRight,
  ArrowRight,
  AlertCircle,
  ImagePlus,
  UploadCloud,
  ShieldCheck,
  UserCheck,
  Ban,
  Link2,
  Radio,
  Search,
  Plus,
  X,
  FileText,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { UserProfile } from '../types';
import {
  INDIAN_STATES_AND_CITIES,
  resolveAreaLabel,
  resolveStateCityLabel,
} from '../data/indianLocations';
import { BLINDSYNC_TERMS_SECTIONS } from '../data/termsAndConditionsData';
import { triggerHaptic } from '../utils/haptics';
import { acquireLiveUserGpsAndCity } from '../utils/mapboxService';
import {
  checkHandleAvailabilityInSupabase,
  isSupabaseConfigured,
  loginUserResilient,
  registerOrSignInUserResilient,
  savePersistedUserSession,
  supabase,
  syncProfileToSupabase,
} from '../supabaseClient';

export interface OnboardingFlowProps {
  user: UserProfile;
  registeredHandles?: string[];
  onComplete: (
    updatedProfile: Partial<UserProfile> & { isSignup?: boolean }
  ) => Promise<boolean>;
  onShowToast?: (msg: string, variant?: 'success' | 'error') => void;
  onBackToSplash?: () => void;
  initialMode?: 'login' | 'signup';
  initialStep?: number;
  onStepChange?: (step: number) => void;
}

const VIBE_OPTIONS_WITH_EMOJI: Array<{ label: string; emoji: string }> = [
  { label: 'Pickleball', emoji: '🏓' },
  { label: 'Turf Cricket', emoji: '🏏' },
  { label: 'Cult/Gym', emoji: '🏋️' },
  { label: '5K Running', emoji: '🏃' },
  { label: 'Late-Night Movies', emoji: '🎬' },
  { label: 'Midnight Chai', emoji: '☕' },
  { label: 'Board Games', emoji: '🎲' },
  { label: 'Biryani Runs', emoji: '🍲' },
  { label: 'Tech & Dev', emoji: '💻' },
  { label: 'Live Music', emoji: '🎤' },
];

const PHOTO_TAG_OPTIONS = [
  'Travel',
  'Food',
  'Friends',
  'Nature',
  'Music',
  'Selfie',
  'Fashion',
];

const AURA_COLORS = ['#0052FF', '#FF5500', '#88FF22', '#7B1FA2', '#FF4081'];

const STATE_CITY_OPTIONS = INDIAN_STATES_AND_CITIES.flatMap((stateObj) =>
  stateObj.cities.map((cityObj) => ({
    label: `${stateObj.state} / ${cityObj.city}`,
    state: stateObj.state,
    city: cityObj.city,
    areas: cityObj.areas,
  }))
);

function createAvatarDataUrl(name: string, auraHex: string = '#0052FF'): string {
  const initials = (name.trim() || 'BS').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
    <rect width="320" height="320" fill="${auraHex}"/>
    <circle cx="160" cy="125" r="56" fill="#FFF9E6" stroke="#000000" stroke-width="8"/>
    <path d="M68 285 C68 215 252 215 252 285 Z" fill="#FF5500" stroke="#000000" stroke-width="8"/>
    <text x="160" y="142" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="40" fill="#000000">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  user,
  onComplete,
  onShowToast,
  initialMode = 'signup',
  initialStep = 1,
  onStepChange,
}) => {
  // Mode: 'signup' or 'login'
  const [authMode, setAuthMode] = useState<'signup' | 'login'>(initialMode);
  // Steps 1..5 in signup flow:
  // Step 1: SIGN UP (Full Name, Choose Handle @, State/City + DETECT GPS, Email, Password -> CLAIM ID ↗)
  // Step 2: 02/04 VIBE CHECK (Gender, Vibes & Hobbies + Search, Bio, Aura -> CONTINUE ↗)
  // Step 3: 03/04 UPLOAD YOUR PHOTO (Upload Any Photo OR Add Tags -> NEXT →)
  // Step 4: 04/04 OUR TOP 5 RULES & TERMS & CONDITIONS (Checkbox -> NEXT →)
  // Step 5: 04/04 NO MORE LONELINESS. YOUR BLINDHOOD IS LIVE NOW. (START BROADCASTING AND EXPLORE EVENTS →)
  const [step, setStep] = useState<number>(() =>
    initialStep >= 1 && initialStep <= 5 ? initialStep : 1
  );

  useEffect(() => {
    setAuthMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialStep >= 1 && initialStep <= 5) {
      setStep(initialStep);
    }
  }, [initialStep]);

  const updateStep = (nextStep: number) => {
    setStep(nextStep);
    onStepChange?.(nextStep);
  };

  // Step 1 & Login State
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string>(user.id || '');
  const [fullName, setFullName] = useState<string>(user.fullName || '');
  const [usernameInput, setUsernameInput] = useState<string>(
    (user.username || user.handle || '').replace(/^@/, '')
  );
  const [stateCity, setStateCity] = useState<string>(() =>
    resolveStateCityLabel(user.stateCity, user.locality)
  );
  const [locality, setLocality] = useState<string>(() =>
    resolveAreaLabel(user.locality, user.stateCity)
  );
  const [detectedLat, setDetectedLat] = useState<number | undefined>(user.latitude);
  const [detectedLng, setDetectedLng] = useState<number | undefined>(user.longitude);
  const [email, setEmail] = useState<string>(user.email || '');
  const [loginIdentifier, setLoginIdentifier] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [gpsDetecting, setGpsDetecting] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [googleLoading, setGoogleLoading] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Step 2: Vibe Check State
  const [gender, setGender] = useState<UserProfile['gender']>(user.gender || 'MALE');
  const [vibeSearch, setVibeSearch] = useState<string>('');
  const [selectedVibes, setSelectedVibes] = useState<string[]>(() =>
    Array.isArray(user.vibes) && user.vibes.length > 0
      ? user.vibes
      : ['Pickleball', 'Turf Cricket', 'Cult/Gym', 'Late-Night Movies']
  );
  const [customVibeInput, setCustomVibeInput] = useState<string>('');
  const [showCustomVibeBox, setShowCustomVibeBox] = useState<boolean>(false);
  const [bio, setBio] = useState<string>(user.bio || '');
  const [auraColor, setAuraColor] = useState<string>(user.auraColor || '#0052FF');

  // Step 3: Upload Photo & Tags State
  const [avatarUrl, setAvatarUrl] = useState<string>(
    user.avatarUrl || user.photoUrl || ''
  );
  const [selectedPhotoTags, setSelectedPhotoTags] = useState<string[]>(() =>
    Array.isArray(user.photoTags) && user.photoTags.length > 0
      ? user.photoTags
      : ['Travel']
  );
  const [customTagInput, setCustomTagInput] = useState<string>('');
  const [showCustomTagBox, setShowCustomTagBox] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 4: Terms & Conditions State
  const [agreedTerms, setAgreedTerms] = useState<boolean>(false);
  const [isFullLegalModalOpen, setIsFullLegalModalOpen] = useState<boolean>(false);

  // Clean any raw GoTrue OAuth trigger error params from URL bar & hydrate session metadata
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const searchStr = window.location.search || '';
      const hashStr = window.location.hash || '';
      if (
        searchStr.includes('error_description=') ||
        hashStr.includes('error_description=') ||
        searchStr.includes('saving+new+user') ||
        hashStr.includes('saving+new+user')
      ) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
    if (!isSupabaseConfigured) return;
    void supabase.auth.getSession().then(({ data }) => {
      const sUser = data?.session?.user;
      if (!sUser) return;
      setAuthenticatedUserId(sUser.id);
      const meta = (sUser.user_metadata || {}) as Record<string, unknown>;
      if (meta.avatar_url && !avatarUrl) {
        setAvatarUrl(String(meta.avatar_url));
      }
      if ((meta.full_name || meta.name) && !fullName) {
        setFullName(String(meta.full_name || meta.name));
      }
      if (sUser.email && sUser.email !== 'test_sync@example.com' && !email) {
        setEmail(sUser.email);
      }
      if (
        (meta.handle || meta.username) &&
        String(meta.handle || meta.username).toLowerCase() !== 'test_sync' &&
        !usernameInput
      ) {
        setUsernameInput(
          String(meta.handle || meta.username)
            .toLowerCase()
            .replace(/^@/, '')
        );
      }
    });
  }, [step]);

  // Live @username availability check
  useEffect(() => {
    const clean = usernameInput.trim().toLowerCase().replace(/^@/, '');
    if (!clean) {
      setUsernameStatus('idle');
      return;
    }
    if (clean.length < 3 || !/^[a-z0-9_.]+$/.test(clean)) {
      setUsernameStatus('invalid');
      return;
    }

    const currentHandle = (user.username || user.handle || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (currentHandle && clean === currentHandle) {
      setUsernameStatus('available');
      return;
    }

    let cancelled = false;
    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      const checkResult = await checkHandleAvailabilityInSupabase(
        clean,
        currentHandle,
        authenticatedUserId || user.id
      );
      if (!cancelled) {
        setUsernameStatus(checkResult.available ? 'available' : 'taken');
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [usernameInput, user.handle, user.username, user.id, authenticatedUserId]);

  const handleDetectGps = async () => {
    setGpsDetecting(true);
    triggerHaptic('light');
    try {
      const resolved = await acquireLiveUserGpsAndCity(stateCity);
      if (resolved) {
        const nextCity = resolved.stateCityLabel || stateCity;
        const nextArea = resolved.areaLabel || locality;
        setStateCity(nextCity);
        setLocality(nextArea);
        setDetectedLat(resolved.latitude);
        setDetectedLng(resolved.longitude);
        onShowToast?.(
          `GPS Location: ${nextArea ? `${nextArea} • ` : ''}${nextCity}`,
          'success'
        );
      }
    } finally {
      setGpsDetecting(false);
    }
  };

  const applyGoogleSessionUser = async (sUser: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
  }) => {
    setAuthenticatedUserId(sUser.id);
    const meta = (sUser.user_metadata || {}) as Record<string, unknown>;
    const googleEmail = String(sUser.email || meta.email || '').trim().toLowerCase();
    const googleName = String(
      meta.full_name || meta.name || (googleEmail ? googleEmail.split('@')[0] : '')
    ).trim();
    const googleAvatar = String(meta.avatar_url || meta.picture || '').trim();
    const derivedHandle = String(
      meta.handle ||
        meta.username ||
        (googleEmail ? googleEmail.split('@')[0] : googleName)
    )
      .toLowerCase()
      .replace(/[^a-z0-9_.]/g, '');

    if (googleName) setFullName((prev) => prev || googleName);
    if (googleEmail) setEmail((prev) => prev || googleEmail);
    if (googleAvatar) setAvatarUrl((prev) => prev || googleAvatar);
    if (derivedHandle) setUsernameInput((prev) => prev || derivedHandle);

    // Check if user already has an existing profile in public.profiles
    if (isSupabaseConfigured) {
      const { data: existingProfile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', sUser.id)
        .maybeSingle();

      const row = (existingProfile as Record<string, unknown> | null) || null;
      const existingHandle = String(row?.username || row?.handle || '').trim();

      if (row && existingHandle) {
        await onComplete({
          id: sUser.id,
          fullName: String(row.full_name || googleName || existingHandle),
          handle: existingHandle.replace(/^@/, ''),
          username: existingHandle.replace(/^@/, ''),
          email: googleEmail,
          bio: String(row.bio || 'Ready for live broadcasts and squad meetups.'),
          photoUrl: String(row.avatar_url || row.photo_url || googleAvatar || ''),
          avatarUrl: String(row.avatar_url || row.photo_url || googleAvatar || ''),
          vibes: Array.isArray(row.vibes)
            ? (row.vibes as unknown[]).map(String)
            : ['Pickleball', 'Turf Cricket', 'Cult/Gym', 'Late-Night Movies'],
          stateCity: resolveStateCityLabel(
            String(row.state_city || row.city || stateCity),
            String(row.locality || row.area || locality)
          ),
          locality: resolveAreaLabel(
            String(row.locality || row.area || locality),
            String(row.state_city || row.city || stateCity)
          ),
          agreedTerms18Plus: true,
          hasAcceptedTerms: true,
          termsAcceptedAt: String(row.terms_accepted_at || new Date().toISOString()),
          hasSeenOnboarding: true,
          isSignup: false,
        });
        return;
      }
    }

    // Brand-new Google user: advance directly to Step 2 (Vibe Check) with Google fields pre-filled
    setAuthMode('signup');
    updateStep(2);
    onShowToast?.(
      `Connected Google account${googleEmail ? ` (${googleEmail})` : ''}! Complete your vibe check.`,
      'success'
    );
  };

  const handleGoogleSignIn = async () => {
    setFormError(null);
    setGoogleLoading(true);
    triggerHaptic('medium');
    try {
      const redirectUrl = window.location.origin;
      const isEmbeddedIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

      if (isEmbeddedIframe) {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: true,
            queryParams: {
              prompt: 'select_account',
            },
          },
        });

        if (error) {
          setFormError(error.message);
          setGoogleLoading(false);
          return;
        }

        if (data?.url) {
          const width = 520;
          const height = 640;
          const left = Math.max(0, (window.screen.width - width) / 2);
          const top = Math.max(0, (window.screen.height - height) / 2);
          const popup = window.open(
            data.url,
            'blindsync_google_oauth',
            `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
          );

          if (!popup) {
            window.open(data.url, '_blank', 'noopener,noreferrer');
          }

          // Poll for session completion while the Google OAuth popup is open
          let attempts = 0;
          const pollTimer = setInterval(async () => {
            attempts += 1;
            const { data: sessionData } = await supabase.auth.getSession();
            const sUser = sessionData?.session?.user;
            if (sUser) {
              clearInterval(pollTimer);
              try {
                if (popup && !popup.closed) popup.close();
              } catch {
                // ignore cross-origin close
              }
              setGoogleLoading(false);
              await applyGoogleSessionUser(sUser);
              return;
            }
            if ((popup && popup.closed) || attempts > 90) {
              clearInterval(pollTimer);
              setGoogleLoading(false);
            }
          }, 1000);
          return;
        }
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      if (error) {
        setFormError(error.message);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not start Google Sign-In.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  // Step 1 Submit: CLAIM ID ↗
  const handleStep1ClaimId = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = fullName.trim();
    const cleanHandle = usernameInput.trim().toLowerCase().replace(/^@/, '');
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = password.trim();

    if (!cleanName) {
      setFormError('Please enter your Full Name.');
      return;
    }
    if (cleanHandle.length < 3 || !/^[a-z0-9_.]+$/.test(cleanHandle)) {
      setFormError('Handle must be at least 3 characters (letters, numbers, _ or .).');
      return;
    }
    if (usernameStatus === 'taken') {
      setFormError(`@${cleanHandle} is already taken. Please choose another handle.`);
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Please enter a valid Email address.');
      return;
    }
    if (cleanPass.length < 6) {
      setFormError('Password must be at least 6 characters.');
      return;
    }

    setAuthLoading(true);
    triggerHaptic('medium');

    try {
      const availability = await checkHandleAvailabilityInSupabase(
        cleanHandle,
        (user.handle || '').replace(/^@/, ''),
        authenticatedUserId || user.id
      );
      if (!availability.available) {
        setUsernameStatus('taken');
        setFormError(
          availability.reason || `@${cleanHandle} is already taken. Choose another.`
        );
        return;
      }

      const regResult = await registerOrSignInUserResilient({
        fullName: cleanName,
        handle: cleanHandle,
        email: cleanEmail,
        password: cleanPass,
        stateCity,
        locality,
        latitude: detectedLat,
        longitude: detectedLng,
        baseUser: user,
      });

      if (!regResult.ok) {
        setFormError(
          regResult.errorMessage || 'Could not claim handle. Please check your details.'
        );
        return;
      }

      if (regResult.userId) {
        setAuthenticatedUserId(regResult.userId);
      }

      updateStep(2);
    } finally {
      setAuthLoading(false);
    }
  };

  // LOG IN Submit: LOG IN ↗
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const rawIdentifier = loginIdentifier.trim();
    const cleanPass = password.trim();

    if (!rawIdentifier) {
      setFormError('Please enter your @username or email.');
      return;
    }
    if (!cleanPass) {
      setFormError('Please enter your password.');
      return;
    }

    setAuthLoading(true);
    triggerHaptic('medium');

    try {
      const loginResult = await loginUserResilient({
        identifier: rawIdentifier,
        password: cleanPass,
        defaultStateCity: stateCity,
        defaultLocality: locality,
      });

      if (!loginResult.ok || !loginResult.user) {
        setFormError(
          loginResult.errorMessage ||
            'Invalid handle/email or password. Please check your credentials.'
        );
        return;
      }

      setAuthenticatedUserId(loginResult.user.id);
      await onComplete({
        ...loginResult.user,
        isSignup: false,
      });
    } finally {
      setAuthLoading(false);
    }
  };

  const handleToggleVibe = (label: string) => {
    triggerHaptic('light');
    setSelectedVibes((prev) =>
      prev.includes(label) ? prev.filter((v) => v !== label) : [...prev, label]
    );
  };

  const handleAddCustomVibe = () => {
    const clean = customVibeInput.trim();
    if (!clean) return;
    triggerHaptic('success');
    if (!selectedVibes.includes(clean)) {
      setSelectedVibes((prev) => [...prev, clean]);
    }
    setCustomVibeInput('');
    setShowCustomVibeBox(false);
  };

  const handleStep2Continue = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (selectedVibes.length === 0) {
      setFormError('Choose at least 1 vibe or hobby.');
      return;
    }
    triggerHaptic('medium');
    updateStep(3);
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleTogglePhotoTag = (tag: string) => {
    triggerHaptic('light');
    setSelectedPhotoTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleAddCustomTag = () => {
    const clean = customTagInput.trim();
    if (!clean) return;
    triggerHaptic('success');
    if (!selectedPhotoTags.includes(clean)) {
      setSelectedPhotoTags((prev) => [...prev, clean]);
    }
    setCustomTagInput('');
    setShowCustomTagBox(false);
  };

  const handleStep3Next = () => {
    setFormError(null);
    triggerHaptic('medium');
    updateStep(4);
  };

  const handleStep4Next = () => {
    setFormError(null);
    if (!agreedTerms) {
      setFormError('Please agree to the Terms & Conditions and Privacy Policy to continue.');
      return;
    }
    triggerHaptic('medium');
    updateStep(5);
  };

  const handleStep5Finish = async () => {
    setFormError(null);
    setAuthLoading(true);
    triggerHaptic('medium');

    try {
      let activeUserId = authenticatedUserId || user.id;
      if (isSupabaseConfigured) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.user?.id) {
            activeUserId = sessionData.session.user.id;
          }
        } catch {
          // ignore
        }
      }

      const cleanName = fullName.trim() || usernameInput.trim() || 'BlindSync Member';
      const cleanHandle =
        usernameInput.trim().toLowerCase().replace(/^@/, '') ||
        cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') ||
        'member';
      const nowIso = new Date().toISOString();
      const finalAvatar = avatarUrl || createAvatarDataUrl(cleanName, auraColor);

      const completedProfile: UserProfile = {
        ...user,
        id: activeUserId,
        fullName: cleanName,
        handle: cleanHandle,
        username: cleanHandle,
        email: email.trim().toLowerCase() || user.email || '',
        gender,
        bio:
          bio.trim() ||
          'Ready for spontaneous broadcasts, turf games, and coffee runs.',
        vibes: selectedVibes.length > 0 ? selectedVibes : ['Pickleball', 'Late-Night Movies'],
        interests: selectedVibes.length > 0 ? selectedVibes : ['Pickleball', 'Late-Night Movies'],
        photoUrl: finalAvatar,
        avatarUrl: finalAvatar,
        photoTags: selectedPhotoTags.length > 0 ? selectedPhotoTags : ['Travel'],
        auraColor,
        stateCity,
        locality,
        latitude: detectedLat,
        longitude: detectedLng,
        agreedTerms18Plus: true,
        hasAcceptedTerms: true,
        termsAcceptedAt: nowIso,
        hasSeenOnboarding: false,
      };

      savePersistedUserSession(completedProfile, password.trim() || undefined);

      await onComplete({
        ...completedProfile,
        isSignup: true,
      });
    } finally {
      setAuthLoading(false);
    }
  };

  const filteredVibeOptions = VIBE_OPTIONS_WITH_EMOJI.filter((item) =>
    !vibeSearch.trim()
      ? true
      : item.label.toLowerCase().includes(vibeSearch.trim().toLowerCase())
  );

  const customAddedVibes = selectedVibes.filter(
    (v) => !VIBE_OPTIONS_WITH_EMOJI.some((o) => o.label === v)
  );

  const allPhotoTagChoices = Array.from(
    new Set([...PHOTO_TAG_OPTIONS, ...selectedPhotoTags])
  );

  const selectedCityObj = STATE_CITY_OPTIONS.find((o) => o.label === stateCity);
  const availableCityAreas = Array.from(
    new Set([
      ...(locality ? [locality] : []),
      ...(selectedCityObj?.areas || [
        'Tarnaka',
        'Habsiguda',
        'Secunderabad',
        'Gachibowli',
        'Jubilee Hills',
        'Banjara Hills',
        'Madhapur',
        'Kondapur',
        'Hitech City',
      ]),
    ])
  );

  // Determine step badge for BrandLogo header
  const stepBadge =
    authMode === 'login' || step === 1
      ? undefined
      : step === 2
      ? '02/04'
      : step === 3
      ? '03/04'
      : '04/04';
  const stepStyle = step >= 3 ? 'marker' : 'sans';

  return (
    <div className="min-h-screen w-full bg-[#0052FF] cobalt-doodle-bg text-black flex flex-col items-center justify-between px-4 py-5 sm:px-6 select-none">
      <div className="w-full max-w-[410px] mx-auto flex-1 flex flex-col justify-center">
        {/* Stacked Official 3D Infinity Eye + BLINDSYNC Brand Logo on #0052FF Blue */}
        <BrandLogo stepBadge={stepBadge} stepStyle={stepStyle} />

        {formError && (
          <div className="mb-3 p-3 rounded-2xl bg-[#FFF0F3] border-[2.5px] border-black shadow-[3px_3px_0px_#000] text-[#D90429] text-xs font-extrabold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 stroke-[2.5]" />
            <span>{formError}</span>
          </div>
        )}

        {/* ================================================================ */}
        {/* LOG IN SCREEN (Matches image_b609d486.png)                       */}
        {/* ================================================================ */}
        {authMode === 'login' && (
          <>
            <form
              onSubmit={(e) => void handleLoginSubmit(e)}
              className="neo-card rounded-[28px] p-5 sm:p-6 bg-[#FFF9E6] space-y-4"
            >
              <h1 className="font-marker text-3xl sm:text-4xl uppercase text-center text-black tracking-wide">
                LOG IN
              </h1>

              <div>
                <label className="block text-sm font-bold text-black mb-1">
                  Handle or Email
                </label>
                <input
                  type="text"
                  required
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  placeholder="@username or email"
                  className="w-full neo-input rounded-2xl px-4 py-3 text-sm font-bold text-black placeholder:text-black/45"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-black mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full neo-input rounded-2xl pl-4 pr-11 py-3 text-sm font-bold text-black placeholder:text-black/45"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-black/70 hover:text-black cursor-pointer"
                    aria-label="Toggle Password Visibility"
                  >
                    {showPassword ? (
                      <Eye className="w-5 h-5 stroke-[2.2]" />
                    ) : (
                      <EyeOff className="w-5 h-5 stroke-[2.2]" />
                    )}
                  </button>
                </div>
                <div className="mt-1.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const targetEmail = loginIdentifier.trim();
                      if (!targetEmail || !targetEmail.includes('@')) {
                        setFormError('Enter your email address above to receive a password reset link.');
                        return;
                      }
                      void supabase.auth.resetPasswordForEmail(targetEmail);
                      onShowToast?.(`Password reset email sent to ${targetEmail}`, 'success');
                    }}
                    className="text-xs font-bold text-black/80 hover:text-[#0052FF] cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authLoading || googleLoading}
                className="w-full neo-btn-orange rounded-2xl py-3.5 px-5 font-condensed font-black italic text-2xl uppercase tracking-wide flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span>{authLoading ? 'LOGGING IN...' : 'LOG IN'}</span>
                <ArrowUpRight className="w-6 h-6 stroke-[3]" />
              </button>

              {/* Clean Neo-Brutalist OR Divider */}
              <div className="flex items-center gap-3 py-0.5">
                <div className="h-[2px] bg-black/20 flex-1 rounded-full" />
                <span className="font-marker text-xs uppercase text-black/75 tracking-wider">
                  OR
                </span>
                <div className="h-[2px] bg-black/20 flex-1 rounded-full" />
              </div>

              <button
                type="button"
                disabled={googleLoading || authLoading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-3 px-4 rounded-2xl bg-white text-black border-[2.5px] border-black shadow-[4px_4px_0px_#000000] hover:bg-[#FFFDF5] font-extrabold text-sm sm:text-base flex items-center justify-center gap-3 cursor-pointer transition-all disabled:opacity-50"
              >
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.85z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.85c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>
                  {googleLoading ? 'Connecting to Google...' : 'Continue with Google'}
                </span>
              </button>
            </form>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('signup');
                  updateStep(1);
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                New here?{' '}
                <span className="font-extrabold underline text-white">Sign Up</span>
              </button>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 1: SIGN UP SCREEN (Matches image_7770f8d0.png)              */}
        {/* ================================================================ */}
        {authMode === 'signup' && step === 1 && (
          <>
            <form
              onSubmit={(e) => void handleStep1ClaimId(e)}
              className="neo-card rounded-[28px] p-5 sm:p-6 bg-[#FFF9E6] space-y-3.5"
            >
              <h1 className="font-marker text-3xl sm:text-4xl uppercase text-center text-black tracking-wide">
                SIGN UP
              </h1>

              {/* Full Name */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-black mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Shiva"
                  className="w-full neo-input rounded-2xl px-3.5 py-2.5 text-sm font-bold text-black placeholder:text-black/40"
                />
              </div>

              {/* Choose Handle (@) with inline ✓ available badge */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-black mb-1">
                  Choose Handle (@)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={usernameInput ? `@${usernameInput.replace(/^@/, '')}` : ''}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_.]/g, '');
                      setUsernameInput(raw);
                    }}
                    placeholder="@username"
                    className="w-full neo-input rounded-2xl pl-3.5 pr-28 py-2.5 text-sm font-bold text-black placeholder:text-black/40"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1 text-xs font-extrabold">
                    {usernameStatus === 'checking' && (
                      <span className="text-black/55">checking...</span>
                    )}
                    {usernameStatus === 'available' && (
                      <span className="text-[#15803D] flex items-center gap-0.5">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        <span>available</span>
                      </span>
                    )}
                    {usernameStatus === 'taken' && (
                      <span className="text-[#D90429]">✗ taken</span>
                    )}
                    {usernameStatus === 'invalid' && (
                      <span className="text-[#D90429]">3+ chars</span>
                    )}
                  </div>
                </div>
              </div>

              {/* State/City + Area/Locality with inline DETECT GPS pill */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-black mb-1">
                  State/City &amp; Area
                </label>
                <div className="relative flex items-center">
                  <select
                    value={stateCity}
                    onChange={(e) => {
                      const nextLabel = e.target.value;
                      setStateCity(nextLabel);
                      const found = STATE_CITY_OPTIONS.find((o) => o.label === nextLabel);
                      if (found && found.areas.length > 0) {
                        setLocality(found.areas[0]);
                      }
                    }}
                    className="w-full neo-input rounded-2xl pl-3.5 pr-28 py-2.5 text-xs sm:text-sm font-bold text-black bg-white appearance-none cursor-pointer"
                  >
                    {!STATE_CITY_OPTIONS.some((o) => o.label === stateCity) && (
                      <option value={stateCity}>{stateCity}</option>
                    )}
                    {STATE_CITY_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleDetectGps()}
                    disabled={gpsDetecting}
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-[#0F172A] text-white font-condensed font-black text-[11px] uppercase tracking-wider cursor-pointer hover:bg-[#0052FF] transition-colors"
                  >
                    {gpsDetecting ? 'LOCATING...' : 'DETECT GPS'}
                  </button>
                </div>

                <div className="mt-2 relative flex items-center">
                  <MapPin className="w-3.5 h-3.5 text-[#0052FF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={locality}
                    onChange={(e) => setLocality(e.target.value)}
                    aria-label="Area or Neighborhood"
                    className="w-full neo-input rounded-2xl pl-9 pr-4 py-2 text-xs sm:text-sm font-bold text-black bg-white appearance-none cursor-pointer"
                  >
                    {availableCityAreas.map((areaName) => (
                      <option key={areaName} value={areaName}>
                        Area: {areaName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Email */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-black mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@example.com"
                  className="w-full neo-input rounded-2xl px-3.5 py-2.5 text-sm font-bold text-black placeholder:text-black/40"
                />
              </div>

              {/* Password */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-black mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full neo-input rounded-2xl pl-3.5 pr-10 py-2.5 text-sm font-bold text-black placeholder:text-black/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-black/75 hover:text-black cursor-pointer"
                    aria-label="Toggle Password Visibility"
                  >
                    {showPassword ? (
                      <Eye className="w-4 h-4 stroke-[2.2]" />
                    ) : (
                      <EyeOff className="w-4 h-4 stroke-[2.2]" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authLoading || googleLoading || usernameStatus === 'taken'}
                className="w-full neo-btn-orange rounded-2xl py-3.5 px-5 font-condensed font-black italic text-2xl uppercase tracking-wide flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span>{authLoading ? 'CLAIMING ID...' : 'CLAIM ID'}</span>
                <ArrowUpRight className="w-6 h-6 stroke-[3]" />
              </button>

              {/* Clean Neo-Brutalist OR Divider */}
              <div className="flex items-center gap-3 py-0.5">
                <div className="h-[2px] bg-black/20 flex-1 rounded-full" />
                <span className="font-marker text-xs uppercase text-black/75 tracking-wider">
                  OR
                </span>
                <div className="h-[2px] bg-black/20 flex-1 rounded-full" />
              </div>

              <button
                type="button"
                disabled={googleLoading || authLoading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-3 px-4 rounded-2xl bg-white text-black border-[2.5px] border-black shadow-[4px_4px_0px_#000000] hover:bg-[#FFFDF5] font-extrabold text-sm sm:text-base flex items-center justify-center gap-3 cursor-pointer transition-all disabled:opacity-50"
              >
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.85z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.85c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>
                  {googleLoading ? 'Connecting to Google...' : 'Continue with Google'}
                </span>
              </button>
            </form>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('login');
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                Already have an ID?{' '}
                <span className="font-extrabold underline text-white">Log In</span>
              </button>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 2: 02/04 VIBE CHECK (Matches image_456dc198 & image_e8cee0a1) */}
        {/* ================================================================ */}
        {authMode === 'signup' && step === 2 && (
          <>
            <form
              onSubmit={handleStep2Continue}
              className="neo-card rounded-[28px] p-5 sm:p-6 bg-[#FFF9E6] space-y-3.5"
            >
              <h1 className="font-condensed font-black text-3xl sm:text-4xl uppercase text-center text-black tracking-tight">
                VIBE CHECK
              </h1>

              {/* GENDER */}
              <div>
                <div className="font-condensed font-bold text-sm uppercase text-black mb-1.5">
                  GENDER
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['MALE', 'FEMALE', 'NON-BINARY'] as const).map((g) => {
                    const active = gender === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setGender(g);
                        }}
                        className={`py-1.5 px-2 rounded-full border-2 border-black font-condensed font-bold text-xs uppercase cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#FF5500] text-white shadow-[2px_2px_0px_#000]'
                            : 'bg-white text-black'
                        }`}
                      >
                        [ {g} ]
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* CHOOSE YOUR VIBES & HOBBIES */}
              <div>
                <div className="font-condensed font-bold text-sm uppercase text-black mb-1.5">
                  CHOOSE YOUR VIBES &amp; HOBBIES
                </div>

                <div className="relative mb-2">
                  <Search className="w-3.5 h-3.5 text-black/55 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={vibeSearch}
                    onChange={(e) => setVibeSearch(e.target.value)}
                    placeholder="Search activities & hobbies..."
                    className="w-full rounded-full bg-white border-2 border-black pl-8 pr-3 py-1.5 text-xs font-semibold text-black placeholder:text-black/45 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {filteredVibeOptions.map((item) => {
                    const active = selectedVibes.includes(item.label);
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => handleToggleVibe(item.label)}
                        className={`px-3 py-1 rounded-full border-2 border-black text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#FF5500] text-white shadow-[2px_2px_0px_#000]'
                            : 'bg-white text-black'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span>{item.emoji}</span>
                      </button>
                    );
                  })}

                  {customAddedVibes.map((customVibe) => (
                    <button
                      key={customVibe}
                      type="button"
                      onClick={() => handleToggleVibe(customVibe)}
                      className="px-3 py-1 rounded-full border-2 border-black text-xs font-bold bg-[#FF5500] text-white shadow-[2px_2px_0px_#000] flex items-center gap-1 cursor-pointer"
                    >
                      <span>{customVibe}</span>
                      <span>✨</span>
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => setShowCustomVibeBox((p) => !p)}
                    className="px-3 py-1 rounded-full border-2 border-black text-xs font-extrabold bg-[#FFB800] text-black flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3 stroke-[3]" />
                    <span>Other</span>
                  </button>
                </div>

                {showCustomVibeBox && (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      value={customVibeInput}
                      onChange={(e) => setCustomVibeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomVibe();
                        }
                      }}
                      placeholder="Add custom vibe..."
                      className="flex-1 rounded-xl bg-white border-2 border-black px-3 py-1.5 text-xs font-bold text-black"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomVibe}
                      className="px-3 py-1.5 rounded-xl bg-[#88FF22] border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer"
                    >
                      + ADD
                    </button>
                  </div>
                )}
              </div>

              {/* BIO (Add a punch!) */}
              <div>
                <div className="font-condensed font-bold text-sm uppercase text-black mb-1">
                  BIO <span className="font-normal text-xs">(Add a punch!)</span>
                </div>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder='Tell us who you are in one line... (e.g., "Caffeine-fueled code ninja by day, avid biryani spotter by night.")'
                  className="w-full rounded-2xl bg-white border-2 border-black p-2.5 text-xs font-semibold text-black placeholder:text-black/50 resize-none focus:outline-none"
                />
              </div>

              {/* CHOOSE YOUR AURA (Avatar Tint) */}
              <div>
                <div className="font-condensed font-bold text-sm uppercase text-black mb-1.5">
                  CHOOSE YOUR AURA{' '}
                  <span className="font-normal text-xs">(Avatar Tint)</span>
                </div>
                <div className="flex items-center justify-between px-1">
                  {AURA_COLORS.map((hex) => {
                    const selected = auraColor === hex;
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setAuraColor(hex);
                        }}
                        aria-label={`Select Aura ${hex}`}
                        className={`w-10 h-10 rounded-full border-2 border-black cursor-pointer transition-transform ${
                          selected
                            ? 'ring-2 ring-black ring-offset-2 scale-105'
                            : ''
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                className="w-full neo-btn-double-orange rounded-2xl py-3.5 px-5 font-condensed font-black text-2xl uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>CONTINUE</span>
                <ArrowUpRight className="w-6 h-6 stroke-[3]" />
              </button>
            </form>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('login');
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                Already have an ID?{' '}
                <span className="font-extrabold underline text-white">Log In</span>
              </button>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 3: 03/04 UPLOAD YOUR PHOTO (Matches image_8bf6f524.png)     */}
        {/* ================================================================ */}
        {authMode === 'signup' && step === 3 && (
          <>
            <div className="neo-card rounded-[28px] p-5 sm:p-6 bg-[#FFF9E6] space-y-4">
              <h1 className="font-marker text-2xl sm:text-3xl uppercase text-center text-black">
                UPLOAD YOUR PHOTO
              </h1>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarUpload}
                className="hidden"
              />

              {/* Dashed Upload Box */}
              <div
                onClick={() => fileInputRef.current?.click()}
                className="rounded-2xl border-2 border-dashed border-black/60 bg-[#FFFDF5] p-5 text-center space-y-2 cursor-pointer hover:border-black transition-colors"
              >
                {avatarUrl ? (
                  <div className="flex flex-col items-center gap-2">
                    <img
                      src={avatarUrl}
                      alt="Uploaded preview"
                      className="w-24 h-24 rounded-2xl object-cover border-2 border-black shadow-[3px_3px_0px_#000]"
                    />
                    <span className="text-xs font-extrabold text-[#0052FF] underline">
                      Tap to change photo
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="w-14 h-14 rounded-2xl bg-white border-2 border-black mx-auto flex items-center justify-center">
                      <ImagePlus className="w-7 h-7 text-black stroke-[2.2]" />
                    </div>
                    <div className="font-marker text-lg text-black">
                      Upload Any Photo!
                    </div>
                    <p className="text-xs font-semibold text-black/65 max-w-[230px] mx-auto">
                      Choose a photo from your gallery or take a new one
                    </p>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-4/5 mx-auto neo-btn-orange rounded-2xl py-2.5 px-4 font-condensed font-black text-base uppercase flex items-center justify-center gap-2 cursor-pointer"
              >
                <UploadCloud className="w-5 h-5 stroke-[2.5]" />
                <span>UPLOAD PHOTO</span>
              </button>

              {/* OR Divider */}
              <div className="flex items-center gap-3">
                <div className="h-px bg-black/30 flex-1" />
                <span className="font-marker text-xs uppercase text-black">OR</span>
                <div className="h-px bg-black/30 flex-1" />
              </div>

              {/* ADD TAGS */}
              <div className="text-center space-y-2">
                <h2 className="font-marker text-xl sm:text-2xl uppercase text-black">
                  ADD TAGS
                </h2>
                <p className="text-xs font-semibold text-black/75">
                  Pick some tags to help us know more about your photo!
                </p>

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {allPhotoTagChoices.map((tag) => {
                    const active = selectedPhotoTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => handleTogglePhotoTag(tag)}
                        className={`px-3.5 py-1.5 rounded-full border-2 border-black text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#0052FF] text-white shadow-[2px_2px_0px_#000]'
                            : 'bg-white text-black'
                        }`}
                      >
                        <span>{tag}</span>
                        {active && (
                          <Check className="w-3.5 h-3.5 stroke-[3] bg-white text-[#0052FF] rounded-full p-0.5" />
                        )}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => setShowCustomTagBox((p) => !p)}
                    className="px-3.5 py-1.5 rounded-full border-2 border-black text-xs font-bold bg-white text-black cursor-pointer hover:bg-[#FFB800]"
                  >
                    Others
                  </button>
                </div>

                {showCustomTagBox && (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      value={customTagInput}
                      onChange={(e) => setCustomTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomTag();
                        }
                      }}
                      placeholder="Type custom tag..."
                      className="flex-1 rounded-xl bg-white border-2 border-black px-3 py-1.5 text-xs font-bold text-black"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomTag}
                      className="px-3 py-1.5 rounded-xl bg-[#88FF22] border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer"
                    >
                      + ADD
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleStep3Next}
                className="w-full neo-btn-orange rounded-2xl py-3.5 px-5 font-condensed font-black text-2xl uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>NEXT</span>
                <ArrowRight className="w-6 h-6 stroke-[3]" />
              </button>
            </div>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('login');
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                Already have an ID?{' '}
                <span className="font-extrabold underline text-white">Log In</span>
              </button>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 4: 04/04 OUR TOP 5 RULES & TERMS (Matches image_8ee40166)   */}
        {/* ================================================================ */}
        {authMode === 'signup' && step === 4 && (
          <>
            <div className="neo-card rounded-[28px] p-5 sm:p-6 bg-[#FFF9E6] space-y-4">
              {/* OUR TOP 5 RULES Framed Box */}
              <div className="rounded-2xl border-2 border-black bg-[#FFFDF5] p-3 space-y-2.5">
                <div className="font-marker text-lg sm:text-xl uppercase text-center text-black">
                  ✨ OUR TOP 5 RULES ✨
                </div>

                <div className="grid grid-cols-5 divide-x divide-black/25 text-center">
                  <div className="px-1 flex flex-col items-center gap-1">
                    <ShieldCheck className="w-5 h-5 text-black stroke-[2.2]" />
                    <span className="text-[10px] font-bold leading-tight text-black">
                      Be Accountable
                    </span>
                  </div>
                  <div className="px-1 flex flex-col items-center gap-1">
                    <MapPin className="w-5 h-5 text-black stroke-[2.2]" />
                    <span className="text-[10px] font-bold leading-tight text-black">
                      Meet in Public Spaces
                    </span>
                  </div>
                  <div className="px-1 flex flex-col items-center gap-1">
                    <EyeOff className="w-5 h-5 text-black stroke-[2.2]" />
                    <span className="text-[10px] font-bold leading-tight text-black">
                      Unmask Yourself
                    </span>
                  </div>
                  <div className="px-1 flex flex-col items-center gap-1">
                    <UserCheck className="w-5 h-5 text-black stroke-[2.2]" />
                    <span className="text-[10px] font-bold leading-tight text-black">
                      Be Authentic
                    </span>
                  </div>
                  <div className="px-1 flex flex-col items-center gap-1">
                    <Ban className="w-5 h-5 text-black stroke-[2.2]" />
                    <span className="text-[9px] font-bold leading-tight text-black">
                      Zero Tolerance for Harassment
                    </span>
                  </div>
                </div>
              </div>

              <div className="text-center">
                <h1 className="font-marker text-2xl sm:text-3xl uppercase text-black inline-block border-b-2 border-black pb-0.5">
                  TERMS &amp; CONDITIONS
                </h1>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm font-medium text-black/90 leading-relaxed">
                <p>
                  By using Blindsync, you agree to our terms and conditions. You confirm that you are 18+ years old, will use the app responsibly, and will not engage in any form of harassment, hate speech, or harmful behavior. We reserve the right to remove or ban any user who violates these terms.
                </p>
                <p>
                  Your privacy matters to us. Please review our privacy policy for more details on how we collect, use, and protect your data.
                </p>
              </div>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setIsFullLegalModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-[#0052FF] hover:underline cursor-pointer"
                >
                  <Link2 className="w-4 h-4 stroke-[2.5]" />
                  <span>[ Read Full Legal Privacy Policy ]</span>
                </button>
              </div>

              <label
                htmlFor="step4-terms-checkbox"
                className="flex items-start gap-3 px-2 py-1 cursor-pointer"
              >
                <input
                  id="step4-terms-checkbox"
                  type="checkbox"
                  checked={agreedTerms}
                  onChange={(e) => setAgreedTerms(e.target.checked)}
                  className="mt-0.5 w-5 h-5 accent-black border-2 border-black rounded cursor-pointer shrink-0"
                />
                <span className="font-marker text-xs sm:text-sm text-black leading-snug">
                  I agree to the Terms &amp; Conditions and Privacy Policy
                </span>
              </label>

              <button
                type="button"
                onClick={handleStep4Next}
                className="w-full neo-btn-orange rounded-2xl py-3.5 px-5 font-condensed font-black text-2xl uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>NEXT</span>
                <ArrowRight className="w-6 h-6 stroke-[3]" />
              </button>
            </div>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('login');
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                Already have an ID?{' '}
                <span className="font-extrabold underline text-white">Log In</span>
              </button>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 5: 04/04 NO MORE LONELINESS (Matches image_107c88ad.png)    */}
        {/* ================================================================ */}
        {authMode === 'signup' && step === 5 && (
          <>
            <div className="neo-card rounded-[28px] px-5 py-7 sm:px-7 sm:py-8 bg-[#FFF9E6] text-center space-y-6">
              <div className="space-y-2">
                <p className="font-marker text-base sm:text-lg uppercase text-black leading-snug">
                  THANKS FOR SPENDING
                  <br />
                  TIME &amp; SETTING UP
                  <br />
                  YOUR VIBE
                </p>
                <div className="w-40 h-0.5 bg-black mx-auto rounded-full" />
              </div>

              <div className="py-2">
                <h1 className="font-marker text-4xl sm:text-5xl uppercase text-black leading-[1.08] tracking-wide">
                  NO MORE
                  <br />
                  LONELINESS.
                </h1>
              </div>

              <div className="font-marker text-xl sm:text-2xl uppercase text-black leading-snug">
                YOUR{' '}
                <span className="text-[#0052FF] underline decoration-[3px] underline-offset-4">
                  BLINDHOOD
                </span>
                <br />
                IS LIVE NOW.
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void handleStep5Finish()}
                  className="w-full neo-btn-orange rounded-2xl py-3.5 px-4 font-marker text-sm sm:text-base uppercase flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Radio className="w-6 h-6 stroke-[2.5] shrink-0" />
                  <span className="flex-1 text-center leading-tight">
                    {authLoading
                      ? 'LAUNCHING YOUR BLINDHOOD...'
                      : 'START BROADCASTING AND EXPLORE EVENTS'}
                  </span>
                  <ArrowRight className="w-5 h-5 stroke-[2.8] shrink-0" />
                </button>
              </div>
            </div>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFormError(null);
                  setAuthMode('login');
                }}
                className="text-sm sm:text-base font-semibold text-white cursor-pointer"
              >
                Already have an ID?{' '}
                <span className="font-extrabold underline text-white">Log In</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Full 21-Section Legal & Privacy Policy Modal */}
      {isFullLegalModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[84vh] neo-card rounded-[26px] bg-[#FFF9E6] flex flex-col overflow-hidden">
            <div className="p-4 sm:p-5 bg-white border-b-2 border-black flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#0052FF]" />
                <h3 className="font-condensed font-black text-xl uppercase text-black">
                  BlindSync Legal Terms &amp; Privacy Policy
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsFullLegalModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[#FFF9E6] border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5 text-xs sm:text-sm text-black/85">
              {BLINDSYNC_TERMS_SECTIONS.map((sec) => (
                <div
                  key={sec.number}
                  className="p-3.5 rounded-2xl bg-white border-2 border-black space-y-1.5"
                >
                  <h4 className="font-condensed font-black text-base uppercase text-black">
                    {sec.number}. {sec.title}
                  </h4>
                  {sec.paragraphs.map((p, idx) => (
                    <p key={idx} className="leading-relaxed">
                      {p}
                    </p>
                  ))}
                </div>
              ))}
            </div>

            <div className="p-4 bg-white border-t-2 border-black flex justify-end">
              <button
                type="button"
                onClick={() => setIsFullLegalModalOpen(false)}
                className="px-5 py-2 rounded-xl neo-btn-orange font-condensed font-black text-sm uppercase cursor-pointer"
              >
                Close &amp; Return
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
