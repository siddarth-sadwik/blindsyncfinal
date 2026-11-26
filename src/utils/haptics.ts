/**
 * Tactile & Proximity Haptic Feedback Manager (Capacitor Haptics + Web Fallback).
 * Triggers intensity-varied vibrations via @capacitor/haptics on native Android/iOS
 * (strictly gated by Capacitor.isNativePlatform()) with navigator.vibrate + Web Audio
 * tactile fallback on browsers.
 */

import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'success' | 'error';

export type ProximityHapticEvent =
  | 'hot_5km_entry' // Entered <= 5km 'hot' radius of a broadcast or new broadcast dropped within 5km
  | 'proximity_shift' // Proximity status updated within 5–10km mid-range tier
  | 'outer_zone'; // > 10km outer radius

let sharedAudioCtx: AudioContext | null = null;
const seenHotBroadcastIds = new Set<string>();
let hasInitializedHotBaseline = false;
let lastProximityHapticAt = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playTactileAudioPulse(freqHz: number, durationSec = 0.018, gainLevel = 0.035): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + durationSec);

    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.002);
  } catch {
    // Ignore audio context restrictions
  }
}

export function triggerHaptic(style: HapticStyle = 'light'): void {
  if (typeof window === 'undefined') return;

  // 1. Native Capacitor Haptics (Android / iOS)
  if (Capacitor.isNativePlatform()) {
    void (async () => {
      try {
        switch (style) {
          case 'light':
            await Haptics.impact({ style: ImpactStyle.Light });
            break;
          case 'medium':
            await Haptics.impact({ style: ImpactStyle.Medium });
            break;
          case 'heavy':
            await Haptics.impact({ style: ImpactStyle.Heavy });
            break;
          case 'success':
            await Haptics.notification({ type: NotificationType.Success });
            break;
          case 'error':
            await Haptics.notification({ type: NotificationType.Error });
            break;
        }
      } catch {
        // Silent fallback
      }
    })();
    return;
  }

  // 2. Web / Mobile Browser Vibration API Fallback
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      switch (style) {
        case 'light':
          navigator.vibrate(12);
          break;
        case 'medium':
          navigator.vibrate(22);
          break;
        case 'heavy':
          navigator.vibrate(35);
          break;
        case 'success':
          navigator.vibrate([14, 40, 22]);
          break;
        case 'error':
          navigator.vibrate([30, 45, 30]);
          break;
      }
    }
  } catch {
    // Ignore if blocked by browser policy
  }

  // 3. Subtle Physical Tactile Thud
  const freqMap: Record<HapticStyle, number> = {
    light: 145,
    medium: 120,
    heavy: 95,
    success: 185,
    error: 85,
  };
  playTactileAudioPulse(freqMap[style]);
}

/**
 * Triggers intensity-varied Capacitor Haptics vibrations for proximity status updates
 * and entering the 5km 'hot' radius of a broadcast.
 */
export function triggerProximityStatusHaptic(
  event: ProximityHapticEvent,
  distanceKm?: number
): void {
  if (typeof window === 'undefined') return;

  const now = Date.now();
  // Throttle rapid proximity haptics to prevent overlapping vibration bursts
  if (now - lastProximityHapticAt < 350) {
    return;
  }
  lastProximityHapticAt = now;

  // Intensity scaling based on closeness inside the 5km hot zone (0.5km = strongest, 5.0km = moderate)
  const closenessIntensity =
    typeof distanceKm === 'number'
      ? Math.max(0.25, Math.min(1, (5.5 - Math.min(5.5, distanceKm)) / 5.0))
      : 0.85;

  if (Capacitor.isNativePlatform()) {
    void (async () => {
      try {
        if (event === 'hot_5km_entry') {
          // Double-pulse native haptic signature when entering the 5km 'hot' radius
          await Haptics.impact({
            style: closenessIntensity >= 0.65 ? ImpactStyle.Heavy : ImpactStyle.Medium,
          });
          setTimeout(() => {
            void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
          }, 95);
        } else if (event === 'proximity_shift') {
          await Haptics.impact({ style: ImpactStyle.Medium });
        } else {
          await Haptics.impact({ style: ImpactStyle.Light });
        }
      } catch {
        // Silent native fallback
      }
    })();
    return;
  }

  // Web fallback with intensity-scaled vibration patterns
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (event === 'hot_5km_entry') {
        const primaryMs = Math.round(22 + closenessIntensity * 24);
        navigator.vibrate([primaryMs, 35, primaryMs + 10]);
      } else if (event === 'proximity_shift') {
        navigator.vibrate([18, 30, 18]);
      } else {
        navigator.vibrate(12);
      }
    }
  } catch {
    // Ignore browser policy block
  }

  if (event === 'hot_5km_entry') {
    playTactileAudioPulse(175, 0.024, 0.045);
  } else if (event === 'proximity_shift') {
    playTactileAudioPulse(135, 0.018, 0.035);
  } else {
    playTactileAudioPulse(115, 0.014, 0.025);
  }
}

/**
 * Evaluates a ranked list of broadcasts and fires the appropriate intensity-varied
 * haptic feedback when:
 * - A user enters the 5km 'hot' radius of a broadcast (or a new <= 5km broadcast appears)
 * - The user's location / proximity status shifts
 */
export function evaluateProximityHapticsForFeed(
  rankedBroadcasts: ReadonlyArray<{ id: string; distanceKm: number; completed?: boolean }>,
  options?: { forceLocationShift?: boolean }
): void {
  const activeHotBroadcasts = rankedBroadcasts.filter(
    (b) => !b.completed && typeof b.distanceKm === 'number' && b.distanceKm <= 5.0
  );

  const newlyEnteredHot = activeHotBroadcasts.filter((b) => !seenHotBroadcastIds.has(b.id));

  for (const b of activeHotBroadcasts) {
    seenHotBroadcastIds.add(b.id);
  }

  if (!hasInitializedHotBaseline) {
    hasInitializedHotBaseline = true;
    if (activeHotBroadcasts.length > 0 && options?.forceLocationShift) {
      const closestKm = Math.min(...activeHotBroadcasts.map((b) => b.distanceKm));
      triggerProximityStatusHaptic('hot_5km_entry', closestKm);
    }
    return;
  }

  if (newlyEnteredHot.length > 0) {
    const closestNewKm = Math.min(...newlyEnteredHot.map((b) => b.distanceKm));
    triggerProximityStatusHaptic('hot_5km_entry', closestNewKm);
    return;
  }

  if (options?.forceLocationShift) {
    if (activeHotBroadcasts.length > 0) {
      const closestKm = Math.min(...activeHotBroadcasts.map((b) => b.distanceKm));
      triggerProximityStatusHaptic('hot_5km_entry', closestKm);
    } else if (rankedBroadcasts.some((b) => !b.completed && b.distanceKm <= 10.0)) {
      triggerProximityStatusHaptic('proximity_shift', 7.5);
    } else {
      triggerProximityStatusHaptic('outer_zone', 15.0);
    }
  }
}
