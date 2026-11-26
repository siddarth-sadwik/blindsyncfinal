import React, { useState, useEffect } from 'react';
import { isSupabaseConfigured, supabase, toDeterministicUuid } from '../supabaseClient';
import { UserProfile } from '../types';
import { triggerHaptic } from '../utils/haptics';

export const ONBOARDING_COMPLETED_KEY = 'blindsync_onboarding_completed';

export function getWalkthroughHandleKey(handle?: string): string {
  const clean = (handle || '').trim().toLowerCase().replace(/^@/, '');
  return clean ? `blindsync_walkthrough_seen_${clean}` : ONBOARDING_COMPLETED_KEY;
}

/**
 * Reference Jetpack Compose implementation for Android (HowItWorksOnboarding.kt)
 * Persists first-time signup walkthrough completion locally via SharedPreferences / DataStore
 * and syncs `has_seen_onboarding = true` to Supabase `public.profiles`.
 */
export const JETPACK_COMPOSE_HOW_IT_WORKS_KT = `package app.blindsync.ui.onboarding

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

object OnboardingLocalStore {
    private const val PREFS_NAME = "blindsync_local_prefs"
    private const val KEY_COMPLETED = "blindsync_onboarding_completed"

    fun hasSeenHowItWorks(context: Context, handle: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val cleanHandle = handle.trim().lowercase().removePrefix("@")
        return prefs.getBoolean(KEY_COMPLETED, false) ||
            (cleanHandle.isNotEmpty() && prefs.getBoolean("seen_\$cleanHandle", false))
    }

    fun markHowItWorksCompleted(context: Context, handle: String) {
        val cleanHandle = handle.trim().lowercase().removePrefix("@")
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_COMPLETED, true)
            .apply {
                if (cleanHandle.isNotEmpty()) putBoolean("seen_\$cleanHandle", true)
            }
            .apply()
    }
}

@Composable
fun HowItWorksWalkthroughScreen(
    userHandle: String,
    isFirstTimeSignup: Boolean,
    context: Context,
    onFinished: () -> Unit
) {
    // Only show to first-time sign-up users right after "No More Loneliness" screen
    if (!isFirstTimeSignup || OnboardingLocalStore.hasSeenHowItWorks(context, userHandle)) {
        LaunchedEffect(Unit) { onFinished() }
        return
    }

    val pagerState = rememberPagerState(pageCount = { 3 })
    val scope = rememberCoroutineScope()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0052FF))
            .padding(20.dp),
        contentAlignment = Alignment.Center
    ) {
        HorizontalPager(state = pagerState) { page ->
            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .then(if (page == 2) Modifier.rotate(-1.2f) else Modifier),
                shape = RoundedCornerShape(26.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF9E6)),
                border = BorderStroke(3.5.dp, Color.Black)
            ) {
                Column(
                    modifier = Modifier.padding(22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = "HOW IT WORKS",
                        fontSize = if (page == 2) 18.sp else 28.sp,
                        fontWeight = FontWeight.Black,
                        color = Color.Black
                    )
                    Spacer(Modifier.height(14.dp))
                    when (page) {
                        0 -> {
                            Text("SPOT OR DROP\\nPLANS NEARBY", fontSize = 24.sp, fontWeight = FontWeight.Black, textAlign = TextAlign.Center)
                            Spacer(Modifier.height(12.dp))
                            Text("Browse live plans in the explore feed or tap + Broadcast to drop your own plan nearby", textAlign = TextAlign.Center)
                        }
                        1 -> {
                            Text("PING, ACCEPT &\\nHEAD OUT!", fontSize = 24.sp, fontWeight = FontWeight.Black, textAlign = TextAlign.Center)
                            Spacer(Modifier.height(12.dp))
                            Text("Request to join or accept pings, lock down coordinates in quick chat, and meet in the real world", textAlign = TextAlign.Center)
                        }
                        2 -> {
                            Text("3.\\nBLINDHUB:\\nMULTIPLE MEETS,\\nZERO PEEKING!", fontSize = 24.sp, fontWeight = FontWeight.Black, textAlign = TextAlign.Center)
                            Spacer(Modifier.height(12.dp))
                            Text("Curated off-day drops: Blind Dates, Blind Online Meets, and BlindSynced Sneak Outs", textAlign = TextAlign.Center)
                        }
                    }
                    Spacer(Modifier.height(18.dp))
                    Button(
                        onClick = {
                            if (page < 2) {
                                scope.launch { pagerState.animateScrollToPage(page + 1) }
                            } else {
                                OnboardingLocalStore.markHowItWorksCompleted(context, userHandle)
                                onFinished()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFFF5500)),
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(3.dp, Color.Black),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = if (page < 2) "NEXT ->" else "GOT IT, LET'S GO!",
                            color = Color.Black,
                            fontWeight = FontWeight.Black
                        )
                    }
                }
            }
        }
    }
}
`;

interface OnboardingModalProps {
  user: UserProfile;
  isOpen: boolean;
  forceOpen?: boolean;
  onComplete: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  user,
  isOpen,
  forceOpen = false,
  onComplete,
}) => {
  const [step, setStep] = useState<number>(1);
  const [checkingDb, setCheckingDb] = useState<boolean>(true);
  const [shouldRender, setShouldRender] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) {
      setShouldRender(false);
      return;
    }

    if (forceOpen) {
      setStep(1);
      setCheckingDb(false);
      setShouldRender(true);
      return;
    }

    if (user.hasSeenOnboarding === true) {
      onComplete();
      return;
    }

    // Database Check (public.profiles.has_seen_onboarding)
    let cancelled = false;
    const verifyDatabaseOnboardingState = async () => {
      if (!isSupabaseConfigured) {
        if (!cancelled) {
          setStep(1);
          setCheckingDb(false);
          setShouldRender(true);
        }
        return;
      }

      try {
        const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
        const candidateId = toDeterministicUuid(cleanHandle || user.id);

        const { data } = await supabase
          .from('profiles')
          .select('*')
          .or(`id.eq.${candidateId},handle.eq.${cleanHandle}`)
          .limit(1)
          .maybeSingle();

        if (cancelled) return;

        const rowRecord = data as Record<string, unknown> | null;
        if (rowRecord && rowRecord.has_seen_onboarding === true) {
          onComplete();
          return;
        }
      } catch {
        // Proceed to show walkthrough modal
      }

      if (!cancelled) {
        setStep(1);
        setCheckingDb(false);
        setShouldRender(true);
      }
    };

    void verifyDatabaseOnboardingState();

    return () => {
      cancelled = true;
    };
  }, [isOpen, forceOpen, user.id, user.handle, user.hasSeenOnboarding, onComplete]);

  if (!isOpen || checkingDb || !shouldRender) {
    return null;
  }

  const handleNext = () => {
    triggerHaptic('medium');
    if (step < 3) {
      setStep((s) => s + 1);
    }
  };

  const handleBack = () => {
    triggerHaptic('light');
    if (step > 1) {
      setStep((s) => s - 1);
    }
  };

  const handleFinish = async () => {
    triggerHaptic('success');
    setShouldRender(false);
    onComplete();

    // Asynchronous update in Supabase `public.profiles`
    if (isSupabaseConfigured) {
      try {
        const { data: authData } = await supabase.auth
          .getUser()
          .catch(() => ({ data: { user: null } }));
        const supabaseUser = authData?.user;
        if (supabaseUser) {
          await supabase
            .from('profiles')
            .update({ has_seen_onboarding: true })
            .eq('id', supabaseUser.id);
        } else {
          const cleanHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
          const candidateId = toDeterministicUuid(cleanHandle || user.id);
          await supabase
            .from('profiles')
            .update({ has_seen_onboarding: true })
            .eq('id', candidateId);
        }
      } catch {
        // ignore async update errors
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="How BlindSync Works Walkthrough"
      className="fixed inset-0 z-[80] bg-[#0052FF] flex items-center justify-center p-4 overflow-y-auto select-none"
    >
      {/* Topographic / Wave Contour Lines Backdrop */}
      <svg
        className="pointer-events-none fixed inset-0 w-full h-full opacity-30"
        viewBox="0 0 800 1200"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M-100 120 C 120 40, 320 220, 560 110 C 700 45, 820 150, 920 90"
          stroke="#38BDF8"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path
          d="M-80 185 C 140 95, 350 270, 590 165 C 730 100, 840 200, 940 140"
          stroke="#38BDF8"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M580 140 C 600 115, 615 160, 635 130 C 655 100, 670 155, 695 125 C 715 105, 730 145, 750 120"
          stroke="#7DD3FC"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M-120 460 C 80 340, 290 540, 520 420 C 680 335, 790 480, 950 390"
          stroke="#38BDF8"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M-90 790 C 150 690, 340 880, 580 760 C 740 680, 840 810, 960 730"
          stroke="#38BDF8"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M-100 1040 C 140 940, 380 1120, 620 1000 C 760 930, 850 1060, 960 990"
          stroke="#38BDF8"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path
          d="M380 1080 C 395 1055, 415 1095, 430 1065 C 445 1035, 465 1080, 485 1050"
          stroke="#7DD3FC"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {/* ==================================================================== */}
      {/* SLIDES 1 & 2 LAYOUT (Matches Reference Screenshots 1 & 2)            */}
      {/* ==================================================================== */}
      {step < 3 ? (
        <div className="relative z-10 w-full max-w-[360px] bg-[#FFF9E6] border-[3.5px] border-black shadow-[8px_8px_0_#000] rounded-[26px] px-4 pt-4 pb-6 text-black flex flex-col justify-between">
          {/* Playful Top Doodles Row + Centered Bold HOW IT WORKS Header */}
          <div className="space-y-1">
            <svg
              className="w-full h-9 text-black"
              viewBox="0 0 320 38"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Left 5-Point Star */}
              <path
                d="M22 6 L25 14 L34 14 L27 19 L29 28 L22 22 L15 28 L17 19 L10 14 L19 14 Z"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <circle cx="52" cy="8" r="3" stroke="#000" strokeWidth="2" />
              {/* Left Curved Arrow */}
              <path
                d="M54 22 C 68 16, 84 18, 96 29"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M90 29 L97 30 L95 22"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Center X & Up Arrow */}
              <path
                d="M126 14 L133 21 M133 14 L126 21"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M158 24 L158 7 M153 12 L158 6 L163 12"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="188" cy="12" r="3.5" stroke="#000" strokeWidth="2.2" />
              <circle cx="176" cy="23" r="1.8" fill="#000" />
              {/* Right Curved Arrow */}
              <path
                d="M254 12 C 238 12, 224 18, 214 28"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M214 21 L213 29 L221 28"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="246" cy="28" r="2" fill="#000" />
              {/* Right 4-Point Sparkle */}
              <path
                d="M292 5 L295 13 L303 16 L295 19 L292 27 L289 19 L281 16 L289 13 Z"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            </svg>

            <h1 className="font-condensed font-black text-[34px] sm:text-[38px] leading-none tracking-tight uppercase text-center text-black pb-1">
              HOW IT WORKS
            </h1>
          </div>

          {/* Inner Framed Box */}
          <div className="my-3 bg-[#FFF9E6] border-[2.5px] border-black rounded-2xl px-4 py-5 text-center space-y-3">
            {step === 1 && (
              <>
                <h2 className="font-condensed font-black text-[26px] sm:text-[28px] uppercase leading-[1.08] tracking-tight text-black">
                  SPOT OR DROP
                  <br />
                  PLANS NEARBY
                </h2>

                {/* Megaphone + Sound Waves Illustration */}
                <div className="py-1 flex items-center justify-center">
                  <svg
                    className="w-52 h-40"
                    viewBox="0 0 220 160"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    {/* Sound Wave Arcs Left */}
                    <path
                      d="M44 42 C 24 66, 24 102, 44 126"
                      stroke="#38BDF8"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M41 40 C 21 64, 21 100, 41 124"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M64 54 C 50 70, 50 96, 64 112"
                      stroke="#38BDF8"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M61 52 C 47 68, 47 94, 61 110"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />

                    {/* Sound Wave Arcs Right */}
                    <path
                      d="M156 40 C 176 64, 176 102, 156 126"
                      stroke="#38BDF8"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M153 38 C 173 62, 173 100, 153 124"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M174 26 C 200 58, 200 108, 174 140"
                      stroke="#38BDF8"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M171 24 C 197 56, 197 106, 171 138"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />

                    {/* Orange Dot Accent */}
                    <circle
                      cx="84"
                      cy="48"
                      r="6.5"
                      fill="#FF5500"
                      stroke="#000"
                      strokeWidth="2.5"
                    />

                    {/* Megaphone Handle */}
                    <path
                      d="M84 104 L94 136 C96 140, 105 138, 103 132 L96 102 Z"
                      fill="#FFFFFF"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinejoin="round"
                    />
                    {/* Megaphone Back Cap */}
                    <path
                      d="M60 92 C56 94, 60 110, 66 108 L74 106 L68 90 Z"
                      fill="#FF5500"
                      stroke="#000"
                      strokeWidth="3"
                    />
                    {/* Megaphone Blue Grip */}
                    <path
                      d="M68 88 L86 80 L94 106 L74 110 Z"
                      fill="#0052FF"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinejoin="round"
                    />
                    {/* Megaphone Cone */}
                    <path
                      d="M86 80 L128 44 L142 106 L94 106 Z"
                      fill="#F8FAFC"
                      stroke="#000"
                      strokeWidth="3.2"
                      strokeLinejoin="round"
                    />
                    {/* Megaphone Mouth Rim */}
                    <ellipse
                      cx="135"
                      cy="75"
                      rx="11"
                      ry="31"
                      transform="rotate(-14 135 75)"
                      fill="#38BDF8"
                      stroke="#000"
                      strokeWidth="3.2"
                    />
                    <ellipse
                      cx="133"
                      cy="76"
                      rx="6"
                      ry="14"
                      transform="rotate(-14 133 76)"
                      fill="#FF5500"
                      stroke="#000"
                      strokeWidth="2.8"
                    />

                    {/* Location Pin Accent */}
                    <path
                      d="M158 118 C158 110, 172 110, 172 118 C172 125, 165 134, 165 134 C165 134, 158 125, 158 118 Z"
                      fill="#FB923C"
                      stroke="#000"
                      strokeWidth="2.5"
                    />
                    <circle cx="165" cy="118" r="2.2" fill="#FFF" stroke="#000" strokeWidth="1.5" />
                  </svg>
                </div>

                <p className="text-[15px] sm:text-base font-bold text-black leading-snug px-1">
                  Browse live plans in the explore feed or tap + Broadcast to drop your own plan nearby
                </p>
              </>
            )}

            {step === 2 && (
              <>
                <h2 className="font-condensed font-black text-[26px] sm:text-[28px] uppercase leading-[1.08] tracking-tight text-black">
                  PING, ACCEPT &amp;
                  <br />
                  HEAD OUT!
                </h2>

                {/* Chat Bubbles + Avatars + Infinity Knot Illustration */}
                <div className="py-1 flex items-center justify-center">
                  <svg
                    className="w-56 h-40"
                    viewBox="0 0 240 175"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    {/* Top-Right Squiggle */}
                    <path
                      d="M148 16 C 156 6, 162 24, 172 12 C 180 2, 184 22, 194 14"
                      stroke="#38BDF8"
                      strokeWidth="4.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M148 16 C 156 6, 162 24, 172 12 C 180 2, 184 22, 194 14"
                      stroke="#000"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Blue Chat Bubble (Left) */}
                    <rect
                      x="44"
                      y="12"
                      width="82"
                      height="46"
                      rx="12"
                      fill="#38BDF8"
                      stroke="#000"
                      strokeWidth="3"
                    />
                    <path
                      d="M68 58 L64 72 L80 58"
                      fill="#38BDF8"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinejoin="round"
                    />
                    <line
                      x1="58"
                      y1="27"
                      x2="108"
                      y2="27"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                    <line
                      x1="58"
                      y1="39"
                      x2="94"
                      y2="39"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />

                    {/* Orange Chat Bubble (Right) */}
                    <rect
                      x="104"
                      y="38"
                      width="84"
                      height="46"
                      rx="12"
                      fill="#FB923C"
                      stroke="#000"
                      strokeWidth="3"
                    />
                    <path
                      d="M144 84 L154 98 L156 84"
                      fill="#FB923C"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinejoin="round"
                    />
                    <line
                      x1="118"
                      y1="53"
                      x2="170"
                      y2="53"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                    <line
                      x1="118"
                      y1="65"
                      x2="158"
                      y2="65"
                      stroke="#000"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />

                    {/* Left & Right Curly Loop Arrows */}
                    <path
                      d="M28 54 C 18 66, 36 74, 24 88"
                      stroke="#000"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M204 56 C 216 68, 198 78, 210 92"
                      stroke="#000"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M204 90 L211 94 L214 86"
                      stroke="#000"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Left Blue User Avatar Circle */}
                    <circle
                      cx="62"
                      cy="128"
                      r="28"
                      fill="#38BDF8"
                      stroke="#000"
                      strokeWidth="3.2"
                    />
                    <circle
                      cx="62"
                      cy="120"
                      r="10"
                      fill="#0052FF"
                      stroke="#000"
                      strokeWidth="2.8"
                    />
                    <path
                      d="M42 148 C45 135, 79 135, 82 148"
                      fill="#0052FF"
                      stroke="#000"
                      strokeWidth="2.8"
                    />

                    {/* Right Orange User Avatar Circle */}
                    <circle
                      cx="178"
                      cy="128"
                      r="28"
                      fill="#FB923C"
                      stroke="#000"
                      strokeWidth="3.2"
                    />
                    <circle
                      cx="178"
                      cy="120"
                      r="10"
                      fill="#FF5500"
                      stroke="#000"
                      strokeWidth="2.8"
                    />
                    <path
                      d="M158 148 C161 135, 195 135, 198 148"
                      fill="#FF5500"
                      stroke="#000"
                      strokeWidth="2.8"
                    />

                    {/* Center BlindSync Infinity Loop */}
                    <path
                      d="M102 142 C92 132, 92 118, 104 118 C114 118, 126 142, 136 142 C146 142, 146 128, 136 120 C126 112, 112 142, 102 142 Z"
                      stroke="#FF5500"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M102 142 C92 132, 92 118, 104 118 C114 118, 126 142, 136 142 C146 142, 146 128, 136 120 C126 112, 112 142, 102 142 Z"
                      stroke="#000"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>

                <p className="text-[15px] sm:text-base font-bold text-black leading-snug px-1">
                  Request to join or accept pings, lock down coordinates in quick chat, and meet in the real world
                </p>
              </>
            )}
          </div>

          {/* Action Buttons */}
          {step === 1 && (
            <button
              type="button"
              onClick={handleNext}
              className="w-full py-3.5 px-5 rounded-xl bg-[#FF5500] text-black font-condensed font-black text-2xl uppercase tracking-wide border-[3px] border-black shadow-[4px_4px_0_#000] active:translate-x-0.5 active:translate-y-0.5 transition-transform cursor-pointer"
            >
              NEXT &rarr;
            </button>
          )}

          {step === 2 && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleBack}
                className="w-full py-3.5 px-4 rounded-xl bg-[#FFF9E6] text-black font-condensed font-black text-2xl uppercase tracking-wide border-[3px] border-black shadow-[4px_4px_0_#000] active:translate-x-0.5 active:translate-y-0.5 transition-transform cursor-pointer"
              >
                BACK
              </button>
              <button
                type="button"
                onClick={handleNext}
                className="w-full py-3.5 px-4 rounded-xl bg-[#FF5500] text-black font-condensed font-black text-2xl uppercase tracking-wide border-[3px] border-black shadow-[4px_4px_0_#000] active:translate-x-0.5 active:translate-y-0.5 transition-transform cursor-pointer"
              >
                NEXT &rarr;
              </button>
            </div>
          )}

          {/* Bottom Centered Step Dots on Outer Card Border */}
          <div className="flex items-center justify-center gap-2.5 pt-3 -mb-3">
            {[1, 2, 3].map((dotStep) => {
              const isActive = step === dotStep;
              return (
                <button
                  key={dotStep}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setStep(dotStep);
                  }}
                  aria-label={`Go to slide ${dotStep}`}
                  className={`w-3.5 h-3.5 rounded-full border-2 border-black transition-colors cursor-pointer ${
                    isActive ? 'bg-[#FF5500]' : 'bg-[#FFF9E6]'
                  }`}
                />
              );
            })}
          </div>
        </div>
      ) : (
        /* ================================================================== */
        /* SLIDE 3 LAYOUT (Matches Reference Screenshot 3 with Tilted Card)   */
        /* ================================================================== */
        <div className="relative z-10 w-full max-w-[360px] bg-[#FFF9E6] border-[3.5px] border-black shadow-[8px_8px_0_#000] rounded-[26px] p-5 sm:p-6 text-black flex flex-col justify-between -rotate-1">
          {/* Top Doodles + Compact HOW IT WORKS Header */}
          <div className="relative flex items-center justify-between">
            {/* Left Stars & Swoop Arrow */}
            <svg
              className="w-20 h-12 text-black shrink-0"
              viewBox="0 0 90 50"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M18 8 L21 16 L30 16 L23 21 L25 30 L18 24 L11 30 L13 21 L6 16 L15 16 Z"
                stroke="#000"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M52 4 L54 10 L60 10 L55 14 L57 20 L52 16 L47 20 L49 14 L44 10 L50 10 Z"
                stroke="#000"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="M18 44 C 24 30, 44 26, 62 24"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M55 19 L63 24 L56 30"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>

            <span className="font-condensed font-black text-lg sm:text-xl uppercase tracking-tight text-black">
              HOW IT WORKS
            </span>

            {/* Right Sparkles & Cross */}
            <svg
              className="w-20 h-12 text-black shrink-0"
              viewBox="0 0 90 50"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <circle cx="20" cy="10" r="3" stroke="#000" strokeWidth="2" />
              <path
                d="M54 6 L54 14 M50 10 L58 10"
                stroke="#000"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M24 32 L32 40 M32 32 L24 40"
                stroke="#000"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="48" cy="24" r="2.5" stroke="#000" strokeWidth="1.8" />
              <circle cx="72" cy="24" r="2.5" fill="#000" />
            </svg>
          </div>

          {/* Slide 3 Headline */}
          <div className="text-center mt-1 space-y-1">
            <div className="font-condensed font-black text-2xl sm:text-3xl leading-none text-black">
              3.
            </div>
            <h2 className="font-condensed font-black text-[28px] sm:text-[31px] uppercase leading-[1.06] tracking-tight text-black">
              BLINDHUB:
              <br />
              MULTIPLE MEETS,
              <br />
              ZERO PEEKING!
            </h2>
          </div>

          {/* Mystery Calendar, Clock & Rainbow Ribbon Badge Illustration */}
          <div className="py-3 flex items-center justify-center">
            <svg
              className="w-56 h-44"
              viewBox="0 0 240 175"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Clock (Top Right) */}
              <circle cx="154" cy="54" r="32" fill="#FDBA74" stroke="#000" strokeWidth="3.2" />
              <circle cx="154" cy="54" r="24" fill="#FFFFFF" stroke="#000" strokeWidth="2.5" />
              <path
                d="M154 38 L154 54 L166 60"
                stroke="#000"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Calendar Card (Left/Center) */}
              <rect
                x="46"
                y="44"
                width="92"
                height="82"
                rx="10"
                fill="#FFFFFF"
                stroke="#000"
                strokeWidth="3.2"
              />
              <path
                d="M46 54 C46 48, 50 44, 56 44 L128 44 C134 44, 138 48, 138 54 L138 66 L46 66 Z"
                fill="#FF5500"
                stroke="#000"
                strokeWidth="3.2"
              />
              {/* Calendar Rings */}
              <rect
                x="64"
                y="36"
                width="8"
                height="16"
                rx="4"
                fill="#FFF"
                stroke="#000"
                strokeWidth="2.8"
              />
              <rect
                x="112"
                y="36"
                width="8"
                height="16"
                rx="4"
                fill="#FFF"
                stroke="#000"
                strokeWidth="2.8"
              />
              {/* Calendar Grid Lines */}
              <line x1="58" y1="82" x2="126" y2="82" stroke="#000" strokeWidth="2" />
              <line x1="58" y1="98" x2="126" y2="98" stroke="#000" strokeWidth="2" />
              <line x1="58" y1="112" x2="126" y2="112" stroke="#000" strokeWidth="2" />
              <line x1="78" y1="70" x2="78" y2="118" stroke="#000" strokeWidth="2" />
              <line x1="98" y1="70" x2="98" y2="118" stroke="#000" strokeWidth="2" />
              <line x1="114" y1="70" x2="114" y2="118" stroke="#000" strokeWidth="2" />
              <rect x="79" y="83" width="18" height="14" fill="#7DD3FC" />

              {/* Ribbon Badge (Bottom Right) */}
              <path
                d="M142 130 L134 158 L146 152 L152 162 L158 132"
                fill="#FF5500"
                stroke="#000"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <path
                d="M168 130 L178 158 L166 152 L160 162 L154 132"
                fill="#38BDF8"
                stroke="#000"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <circle cx="156" cy="112" r="27" fill="#A855F7" stroke="#000" strokeWidth="3.2" />
              <circle cx="156" cy="112" r="20" fill="#FDE047" stroke="#000" strokeWidth="2.5" />
              {/* Infinity Symbol Inside Badge */}
              <path
                d="M144 112 C144 105, 152 105, 156 112 C160 119, 168 119, 168 112 C168 105, 160 105, 156 112 C152 119, 144 119, 144 112 Z"
                stroke="#000"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <p className="text-[15px] sm:text-base font-bold text-black text-center leading-snug px-2">
            Curated off-day drops: Blind Dates, Blind Online Meets, and BlindSynced Sneak Outs
          </p>

          {/* 3 Dots Above Final Button (Matches Reference Screenshot 3) */}
          <div className="flex items-center justify-center gap-2.5 py-4">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setStep(1);
              }}
              aria-label="Go to slide 1"
              className="w-3 h-3 rounded-full bg-black/80 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setStep(2);
              }}
              aria-label="Go to slide 2"
              className="w-3 h-3 rounded-full bg-black/80 cursor-pointer"
            />
            <button
              type="button"
              aria-label="Current slide 3"
              className="w-4 h-4 rounded-full bg-[#FF5500] cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={handleFinish}
            className="w-full py-3.5 px-5 rounded-xl bg-[#FF5500] text-black font-condensed font-black text-2xl uppercase tracking-wide border-[3px] border-black shadow-[4px_4px_0_#000] active:translate-x-0.5 active:translate-y-0.5 transition-transform cursor-pointer"
          >
            GOT IT, LET&apos;S GO!
          </button>
        </div>
      )}
    </div>
  );
};
