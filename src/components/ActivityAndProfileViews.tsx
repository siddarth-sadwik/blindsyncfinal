import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Coins,
  ShieldCheck,
  Star,
  CalendarCheck,
  MessageSquare,
  CheckCircle2,
  Sparkles,
  Award,
  MapPin,
  LogOut,
  Edit3,
  Bell,
  BellOff,
  Clock,
  Timer,
  ExternalLink,
  X,
  Check,
  Settings,
  FileText,
  Plus,
  Headset,
  Send,
  Trash2,
  AlertTriangle,
  Search,
  UserPlus,
  UserCheck,
  Users,
  Info,
  ArrowLeft,
} from 'lucide-react';
import { BroadcastItem, SocialPersonProfile, UserProfile } from '../types';
import { INDIAN_STATES_AND_CITIES } from '../data/indianLocations';
import { BLINDSYNC_TERMS_SECTIONS } from '../data/termsAndConditionsData';
import { triggerHaptic } from '../utils/haptics';
import {
  confirmIncomingFollowRequestInSupabase,
  deleteIncomingFollowRequestInSupabase,
  fetchSocialPeopleDirectory,
  getOrCreateConversationInSupabase,
  subscribeToSocialAndMessagesRealtime,
  toDeterministicUuid,
  upsertFollowEdgeInSupabase,
} from '../supabaseClient';
import { RelationshipActionBar } from '../utils/useRelationship';

interface ActivityViewProps {
  user: UserProfile;
  broadcasts: BroadcastItem[];
  onOpenChat: (roomId: string) => void;
  onSubmitReview: (broadcastId: string, rating: number, feedback: string) => Promise<void>;
}

const twoDigitFormatter = new Intl.NumberFormat('en-IN', {
  minimumIntegerDigits: 2,
  useGrouping: false,
});

const dayUnitFormatter = new Intl.NumberFormat('en-IN', {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'short',
});

const hourUnitFormatter = new Intl.NumberFormat('en-IN', {
  style: 'unit',
  unit: 'hour',
  unitDisplay: 'short',
});

const minuteUnitFormatter = new Intl.NumberFormat('en-IN', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'short',
});

export interface TimestampResolutionDiagnostic {
  broadcastId: string;
  title: string;
  rawTargetTimestamp: number | undefined;
  scheduledTimeLabel: string;
  resolvedTargetMs: number;
  resolvedTargetIso: string;
  source: 'targetTimestamp' | 'scheduledTime_parsed' | 'fallback_window';
  fallbackUsed: boolean;
  reason: string;
}

/**
 * Resolves a broadcast's scheduled meeting timestamp with full diagnostic tracking
 * and automatic fallback repair when `targetTimestamp` is missing, NaN, or stale (in the past).
 */
export function resolveTargetTimestampWithDiagnostics(
  plan: BroadcastItem,
  referenceNowMs: number = Date.now()
): TimestampResolutionDiagnostic {
  const rawTs =
    typeof plan.targetTimestamp === 'number' && Number.isFinite(plan.targetTimestamp)
      ? plan.targetTimestamp
      : undefined;
  const label = (plan.scheduledTime || '').trim();

  // 1. Valid numeric timestamp already present on the broadcast
  if (rawTs && rawTs > 0) {
    return {
      broadcastId: plan.id,
      title: plan.title,
      rawTargetTimestamp: rawTs,
      scheduledTimeLabel: label || 'Unlabeled',
      resolvedTargetMs: rawTs,
      resolvedTargetIso: new Date(rawTs).toISOString(),
      source: 'targetTimestamp',
      fallbackUsed: false,
      reason:
        rawTs > referenceNowMs
          ? 'Valid future targetTimestamp present on broadcast'
          : 'Past targetTimestamp preserved for accurate expiration & 4-hour cleanup tracking',
    };
  }

  // 2. Try parsing explicit clock time from `scheduledTime` (e.g. "Tonight, 7:30 PM", "TODAY, 6:30 PM")
  const timeMatch = label.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (timeMatch) {
    let hours = parseInt(timeMatch[1], 10);
    const minutes = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridiem = timeMatch[3].toLowerCase();
    if (meridiem === 'pm' && hours < 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;

    const candidateDate = new Date(referenceNowMs);
    candidateDate.setHours(hours, minutes, 0, 0);

    const lowerLabel = label.toLowerCase();
    if (lowerLabel.includes('tomorrow')) {
      candidateDate.setDate(candidateDate.getDate() + 1);
    }

    // If the parsed clock time today has already passed, roll forward to the next window
    while (candidateDate.getTime() <= referenceNowMs) {
      candidateDate.setTime(candidateDate.getTime() + 12 * 3600 * 1000);
    }

    const parsedMs = candidateDate.getTime();
    return {
      broadcastId: plan.id,
      title: plan.title,
      rawTargetTimestamp: rawTs,
      scheduledTimeLabel: label,
      resolvedTargetMs: parsedMs,
      resolvedTargetIso: new Date(parsedMs).toISOString(),
      source: 'scheduledTime_parsed',
      fallbackUsed: true,
      reason: rawTs
        ? `Raw targetTimestamp (${rawTs}) was in the past; repaired from scheduledTime "${label}"`
        : `Missing targetTimestamp; parsed clock time from scheduledTime "${label}"`,
    };
  }

  // 3. Deterministic fallback window anchored to the current hour + broadcast ID hash
  // so the timer ticks down smoothly every second without resetting on re-render
  const lower = label.toLowerCase();
  let offsetSeconds = (2 * 3600) + (45 * 60);
  if (lower.includes('tonight')) {
    offsetSeconds = (3 * 3600) + (30 * 60);
  } else if (lower.includes('today')) {
    offsetSeconds = (2 * 3600) + (15 * 60);
  } else if (lower.includes('tomorrow') || lower.includes('weekend')) {
    offsetSeconds = (14 * 3600) + (20 * 60);
  }

  const anchorHourMs = Math.floor(referenceNowMs / (3600 * 1000)) * (3600 * 1000);
  let fallbackMs = anchorHourMs + offsetSeconds * 1000;
  if (fallbackMs <= referenceNowMs) {
    fallbackMs = referenceNowMs + offsetSeconds * 1000;
  }

  return {
    broadcastId: plan.id,
    title: plan.title,
    rawTargetTimestamp: rawTs,
    scheduledTimeLabel: label || 'Today (Default Fallback)',
    resolvedTargetMs: fallbackMs,
    resolvedTargetIso: new Date(fallbackMs).toISOString(),
    source: 'fallback_window',
    fallbackUsed: true,
    reason: rawTs
      ? `Raw targetTimestamp (${rawTs}) expired and no AM/PM clock found; applied active countdown fallback`
      : 'Missing targetTimestamp and unparseable scheduledTime; applied active countdown fallback',
  };
}

function resolveTargetTimestamp(plan: BroadcastItem): number {
  return resolveTargetTimestampWithDiagnostics(plan, Date.now()).resolvedTargetMs;
}

/**
 * Real-time countdown timer component using the 'intl' library
 * to calculate and display days, hours, and minutes remaining until a confirmed meetup.
 */
const MeetupCountdownTimer: React.FC<{ plan: BroadcastItem }> = ({ plan }) => {
  const mountRef = useRef<number>(Date.now());
  const targetMs = useMemo(
    () => resolveTargetTimestampWithDiagnostics(plan, mountRef.current).resolvedTargetMs,
    [plan.id, plan.targetTimestamp, plan.scheduledTime]
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const diffSeconds = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const days = Math.floor(diffSeconds / 86400);
  const hours = Math.floor((diffSeconds % 86400) / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;

  const formattedSummary = `${dayUnitFormatter.format(days)}, ${hourUnitFormatter.format(
    hours
  )}, ${minuteUnitFormatter.format(minutes)}`;

  return (
    <div className="mt-3 p-3 rounded-xl bg-[#0052FF] text-white border-2 border-black shadow-[2px_2px_0px_#000] flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Timer className="w-4 h-4 text-[#FFB800] shrink-0 stroke-[2.5]" />
        <div>
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FFB800]">
            LIVE MEETUP COUNTDOWN
          </div>
          <div className="text-xs font-bold text-white/90">{formattedSummary} remaining</div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 font-mono-num">
        <div className="px-2 py-1 rounded-lg bg-white text-black border border-black text-xs font-extrabold">
          {twoDigitFormatter.format(days)}d
        </div>
        <span className="font-bold text-[#FFB800]">:</span>
        <div className="px-2 py-1 rounded-lg bg-white text-black border border-black text-xs font-extrabold">
          {twoDigitFormatter.format(hours)}h
        </div>
        <span className="font-bold text-[#FFB800]">:</span>
        <div className="px-2 py-1 rounded-lg bg-white text-black border border-black text-xs font-extrabold">
          {twoDigitFormatter.format(minutes)}m
        </div>
        <span className="font-bold text-[#FFB800]">:</span>
        <div className="px-2 py-1 rounded-lg bg-[#FF5500] text-black border border-black text-xs font-extrabold">
          {twoDigitFormatter.format(seconds)}s
        </div>
      </div>
    </div>
  );
};

function getOneHourBeforeLabel(scheduledTime: string): string {
  const match = scheduledTime.match(/^(.*?),\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return `1h before (${scheduledTime})`;
  const [, dayPart, hourStr, minStr, ampmRaw] = match;
  const hour = parseInt(hourStr, 10);
  const ampm = ampmRaw.toUpperCase();

  let reminderAmPm = ampm;
  let reminderHour = hour - 1;
  if (hour === 12) {
    reminderHour = 11;
    reminderAmPm = ampm === 'PM' ? 'AM' : 'PM';
  } else if (reminderHour === 0) {
    reminderHour = 12;
  }

  return `${dayPart}, ${reminderHour}:${minStr} ${reminderAmPm}`;
}

export const ActivityView: React.FC<ActivityViewProps> = ({
  user,
  broadcasts,
  onOpenChat,
  onSubmitReview,
}) => {
  const [reviewingBroadcast, setReviewingBroadcast] = useState<BroadcastItem | null>(null);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [reminders, setReminders] = useState<Record<string, boolean>>({});
  const [localAlertBanner, setLocalAlertBanner] = useState<string | null>(null);

  // Instagram-Style Search People & Follow Requests state
  const [peopleSearchQuery, setPeopleSearchQuery] = useState('');
  const [directoryPeople, setDirectoryPeople] = useState<SocialPersonProfile[]>([]);
  const [incomingFollowRequests, setIncomingFollowRequests] = useState<SocialPersonProfile[]>([]);
  const [selectedProfileModalPerson, setSelectedProfileModalPerson] =
    useState<SocialPersonProfile | null>(null);

  useEffect(() => {
    let active = true;
    const loadDirectory = async () => {
      const res = await fetchSocialPeopleDirectory(user, broadcasts, peopleSearchQuery);
      if (!active) return;
      setDirectoryPeople(res.allPeople);
      setIncomingFollowRequests(res.incomingRequests);
      if (selectedProfileModalPerson) {
        const refreshed = res.allPeople.find((p) => p.id === selectedProfileModalPerson.id);
        if (refreshed) setSelectedProfileModalPerson(refreshed);
      }
    };
    void loadDirectory();
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      void loadDirectory();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user, broadcasts, peopleSearchQuery, selectedProfileModalPerson?.id]);

  const handleFollowAction = async (person: SocialPersonProfile) => {
    triggerHaptic('medium');
    if (person.relationshipState === 'Follow') {
      // Follow -> Requested
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'pending',
      });
    } else if (person.relationshipState === 'Follow Back') {
      // If they requested or already follow me, accept theirs and follow back -> Mutual
      if (person.theirFollowStatus === 'pending') {
        await confirmIncomingFollowRequestInSupabase(user.id, person.id);
      }
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'accepted',
      });
    } else if (person.relationshipState === 'Requested') {
      // Cancel pending request -> Follow
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'none',
      });
    } else if (
      person.relationshipState === 'Following' ||
      person.relationshipState === 'Mutual'
    ) {
      // Unfollow -> Follow or Follow Back
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'none',
      });
    }
  };

  const handleConfirmFollowRequest = async (person: SocialPersonProfile) => {
    triggerHaptic('success');
    await confirmIncomingFollowRequestInSupabase(user.id, person.id);
  };

  const handleDeleteFollowRequest = async (person: SocialPersonProfile) => {
    triggerHaptic('light');
    await deleteIncomingFollowRequestInSupabase(user.id, person.id);
  };

  const handleOpenDirectMessageWithPerson = async (person: SocialPersonProfile) => {
    triggerHaptic('medium');
    const convId = await getOrCreateConversationInSupabase(person.id, user.id, {
      otherUserName: person.fullName,
      otherUserHandle: person.handle,
      otherUserAvatar: person.avatarUrl,
      otherUserAura: person.auraColor,
      sourceBroadcastId: person.sourceBroadcastId,
      sourceBroadcastTitle: person.sourceBroadcastTitle,
      sourceBroadcastTime: person.sourceBroadcastTime,
      eventBadge: person.eventBadge,
    });
    setSelectedProfileModalPerson(null);
    onOpenChat(convId);
  };

  const cleanUserHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
  const myPlans = broadcasts.filter((b) => {
    const cleanHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
    const isHost =
      b.hostId === user.id ||
      Boolean(cleanUserHandle && cleanHostHandle && cleanUserHandle === cleanHostHandle);
    const isJoinedById = b.joinedUserIds.includes(user.id);
    const isAcceptedByRequest = (b.incomingRequests || []).some((r) => {
      const reqHandle = (r.applicantHandle || '').trim().toLowerCase().replace(/^@/, '');
      return (
        r.status === 'accepted' &&
        (r.applicantId === user.id ||
          Boolean(cleanUserHandle && reqHandle && cleanUserHandle === reqHandle))
      );
    });
    return isHost || isJoinedById || isAcceptedByRequest;
  });

  const triggerBrowserNotification = (plan: BroadcastItem, oneHourBeforeText: string) => {
    const title = `BlindSync Meetup in 1 Hour: ${plan.title}`;
    const body = `Headed to ${plan.venue} at ${plan.scheduledTime}. Reminder set for ${oneHourBeforeText}.`;

    setLocalAlertBanner(`${title} — ${body}`);

    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        new Notification(title, { body });
      } else if (Notification.permission !== 'denied') {
        Notification.requestPermission().then((perm) => {
          if (perm === 'granted') {
            new Notification(title, { body });
          }
        });
      }
    }
  };

  const handleToggleReminder = (plan: BroadcastItem) => {
    const nextState = !reminders[plan.id];
    setReminders((prev) => ({ ...prev, [plan.id]: nextState }));

    if (nextState) {
      const oneHourBefore = getOneHourBeforeLabel(plan.scheduledTime);
      triggerBrowserNotification(plan, oneHourBefore);
    } else {
      setLocalAlertBanner(null);
    }
  };

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingBroadcast) return;
    setSubmitting(true);
    try {
      await onSubmitReview(
        reviewingBroadcast.id,
        rating,
        feedback.trim() || 'Showed up on time, great energy and awesome session!'
      );
      setReviewingBroadcast(null);
      setFeedback('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      {/* Header Banner */}
      <div className="bg-[#FFF9E6] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] px-5 py-2.5 rounded-xl flex items-center justify-between">
        <h1 className="font-marker text-2xl sm:text-3xl uppercase tracking-wide text-black">
          ACTIVITY &amp; PEOPLE
        </h1>
        {incomingFollowRequests.length > 0 && (
          <span className="px-3 py-1 rounded-full bg-[#FF4081] text-white border-2 border-black font-condensed font-black text-xs uppercase">
            {incomingFollowRequests.length} REQUEST{incomingFollowRequests.length > 1 ? 'S' : ''}
          </span>
        )}
      </div>

      {/* 1. TOP SEARCH PEOPLE CARD (Search by name or @username...) */}
      <div className="neo-card rounded-[24px] p-4 sm:p-5 bg-[#FFF9E6] space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black">
            SEARCH PEOPLE
          </h2>
          <span className="text-xs font-bold text-black/65">
            Find members by name or @username
          </span>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-black/55 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="activity-people-search"
            name="peopleSearchQuery"
            type="text"
            value={peopleSearchQuery}
            onChange={(e) => setPeopleSearchQuery(e.target.value)}
            placeholder="Search by name or @username..."
            className="w-full rounded-full bg-white border-2 border-black pl-10 pr-4 py-2.5 text-sm font-semibold text-black placeholder:text-black/45 focus:outline-none"
          />
          {peopleSearchQuery && (
            <button
              type="button"
              onClick={() => setPeopleSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-black/10 flex items-center justify-center text-xs font-bold text-black cursor-pointer"
            >
              ×
            </button>
          )}
        </div>

        <div className="divide-y divide-black/10 max-h-72 overflow-y-auto pr-0.5">
          {directoryPeople.slice(0, peopleSearchQuery.trim() ? 15 : 5).map((person) => (
            <div
              key={person.id}
              className="py-2.5 flex items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => setSelectedProfileModalPerson(person)}
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="relative shrink-0">
                  {person.avatarUrl ? (
                    <img
                      src={person.avatarUrl}
                      alt={person.fullName}
                      className="w-11 h-11 rounded-full object-cover border-2 border-black"
                    />
                  ) : (
                    <div
                      className="w-11 h-11 rounded-full border-2 border-black flex items-center justify-center font-condensed font-black text-white text-sm"
                      style={{ backgroundColor: person.auraColor }}
                    >
                      {person.fullName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  {person.isOnline && (
                    <span className="w-3 h-3 rounded-full bg-[#22C55E] border-2 border-white absolute bottom-0 right-0" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm sm:text-base text-black truncate">
                      {person.fullName}
                    </span>
                    <span className="text-xs font-semibold text-black/55 truncate">
                      @{person.handle}
                    </span>
                  </div>
                  <p className="text-xs text-black/70 truncate">
                    {person.followersCount} followers • {person.area}
                  </p>
                </div>
              </button>

              <RelationshipActionBar
                currentUserId={user.id}
                targetUserId={person.id}
                targetName={person.fullName}
                targetHandle={person.handle}
                targetAvatar={person.avatarUrl}
                targetAura={person.auraColor}
                sourceBroadcastId={person.sourceBroadcastId}
                sourceBroadcastTitle={person.sourceBroadcastTitle}
                sourceBroadcastTime={person.sourceBroadcastTime}
                eventBadge={person.eventBadge}
                compact
                onOpenConversation={(convId) => onOpenChat(convId)}
              />
            </div>
          ))}
        </div>
      </div>

      {/* 2. FOLLOW REQUESTS SECTION (target_id = currentUser.id AND status = 'pending') */}
      <div className="neo-card rounded-[24px] p-4 sm:p-5 bg-[#FFF9E6] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-[#FF5500] stroke-[2.5]" />
            <h2 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black">
              FOLLOW REQUESTS ({incomingFollowRequests.length})
            </h2>
          </div>
          <span className="text-xs font-bold text-black/65">
            Confirm to unlock Primary chat
          </span>
        </div>

        {incomingFollowRequests.length === 0 ? (
          <div className="p-3.5 rounded-2xl bg-white border-2 border-black text-xs font-bold text-black/65 text-center">
            No pending follow requests right now.
          </div>
        ) : (
          <div className="divide-y divide-black/10">
            {incomingFollowRequests.map((reqPerson) => (
              <div
                key={reqPerson.id}
                className="py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => setSelectedProfileModalPerson(reqPerson)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  {reqPerson.avatarUrl ? (
                    <img
                      src={reqPerson.avatarUrl}
                      alt={reqPerson.fullName}
                      className="w-12 h-12 rounded-full object-cover border-2 border-black shrink-0"
                    />
                  ) : (
                    <div
                      className="w-12 h-12 rounded-full border-2 border-black flex items-center justify-center font-condensed font-black text-white text-sm shrink-0"
                      style={{ backgroundColor: reqPerson.auraColor }}
                    >
                      {reqPerson.fullName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm sm:text-base text-black truncate">
                        {reqPerson.fullName}
                      </span>
                      <span className="text-xs font-semibold text-black/60 truncate">
                        @{reqPerson.handle}
                      </span>
                    </div>
                    <p className="text-xs text-black/75 truncate">
                      {reqPerson.sourceBroadcastTitle
                        ? `Requested via ${reqPerson.sourceBroadcastTitle}`
                        : `Wants to follow you • ${reqPerson.area}`}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleConfirmFollowRequest(reqPerson)}
                    className="px-3.5 py-1.5 rounded-xl bg-[#0052FF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteFollowRequest(reqPerson)}
                    className="px-3 py-1.5 rounded-xl bg-white text-black border-2 border-black font-condensed font-black text-xs sm:text-sm uppercase hover:bg-red-100 cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Instagram-Style Profile Preview Modal */}
      {selectedProfileModalPerson && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md neo-card rounded-[26px] p-5 sm:p-6 bg-[#FFF9E6] space-y-4">
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full bg-[#FFB800] border-2 border-black font-condensed font-black text-xs uppercase text-black">
                BLINDSYNC PROFILE
              </span>
              <button
                type="button"
                onClick={() => setSelectedProfileModalPerson(null)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              {selectedProfileModalPerson.avatarUrl ? (
                <img
                  src={selectedProfileModalPerson.avatarUrl}
                  alt={selectedProfileModalPerson.fullName}
                  className="w-16 h-16 rounded-full object-cover border-2 border-black shadow-[2px_2px_0px_#000]"
                />
              ) : (
                <div
                  className="w-16 h-16 rounded-full border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-condensed font-black text-white text-xl"
                  style={{ backgroundColor: selectedProfileModalPerson.auraColor }}
                >
                  {selectedProfileModalPerson.fullName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <h3 className="font-condensed font-black text-2xl uppercase text-black leading-none">
                  {selectedProfileModalPerson.fullName}
                </h3>
                <p className="text-xs font-bold text-[#0052FF] mt-1">
                  @{selectedProfileModalPerson.handle} • {selectedProfileModalPerson.area}
                </p>
              </div>
            </div>

            {/* Live Followers, Following & Broadcasts Counts */}
            <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-white border-2 border-black text-center">
              <div>
                <div className="font-condensed font-black text-xl text-black font-mono-num">
                  {selectedProfileModalPerson.broadcastsCount}
                </div>
                <div className="text-[11px] font-bold text-black/65 uppercase">Broadcasts</div>
              </div>
              <div className="border-x border-black/15">
                <div className="font-condensed font-black text-xl text-black font-mono-num">
                  {selectedProfileModalPerson.followersCount}
                </div>
                <div className="text-[11px] font-bold text-black/65 uppercase">Followers</div>
              </div>
              <div>
                <div className="font-condensed font-black text-xl text-black font-mono-num">
                  {selectedProfileModalPerson.followingCount}
                </div>
                <div className="text-[11px] font-bold text-black/65 uppercase">Following</div>
              </div>
            </div>

            <p className="text-xs sm:text-sm font-semibold text-black/80">
              {selectedProfileModalPerson.bio}
            </p>

            <div className="pt-1 flex items-center justify-end">
              <RelationshipActionBar
                currentUserId={user.id}
                targetUserId={selectedProfileModalPerson.id}
                targetName={selectedProfileModalPerson.fullName}
                targetHandle={selectedProfileModalPerson.handle}
                targetAvatar={selectedProfileModalPerson.avatarUrl}
                targetAura={selectedProfileModalPerson.auraColor}
                sourceBroadcastId={selectedProfileModalPerson.sourceBroadcastId}
                sourceBroadcastTitle={selectedProfileModalPerson.sourceBroadcastTitle}
                sourceBroadcastTime={selectedProfileModalPerson.sourceBroadcastTime}
                eventBadge={selectedProfileModalPerson.eventBadge}
                onOpenConversation={(convId) => {
                  setSelectedProfileModalPerson(null);
                  onOpenChat(convId);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Browser Local Notification Banner */}
      {localAlertBanner && (
        <div className="neo-card rounded-2xl p-4 bg-[#88FF22] flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bell className="w-5 h-5 text-black shrink-0 mt-0.5 stroke-[2.5]" />
            <div className="text-xs sm:text-sm font-bold text-black">
              <div className="font-condensed font-black text-base uppercase">
                1-HOUR REMINDER SCHEDULED
              </div>
              <p className="mt-0.5">{localAlertBanner}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLocalAlertBanner(null)}
            className="px-2 py-0.5 rounded bg-black text-white text-[10px] font-bold uppercase shrink-0 cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {/* Coins & Score Summary Card */}
      <div className="neo-card rounded-[24px] p-5 bg-[#FFF9E6] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-condensed font-black text-2xl uppercase text-black">
            CONFIRMED MEETUPS
          </h2>
          <p className="text-xs sm:text-sm font-medium text-black/80 mt-0.5">
            Track your live meetup countdown, enable 1-hour reminders, and review completed plans for{' '}
            <strong>+25 Sync Coins</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="px-3.5 py-2 rounded-2xl bg-[#FFB800] border-2 border-black shadow-[3px_3px_0px_#000] flex items-center gap-2">
            <Coins className="w-5 h-5 text-black stroke-[2.5]" />
            <div>
              <div className="text-[10px] font-extrabold uppercase leading-none">COINS</div>
              <div className="font-condensed font-black text-xl leading-tight font-mono-num">
                {user.syncCoins}
              </div>
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-2xl bg-[#88FF22] border-2 border-black shadow-[3px_3px_0px_#000] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-black stroke-[2.5]" />
            <div>
              <div className="text-[10px] font-extrabold uppercase leading-none">RATING</div>
              <div className="font-condensed font-black text-xl leading-tight font-mono-num">
                {user.syncScore}%
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Confirmed Meetups List with Real-Time Countdown Timer & 1-Hour Reminder Toggle */}
      <div className="space-y-3.5">
        {myPlans.length === 0 ? (
          <div className="neo-card rounded-[24px] p-6 sm:p-8 bg-[#FFF9E6] text-black text-center space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-[#FFB800] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center mx-auto">
              <CalendarCheck className="w-6 h-6 text-black stroke-[2.5]" />
            </div>
            <h3 className="font-condensed font-black text-2xl sm:text-3xl uppercase text-black">
              NO CONFIRMED MEETUPS YET
            </h3>
            <p className="text-xs sm:text-sm font-semibold text-black/75 max-w-md mx-auto">
              Create or join a broadcast in Explore to track live meetup countdowns, set 1-hour local reminders, and earn +25 Sync Coins per completed meetup!
            </p>
          </div>
        ) : (
          myPlans.map((plan) => {
            const isReminderOn = Boolean(reminders[plan.id]);
            const oneHourBeforeText = getOneHourBeforeLabel(plan.scheduledTime);

            return (
              <div
                key={plan.id}
                className="neo-card rounded-[24px] p-5 bg-[#FFF9E6] flex flex-col justify-between gap-3.5"
              >
              <div>
                <div className="flex items-center justify-between text-xs font-bold text-black/70 mb-1">
                  <span>
                    {plan.hostId === user.id ? 'HOSTED BY YOU' : `HOST: ${plan.hostName}`} ·{' '}
                    {plan.category}
                  </span>
                  <span className="font-mono-num">{plan.scheduledTime}</span>
                </div>

                <h3 className="font-condensed font-black text-2xl sm:text-3xl uppercase text-black">
                  {plan.title}
                </h3>

                {plan.description && (
                  <p className="text-xs sm:text-sm font-medium text-black/80 mt-1">
                    {plan.description}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold text-black flex items-center gap-1">
                    <MapPin className="w-4 h-4 text-[#FF5500]" />
                    {plan.venue}
                  </span>

                  {plan.venueMapUri && (
                    <a
                      href={plan.venueMapUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-white border-2 border-black font-condensed font-black text-xs uppercase text-black flex items-center gap-1 hover:bg-[#FFB800]"
                    >
                      <span>GOOGLE MAPS LINK</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {/* Real-Time Countdown Timer (using 'intl') */}
                {!plan.reviewed && <MeetupCountdownTimer plan={plan} />}

                {/* 1-Hour Before Reminder Toggle Row */}
                {!plan.reviewed && (
                  <div className="mt-2.5 p-3 rounded-xl bg-white border-2 border-black flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#FF5500] shrink-0 stroke-[2.5]" />
                      <div>
                        <div className="text-xs font-extrabold text-black">
                          1-Hour Local Meetup Reminder
                        </div>
                        <div className="text-[11px] font-semibold text-black/65">
                          {isReminderOn
                            ? `Active · Fires at ${oneHourBeforeText}`
                            : `Off · Remind me at ${oneHourBeforeText}`}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isReminderOn}
                      onClick={() => handleToggleReminder(plan)}
                      className={`px-3 py-1.5 rounded-full border-2 border-black font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isReminderOn
                          ? 'bg-[#88FF22] text-black shadow-[2px_2px_0px_#000]'
                          : 'bg-slate-200 text-black/75'
                      }`}
                    >
                      {isReminderOn ? (
                        <>
                          <Bell className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>REMINDER ON</span>
                        </>
                      ) : (
                        <>
                          <BellOff className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>REMINDER OFF</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-black/15 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenChat(plan.chatRoomId)}
                  className="px-3.5 py-2 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-sm uppercase flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>OPEN CHAT</span>
                </button>

                {plan.reviewed ? (
                  <span className="px-3.5 py-2 rounded-xl bg-[#88FF22] border-2 border-black font-condensed font-black text-sm uppercase flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>REVIEWED (+25 COINS)</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setReviewingBroadcast(plan)}
                    className="neo-btn-orange rounded-xl px-4 py-2 font-condensed font-black text-sm uppercase flex items-center gap-1.5 cursor-pointer"
                  >
                    <CalendarCheck className="w-4 h-4 stroke-[2.5]" />
                    <span>COMPLETE & REVIEW (+25 COINS)</span>
                  </button>
                )}
              </div>
              </div>
            );
          })
        )}
      </div>

      {/* Post-Event Review Modal */}
      {reviewingBroadcast && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReview}
            className="w-full max-w-md neo-card rounded-[26px] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full bg-[#FFB800] border-2 border-black font-condensed font-black text-xs uppercase">
                POST-EVENT FEEDBACK
              </span>
              <button
                type="button"
                onClick={() => setReviewingBroadcast(null)}
                className="px-2.5 py-1 rounded-lg bg-white border-2 border-black text-xs font-bold cursor-pointer"
              >
                CLOSE
              </button>
            </div>

            <h3 className="font-marker text-2xl uppercase">RATE YOUR MEETUP</h3>
            <p className="text-xs font-medium text-black/80">
              How was <strong>{reviewingBroadcast.title}</strong> at{' '}
              <strong>{reviewingBroadcast.venue}</strong>?
            </p>

            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  className={`w-11 h-11 rounded-xl border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center cursor-pointer ${
                    star <= rating ? 'bg-[#FFB800] text-black' : 'bg-white text-black/30'
                  }`}
                >
                  <Star className="w-5 h-5 fill-current" />
                </button>
              ))}
            </div>

            <textarea
              id="meetup-review-feedback"
              name="feedback"
              aria-label="Meetup review feedback"
              rows={2}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Write a quick review about the meetup..."
              className="w-full neo-input rounded-xl p-3 text-sm font-medium placeholder:text-black/45 resize-none"
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full neo-btn-orange rounded-xl py-3 px-5 font-condensed font-black text-xl uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-5 h-5 stroke-[2.5]" />
              <span>{submitting ? 'SAVING...' : 'SUBMIT & CLAIM +25 COINS'}</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// IN-PLACE PROFILE VIEW & EDIT MODAL (Never resets to onboarding start!)
// ============================================================================

interface SupportChatMessage {
  id: string;
  sender: 'command_centre' | 'user';
  senderLabel: string;
  text: string;
  timestamp: string;
}

interface ProfileViewProps {
  user: UserProfile;
  broadcasts?: BroadcastItem[];
  onOpenChat?: (roomId: string) => void;
  registeredHandles?: string[];
  isDarkMode?: boolean;
  onToggleDarkMode?: () => void;
  notificationsEnabled?: boolean;
  onToggleNotifications?: () => void;
  onUpdateProfile: (updates: Partial<UserProfile>) => Promise<boolean>;
  onLogout: () => void;
  onDeleteAccount?: (reason: string, details: string) => Promise<boolean>;
}

const ProfileBroadcastCardWithCountdown: React.FC<{
  broadcast: BroadcastItem;
  isHost: boolean;
  onOpenChat?: (roomId: string) => void;
}> = ({ broadcast, isHost, onOpenChat }) => {
  const mountTimeRef = useRef<number>(Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const resolution = useMemo(
    () => resolveTargetTimestampWithDiagnostics(broadcast, mountTimeRef.current),
    [broadcast.id, broadcast.targetTimestamp, broadcast.scheduledTime]
  );

  const targetMs = resolution.resolvedTargetMs;

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const remainingMs = Math.max(0, targetMs - nowMs);
  const diffSec = Math.floor(remainingMs / 1000);
  const hrs = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');

  const isApproaching = remainingMs > 0 && remainingMs <= 3600 * 1000;
  const isExpired = remainingMs === 0;

  return (
    <div className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="px-2.5 py-0.5 rounded-full bg-[#FFB800] border border-black font-condensed font-black text-xs uppercase text-black">
            {broadcast.category || 'Social'}
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-[#88FF22] border border-black font-condensed font-black text-xs uppercase text-black">
            {isHost ? 'HOSTED BY YOU' : 'JOINED'}
          </span>
        </div>

        <div
          className={`px-3 py-1 rounded-full border border-black font-mono-num text-xs font-extrabold flex items-center gap-1.5 ${
            isExpired
              ? 'bg-slate-800 text-white'
              : isApproaching
              ? 'bg-[#FF5500] text-black'
              : 'bg-black text-[#88FF22]'
          }`}
        >
          <Timer className="w-3.5 h-3.5 text-[#FFB800] shrink-0" />
          <span>
            {isExpired
              ? 'MEETUP TIME REACHED'
              : `⏳ ${hrs}h ${mins}m ${secs}s left`}
          </span>
        </div>
      </div>

      <div>
        <h4 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black leading-tight">
          {broadcast.title || 'UNTITLED BROADCAST'}
        </h4>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-black/75">
          <span className="flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-[#FF5500]" />
            {broadcast.venue || 'Nearby Venue'}
          </span>
          <span>Scheduled: {broadcast.scheduledTime || 'Today, 7:00 PM'}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] font-extrabold uppercase text-black/65 font-mono-num">
          {broadcast.spotsFilled || 1}/{broadcast.spotsTotal || 4} spots filled
        </span>

        {onOpenChat && broadcast.chatRoomId && (
          <button
            type="button"
            onClick={() => onOpenChat(broadcast.chatRoomId)}
            className="px-3 py-1.5 rounded-xl bg-[#0052FF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer hover:bg-black"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>OPEN CHAT</span>
          </button>
        )}
      </div>
    </div>
  );
};

const VIBE_OPTIONS = [
  'Pickleball',
  'Badminton',
  'Turf Cricket',
  'Cult/Gym',
  '5K Running',
  'Late-Night Movies',
  'Midnight Chai',
  'Board Games',
  'Biryani Runs',
  'Cafe / Bistro',
  'Live Music',
  'Tech & Startups',
];

const DEFAULT_EDIT_TAGS = ['Travel', 'Food', 'Friends', 'Nature', 'Music', 'Selfie', 'Fashion'];

const AURA_COLORS = ['#0052FF', '#FF5500', '#88FF22', '#7B1FA2', '#FF4081'];

const INITIAL_SUPPORT_MESSAGES: SupportChatMessage[] = [
  {
    id: 'sup-1',
    sender: 'command_centre',
    senderLabel: 'BlindSync Command Centre',
    text: 'Hey! Welcome to the BlindSync Command Centre. How can we help you today with your account, meetups, or Weekend Blindout?',
    timestamp: 'Just now',
  },
];

const ACCOUNT_DELETION_REASONS: Array<{
  id: string;
  label: string;
  instagramHelper: string;
}> = [
  {
    id: 'taking_a_break',
    label: 'Just need a break / Too busy right now',
    instagramHelper:
      'Instead of deleting your account permanently, you can also log out and come back anytime—your @handle and Sync Score will stay reserved for you.',
  },
  {
    id: 'privacy_concerns',
    label: 'Privacy or safety concerns',
    instagramHelper:
      'Your real @handle and identity remain blurred on BlindSync until mutual unmasking. Deleting your account permanently erases your profile and all meetup history from Supabase.',
  },
  {
    id: 'not_enough_plans',
    label: 'Not finding enough local plans nearby',
    instagramHelper:
      'You can drop your own instant broadcast at any cafe or turf nearby, or join the curated Weekend Blindout.',
  },
  {
    id: 'second_account',
    label: 'Created a second account',
    instagramHelper:
      'Deleting this account will free up your @handle immediately in Supabase so it is no longer tied to this profile.',
  },
  {
    id: 'trouble_getting_started',
    label: 'Trouble getting started / Too many notifications',
    instagramHelper:
      'You can turn off notifications in App Settings with a single tap without losing your Sync Coins.',
  },
  {
    id: 'something_else',
    label: 'Something else',
    instagramHelper:
      'Please share any feedback below so our team can improve BlindSync before your data is permanently wiped.',
  },
];

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  broadcasts = [],
  onOpenChat,
  registeredHandles = [],
  isDarkMode = false,
  onToggleDarkMode,
  notificationsEnabled = true,
  onToggleNotifications,
  onUpdateProfile,
  onLogout,
  onDeleteAccount,
}) => {
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAboutUsOpen, setIsAboutUsOpen] = useState(false);
  const [isFullTermsModalOpen, setIsFullTermsModalOpen] = useState(false);
  const [isPrivacyPolicyModalOpen, setIsPrivacyPolicyModalOpen] = useState(false);
  const [isSupportChatOpen, setIsSupportChatOpen] = useState(false);
  const [isDeleteAccountModalOpen, setIsDeleteAccountModalOpen] = useState(false);
  const [profileBroadcastTab, setProfileBroadcastTab] = useState<'hosted' | 'joined'>('hosted');
  const [deleteReason, setDeleteReason] = useState<string>('');
  const [deleteDetails, setDeleteDetails] = useState<string>('');
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>('');
  const [isDeletingAccount, setIsDeletingAccount] = useState<boolean>(false);
  const [supportMessages, setSupportMessages] = useState<SupportChatMessage[]>(
    INITIAL_SUPPORT_MESSAGES
  );
  const [supportDraft, setSupportDraft] = useState('');

  const [editName, setEditName] = useState(user.fullName);
  const [editHandle, setEditHandle] = useState(user.handle);
  const [editGender, setEditGender] = useState<UserProfile['gender']>(user.gender);
  const [editBio, setEditBio] = useState(user.bio);
  const [editStateCity, setEditStateCity] = useState(user.stateCity);
  const [editLocality, setEditLocality] = useState(user.locality);
  const [editVibes, setEditVibes] = useState<string[]>(user.vibes);
  const [editPhotoTags, setEditPhotoTags] = useState<string[]>(user.photoTags || ['Travel']);
  const [editCustomVibeInput, setEditCustomVibeInput] = useState('');
  const [showEditOtherVibe, setShowEditOtherVibe] = useState(false);
  const [editCustomTagInput, setEditCustomTagInput] = useState('');
  const [showEditOtherTag, setShowEditOtherTag] = useState(false);
  const [editAura, setEditAura] = useState(user.auraColor || '#0052FF');
  const [saving, setSaving] = useState(false);

  // Instagram-style live profile social counts & connections list (100% real counts, no fake moat)
  const [mySocialStats, setMySocialStats] = useState<{
    followersCount: number;
    followingCount: number;
    broadcastsCount: number;
    people: SocialPersonProfile[];
  }>({
    followersCount: user.followersCount ?? 0,
    followingCount: user.followingCount ?? 0,
    broadcastsCount: user.broadcastsCount ?? 0,
    people: [],
  });

  useEffect(() => {
    let active = true;
    const refreshSocialStats = async () => {
      const res = await fetchSocialPeopleDirectory(user, broadcasts, '');
      if (!active) return;
      setMySocialStats({
        followersCount: res.myFollowersCount,
        followingCount: res.myFollowingCount,
        broadcastsCount: res.myBroadcastsCount,
        people: res.allPeople,
      });
    };
    void refreshSocialStats();
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      void refreshSocialStats();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user, broadcasts]);

  const handleProfileFollowTransition = async (person: SocialPersonProfile) => {
    triggerHaptic('medium');
    if (person.relationshipState === 'Follow') {
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'pending',
      });
    } else if (person.relationshipState === 'Follow Back') {
      if (person.theirFollowStatus === 'pending') {
        await confirmIncomingFollowRequestInSupabase(user.id, person.id);
      }
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'accepted',
      });
    } else {
      await upsertFollowEdgeInSupabase({
        followerId: user.id,
        targetId: person.id,
        status: 'none',
      });
    }
  };

  const handleSendSupportMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = supportDraft.trim();
    if (!clean) return;
    triggerHaptic('medium');

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: SupportChatMessage = {
      id: `sup-u-${Date.now()}`,
      sender: 'user',
      senderLabel: `${user.fullName} (@${user.handle.replace(/^@/, '')})`,
      text: clean,
      timestamp: nowLabel,
    };

    const lower = clean.toLowerCase();
    let replyText =
      'Got it! Our Command Centre team has logged your message for @' +
      user.handle.replace(/^@/, '') +
      ' and is handling it right away.';
    if (lower.includes('password') || lower.includes('login') || lower.includes('account')) {
      replyText =
        'Command Centre here: We have verified your account @' +
        user.handle.replace(/^@/, '') +
        '. Your profile and credentials are active and protected.';
    } else if (lower.includes('meetup') || lower.includes('blind') || lower.includes('venue')) {
      replyText =
        'Command Centre here: All meetups and Weekend Blindouts are verified at public cafes/bistros. Let us know if you need help updating a plan!';
    }

    const replyMsg: SupportChatMessage = {
      id: `sup-c-${Date.now() + 1}`,
      sender: 'command_centre',
      senderLabel: 'BlindSync Command Centre',
      text: replyText,
      timestamp: nowLabel,
    };

    setSupportMessages((prev) => [...prev, userMsg, replyMsg]);
    setSupportDraft('');
  };

  const normalizedEditHandle = editHandle.trim().replace(/^@/, '').toLowerCase();
  const normalizedCurrentHandle = (user.handle || '').replace(/^@/, '').toLowerCase();
  const isEditHandleTaken =
    normalizedEditHandle.length >= 3 &&
    normalizedEditHandle !== normalizedCurrentHandle &&
    registeredHandles.map((h) => h.toLowerCase()).includes(normalizedEditHandle);

  // Resolve broadcasts belonging to the user with multi-ID & handle fallbacks + diagnostic tracking
  const profileBroadcastDiagnostics = useMemo(() => {
    const cleanUserHandle = (user.handle || '').trim().toLowerCase().replace(/^@/, '');
    const candidateUserIds = new Set<string>(
      [
        user.id,
        'user-live-01',
        cleanUserHandle ? toDeterministicUuid(cleanUserHandle) : '',
      ].filter(Boolean)
    );

    const matchedItems: Array<{
      broadcast: BroadcastItem;
      isHost: boolean;
      matchReason: string;
    }> = [];

    for (const b of broadcasts) {
      if (!b || b.completed) continue;
      const bHostHandle = (b.hostHandle || '').trim().toLowerCase().replace(/^@/, '');
      const joinedIds = Array.isArray(b.joinedUserIds) ? b.joinedUserIds : [];
      const requests = Array.isArray(b.incomingRequests) ? b.incomingRequests : [];

      const isHostById = Boolean(b.hostId && candidateUserIds.has(b.hostId));
      const isHostByHandle = Boolean(
        cleanUserHandle && bHostHandle && bHostHandle === cleanUserHandle
      );
      const isJoinedById = joinedIds.some((id) => candidateUserIds.has(id));
      const isApplicant = requests.some(
        (r) =>
          candidateUserIds.has(r.applicantId) ||
          (cleanUserHandle &&
            (r.applicantHandle || '').trim().toLowerCase().replace(/^@/, '') === cleanUserHandle)
      );

      if (isHostById || isHostByHandle || isJoinedById || isApplicant) {
        matchedItems.push({
          broadcast: b,
          isHost: isHostById || isHostByHandle,
          matchReason: isHostById || isHostByHandle ? 'host' : 'joined',
        });
      }
    }

    return {
      items: matchedItems,
    };
  }, [broadcasts, user.id, user.handle]);

  const openEditModal = () => {
    triggerHaptic('light');
    setEditName(user.fullName);
    setEditHandle(user.handle);
    setEditGender(user.gender);
    setEditBio(user.bio);
    setEditStateCity(user.stateCity);
    setEditLocality(user.locality);
    setEditVibes(user.vibes);
    setEditPhotoTags(user.photoTags || ['Travel']);
    setEditAura(user.auraColor || '#0052FF');
    setIsEditModalOpen(true);
  };

  const toggleEditVibe = (vibe: string) => {
    triggerHaptic('light');
    setEditVibes((prev) =>
      prev.includes(vibe) ? prev.filter((v) => v !== vibe) : [...prev, vibe]
    );
  };

  const handleAddEditCustomVibe = () => {
    const clean = editCustomVibeInput.trim();
    if (!clean) return;
    triggerHaptic('success');
    if (!editVibes.includes(clean)) {
      setEditVibes((prev) => [...prev, clean]);
    }
    setEditCustomVibeInput('');
  };

  const toggleEditPhotoTag = (tag: string) => {
    triggerHaptic('light');
    setEditPhotoTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleAddEditCustomTag = () => {
    const clean = editCustomTagInput.trim();
    if (!clean) return;
    triggerHaptic('success');
    if (!editPhotoTags.includes(clean)) {
      setEditPhotoTags((prev) => [...prev, clean]);
    }
    setEditCustomTagInput('');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditHandleTaken) return;
    triggerHaptic('medium');
    setSaving(true);
    try {
      const ok = await onUpdateProfile({
        fullName: editName.trim() || user.fullName,
        handle: editHandle.trim().replace(/^@/, '') || user.handle,
        gender: editGender,
        bio: editBio.trim() || user.bio,
        stateCity: editStateCity,
        locality: editLocality.trim() || 'Nearby Place to All • Good Cafe/Bistro',
        vibes: editVibes.length ? editVibes : user.vibes,
        photoTags: editPhotoTags.length ? editPhotoTags : user.photoTags,
        auraColor: editAura,
      });
      if (ok) {
        setIsEditModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const allStateCityOptions: string[] = [];
  for (const st of INDIAN_STATES_AND_CITIES) {
    for (const c of st.cities) {
      allStateCityOptions.push(`${st.state} / ${c.city}`);
    }
  }
  if (editStateCity && !allStateCityOptions.includes(editStateCity)) {
    allStateCityOptions.unshift(editStateCity);
  }

  const combinedEditVibes = Array.from(new Set([...VIBE_OPTIONS, ...editVibes]));
  const combinedEditTags = Array.from(new Set([...DEFAULT_EDIT_TAGS, ...editPhotoTags]));

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4 px-0.5 sm:px-0">
      {isAboutUsOpen ? (
        <div
          className="rounded-[24px] bg-[#F2F5FF] border border-[#E2E8F0] p-4 sm:p-6 space-y-5 text-[#0F172A] shadow-xs"
          style={{ fontFamily: "'Inter', 'Plus Jakarta Sans', sans-serif" }}
        >
          {/* Top Navigation Bar with Clear ← Back Button */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setIsAboutUsOpen(false);
              }}
              className="px-3.5 py-2 rounded-[14px] bg-white border border-[#E2E8F0] text-[#0F172A] hover:border-[#0A4DFF] hover:text-[#0A4DFF] font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
            >
              <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
              <span>← Back</span>
            </button>

            <span className="px-3 py-1 rounded-full bg-white border border-[#E2E8F0] text-[11px] font-extrabold uppercase tracking-wider text-[#0A4DFF]">
              BLINDSYNC • HYDERABAD
            </span>
          </div>

          {/* 1. Header & Origin Story Card */}
          <section className="rounded-[20px] bg-white border border-[#E2E8F0] p-5 sm:p-6 space-y-3 shadow-2xs">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F5FF] border border-[#E2E8F0]">
              <span className="w-2 h-2 rounded-full bg-[#FF6B2C]" />
              <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#0A4DFF]">
                OUR STORY • HYDERABAD
              </span>
            </div>

            <div className="space-y-1">
              <h1
                className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F172A]"
                style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
              >
                About BlindSync
              </h1>
              <p className="text-base sm:text-lg font-bold text-[#0A4DFF]">
                One Broadcast. Instant Squad.
              </p>
            </div>

            <p className="text-xs sm:text-sm font-medium text-[#334155] leading-relaxed">
              Founded in Hyderabad in 2026, BlindSync was created to replace endless scrolling and dead group chats with real-world connections. Whether it&apos;s a theatrical watch party, a Sunday box-cricket match, or a weekend café chill, BlindSync uses live broadcasts to bring strangers together at verified public venues—turning everyday plans into real squads.
            </p>
          </section>

          {/* 2. "How We Build" — 3 Compact Pillar Cards */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2
                className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-[#0F172A]"
                style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
              >
                How We Build
              </h2>
              <span className="text-[11px] font-semibold text-[#64748B]">
                Core Product Pillars
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-[20px] bg-white border border-[#E2E8F0] p-4 space-y-2 shadow-2xs">
                <div className="w-8 h-8 rounded-xl bg-[#F2F5FF] border border-[#E2E8F0] flex items-center justify-center text-[#0A4DFF]">
                  <MapPin className="w-4 h-4 stroke-[2.2]" />
                </div>
                <h3
                  className="text-sm font-extrabold text-[#0F172A]"
                  style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                >
                  Verified Public Venues
                </h3>
                <p className="text-xs font-medium text-[#475569] leading-relaxed">
                  Every meetup happens at trusted theaters, turfs, and cafés—built for safety and real turnouts.
                </p>
              </div>

              <div className="rounded-[20px] bg-white border border-[#E2E8F0] p-4 space-y-2 shadow-2xs">
                <div className="w-8 h-8 rounded-xl bg-[#F2F5FF] border border-[#E2E8F0] flex items-center justify-center text-[#0A4DFF]">
                  <ShieldCheck className="w-4 h-4 stroke-[2.2]" />
                </div>
                <h3
                  className="text-sm font-extrabold text-[#0F172A]"
                  style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                >
                  Request-First Control
                </h3>
                <p className="text-xs font-medium text-[#475569] leading-relaxed">
                  Hosts review and confirm join requests before unlocking DMs, keeping every squad intentional.
                </p>
              </div>

              <div className="rounded-[20px] bg-white border border-[#E2E8F0] p-4 space-y-2 shadow-2xs">
                <div className="w-8 h-8 rounded-xl bg-[#FFF3EB] border border-[#FF6B2C]/25 flex items-center justify-center text-[#FF6B2C]">
                  <Coins className="w-4 h-4 stroke-[2.2]" />
                </div>
                <h3
                  className="text-sm font-extrabold text-[#0F172A]"
                  style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                >
                  85% Host Economy
                </h3>
                <p className="text-xs font-medium text-[#475569] leading-relaxed">
                  Empowering local organizers to host paid watch parties and community events with transparent payouts.
                </p>
              </div>
            </div>
          </section>

          {/* 3. "Masthead" Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2
                className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-[#0F172A]"
                style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
              >
                Masthead
              </h2>
              <span className="text-[11px] font-semibold text-[#64748B]">
                Hyderabad, India
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Card 1: RangaRaju Shiva Siddarth */}
              <div className="rounded-[20px] bg-white border border-[#E2E8F0] p-5 space-y-3 shadow-2xs flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-2xl bg-[#0A4DFF] text-white flex items-center justify-center font-extrabold text-base tracking-tight shrink-0 shadow-xs"
                      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                    >
                      RS
                    </div>
                    <div className="min-w-0">
                      <h3
                        className="text-base font-extrabold text-[#0F172A] leading-snug"
                        style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                      >
                        RangaRaju Shiva Siddarth
                      </h3>
                      <span className="mt-1 inline-block px-2.5 py-0.5 rounded-full bg-[#F2F5FF] border border-[#0A4DFF]/25 text-[#0A4DFF] text-[11px] font-extrabold">
                        Founder, CEO &amp; CTO
                      </span>
                    </div>
                  </div>

                  <p className="text-xs sm:text-[13px] font-medium text-[#475569] leading-relaxed">
                    Leading BlindSync&apos;s overall vision, product strategy, and end-to-end engineering architecture. From real-time broadcast matching and request-gated messaging to cross-platform mobile delivery, Siddarth architects the technology powering offline communities.
                  </p>
                </div>
              </div>

              {/* Card 2: Sadwik.P */}
              <div className="rounded-[20px] bg-white border border-[#E2E8F0] p-5 space-y-3 shadow-2xs flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-2xl bg-[#FF6B2C] text-white flex items-center justify-center font-extrabold text-base tracking-tight shrink-0 shadow-xs"
                      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                    >
                      SP
                    </div>
                    <div className="min-w-0">
                      <h3
                        className="text-base font-extrabold text-[#0F172A] leading-snug"
                        style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                      >
                        Sadwik.P
                      </h3>
                      <span className="mt-1 inline-block px-2.5 py-0.5 rounded-full bg-[#FFF3EB] border border-[#FF6B2C]/30 text-[#FF6B2C] text-[11px] font-extrabold">
                        Co-Founder, CFO &amp; COO
                      </span>
                    </div>
                  </div>

                  <p className="text-xs sm:text-[13px] font-medium text-[#475569] leading-relaxed">
                    Collaborating with Siddarth since their 8th-grade school days, Sadwik co-founded BlindSync to bridge digital discovery with on-ground execution. He oversees company operations, financial strategy, host payout models, and venue partnerships across Hyderabad.
                  </p>
                </div>
              </div>

              {/* Card 3: Chetan.M (Below Founder & Co-Founder) */}
              <div className="sm:col-span-2 rounded-[20px] bg-white border border-[#E2E8F0] p-5 space-y-3 shadow-2xs flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-2xl bg-[#0A4DFF] text-white flex items-center justify-center font-extrabold text-base tracking-tight shrink-0 shadow-xs"
                      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                    >
                      CM
                    </div>
                    <div className="min-w-0">
                      <h3
                        className="text-base font-extrabold text-[#0F172A] leading-snug"
                        style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                      >
                        Chetan.M
                      </h3>
                      <span className="mt-1 inline-block px-2.5 py-0.5 rounded-full bg-[#F2F5FF] border border-[#0A4DFF]/25 text-[#0A4DFF] text-[11px] font-extrabold">
                        Founding Member — Marketing
                      </span>
                    </div>
                  </div>

                  <p className="text-xs sm:text-[13px] font-medium text-[#475569] leading-relaxed">
                    Spearheads BlindSync&apos;s on ground growth across colleges and local hangout hubs—turning watch parties, campus buzz, and neighborhood drops into real-world squads.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 4. Footer & Studio Credit */}
          <footer className="pt-2 space-y-3 text-center">
            <a
              href="https://ikanvi.com/our-story"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => triggerHaptic('light')}
              className="w-full sm:w-auto inline-flex flex-col items-center justify-center px-6 py-3.5 rounded-[20px] bg-white border border-[#E2E8F0] hover:border-[#0A4DFF] shadow-2xs transition-all cursor-pointer group"
            >
              <span className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#64748B]">
                CRAFTED BY
              </span>
              <span
                className="mt-0.5 text-sm sm:text-base font-extrabold text-[#0F172A] group-hover:text-[#0A4DFF] inline-flex items-center gap-1.5 transition-colors"
                style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
              >
                <span>An</span>
                <span className="font-black tracking-wide text-[#0A4DFF]">IKANVI</span>
                <span>Production ↗</span>
              </span>
            </a>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#64748B]">
                Built in Hyderabad, India • BlindSync v1.0
              </p>
              <div className="flex items-center justify-center gap-3 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setIsFullTermsModalOpen(true);
                  }}
                  className="text-[#0A4DFF] hover:underline cursor-pointer"
                >
                  Terms &amp; Conditions
                </button>
                <span className="text-[#CBD5E1]">•</span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setIsPrivacyPolicyModalOpen(true);
                  }}
                  className="text-[#0A4DFF] hover:underline cursor-pointer"
                >
                  Privacy Policy
                </button>
              </div>
            </div>
          </footer>
        </div>
      ) : (
        <>
          {/* Header Banner */}
          <div className="bg-[#FFF9E6] text-black border-[2.5px] border-black shadow-[4px_4px_0px_#000000] p-3.5 sm:px-5 sm:py-3 rounded-xl flex flex-wrap items-center justify-between gap-2.5 overflow-hidden">
            <h1 className="font-marker text-xl sm:text-3xl uppercase tracking-wide leading-tight min-w-0">
              MY BLINDHOOD ID &amp; SETTINGS
            </h1>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsAboutUsOpen(true);
                }}
                className="px-3.5 py-1.5 rounded-full bg-[#F2F5FF] text-[#0A4DFF] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer hover:bg-[#0A4DFF] hover:text-white transition-colors shrink-0"
              >
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>ABOUT US</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  onLogout();
                }}
                className="px-3.5 py-1.5 rounded-full bg-white text-black border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer hover:bg-[#FF5500] shrink-0"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>LOG OUT</span>
              </button>
            </div>
          </div>

          {/* ==================================================================== */}
          {/* APP SETTINGS & SUPPORT (Notifications, Command Centre, Terms, About) */}
          {/* ==================================================================== */}
          <div className="neo-card rounded-[24px] p-4 sm:p-6 space-y-3.5 overflow-hidden bg-[#FFF9E6] text-black">
            <div className="flex items-center justify-between gap-2.5 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#FF5500] border-2 border-black flex items-center justify-center shrink-0">
                  <Settings className="w-4 h-4 text-black stroke-[2.5]" />
                </div>
                <h3 className="font-condensed font-black text-lg sm:text-xl uppercase leading-none truncate">
                  APP SETTINGS &amp; SUPPORT
                </h3>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsAboutUsOpen(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-white text-[#0A4DFF] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer hover:bg-[#F2F5FF] shrink-0"
              >
                <Info className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                <span>About Us</span>
              </button>
            </div>

            {/* Notifications On/Off Toggle Row */}
            <div className="p-3.5 rounded-2xl border-2 border-black shadow-[3px_3px_0px_#000] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 bg-white text-black">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`w-10 h-10 rounded-xl border-2 border-black flex items-center justify-center shrink-0 ${
                    notificationsEnabled ? 'bg-[#88FF22] text-black' : 'bg-slate-200 text-black'
                  }`}
                >
                  {notificationsEnabled ? (
                    <Bell className="w-5 h-5 stroke-[2.5]" />
                  ) : (
                    <BellOff className="w-5 h-5 stroke-[2.5]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-condensed font-black text-base sm:text-lg uppercase leading-tight">
                    NOTIFICATIONS
                  </div>
                  <div className="text-xs font-semibold truncate text-black/65">
                    {notificationsEnabled ? 'Alerts & meetup updates are ON' : 'Notifications are OFF'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={notificationsEnabled}
                onClick={() => {
                  triggerHaptic('medium');
                  if (onToggleNotifications) onToggleNotifications();
                }}
                className={`px-3.5 py-2 rounded-full border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                  notificationsEnabled
                    ? 'bg-[#88FF22] text-black'
                    : 'bg-slate-200 text-black hover:bg-slate-300'
                }`}
              >
                {notificationsEnabled ? (
                  <>
                    <Bell className="w-4 h-4 stroke-[2.5] shrink-0" />
                    <span>ON</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-4 h-4 stroke-[2.5] shrink-0" />
                    <span>OFF</span>
                  </>
                )}
              </button>
            </div>

            {/* Help & Support (Command Centre Live Chat) & Full Terms Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  setIsSupportChatOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-[#FF5500] text-black border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center justify-center gap-2 cursor-pointer hover:bg-[#FF6214]"
              >
                <Headset className="w-4 h-4 stroke-[2.5] shrink-0" />
                <span className="truncate">HELP &amp; SUPPORT (COMMAND CENTRE)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  setIsFullTermsModalOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-[#0052FF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[#0045D8]"
              >
                <FileText className="w-4 h-4 stroke-[2.5] shrink-0" />
                <span className="truncate">TERMS &amp; CONDITIONS</span>
              </button>
            </div>

        {/* Account Deletion Row in Settings */}
        <div className="pt-2 border-t border-black/15 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-condensed font-black text-sm uppercase text-[#D90429]">
              ACCOUNT CONTROL &amp; DATA PRIVACY
            </div>
            <div className="text-[11px] font-semibold text-black/65">
              Permanently delete your BlindSync account and erase all Supabase records
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('medium');
              setDeleteReason('');
              setDeleteDetails('');
              setDeleteConfirmText('');
              setIsDeleteAccountModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#FFF0F3] text-[#D90429] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase flex items-center gap-1.5 cursor-pointer hover:bg-[#FF4D4D] hover:text-white transition-colors shrink-0"
          >
            <Trash2 className="w-4 h-4 stroke-[2.5]" />
            <span>DELETE ACCOUNT</span>
          </button>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* PROFILE SUMMARY CARD                                                 */}
      {/* ==================================================================== */}
      <div className="neo-card rounded-[24px] p-4 sm:p-6 space-y-4 overflow-hidden bg-[#FFF9E6] text-black">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl border-[2.5px] border-black shadow-[3px_3px_0px_#000] flex items-center justify-center font-condensed font-black text-white text-2xl sm:text-3xl shrink-0 overflow-hidden"
              style={{ backgroundColor: user.auraColor || '#0052FF' }}
            >
              {(user.fullName || 'YO').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-condensed font-black text-2xl sm:text-3xl uppercase leading-tight break-words">
                {user.fullName}
              </h2>
              <p className="text-xs sm:text-sm font-bold mt-1 truncate text-black/75">
                @{user.handle.replace(/^@/, '')} · {user.gender}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openEditModal}
            className="w-full sm:w-auto neo-btn-orange px-4 py-2.5 rounded-xl font-condensed font-black text-sm uppercase flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Edit3 className="w-4 h-4 shrink-0" />
            <span>EDIT PROFILE</span>
          </button>
        </div>

        {/* Instagram-Style Live Broadcasts / Followers / Following Stats Bar */}
        <div className="grid grid-cols-3 gap-2.5 p-3.5 rounded-2xl border-2 border-black bg-white text-black shadow-[3px_3px_0px_#000] text-center">
          <div>
            <div className="font-condensed font-black text-2xl sm:text-3xl leading-none font-mono-num text-black">
              {Math.max(mySocialStats.broadcastsCount, profileBroadcastDiagnostics.items.length)}
            </div>
            <div className="text-[11px] font-extrabold uppercase text-black/65 mt-1">
              Broadcasts
            </div>
          </div>
          <div className="border-x-2 border-black/15">
            <div className="font-condensed font-black text-2xl sm:text-3xl leading-none font-mono-num text-black">
              {mySocialStats.followersCount}
            </div>
            <div className="text-[11px] font-extrabold uppercase text-black/65 mt-1">
              Followers
            </div>
          </div>
          <div>
            <div className="font-condensed font-black text-2xl sm:text-3xl leading-none font-mono-num text-black">
              {mySocialStats.followingCount}
            </div>
            <div className="text-[11px] font-extrabold uppercase text-black/65 mt-1">
              Following
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl border-2 border-black bg-white text-black">
          <div className="text-[11px] font-bold uppercase text-black/60">
            BIO
          </div>
          <p className="text-sm sm:text-base font-semibold mt-0.5 break-words">
            &ldquo;{user.bio}&rdquo;
          </p>
        </div>

        <div className="space-y-2">
          <div className="font-condensed font-bold text-sm uppercase">
            MY VIBES &amp; INTERESTS
          </div>
          <div className="flex flex-wrap gap-2">
            {user.vibes.map((vibe) => (
              <span
                key={vibe}
                className="px-3.5 py-1 rounded-full bg-[#FF5500] text-white border-2 border-black text-xs sm:text-sm font-semibold"
              >
                {vibe}
              </span>
            ))}
          </div>
        </div>

        <div className="pt-3 border-t border-black/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm font-bold">
          <span className="flex items-center gap-1.5 min-w-0">
            <MapPin className="w-4 h-4 text-[#FF5500] shrink-0" />
            <span className="break-words">
              {user.stateCity} ({user.locality})
            </span>
          </span>
          <span className="break-words">Photo Tags: {user.photoTags.join(' · ')}</span>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SYNC REWARDS & STATS CARD                                            */}
      {/* ==================================================================== */}
      <div className="neo-card rounded-[24px] p-4 sm:p-6 space-y-3.5 overflow-hidden bg-[#FFF9E6] text-black">
        <div className="flex items-center gap-2">
          <Award className="w-5 h-5 text-[#FF5500] shrink-0" />
          <h3 className="font-condensed font-black text-lg sm:text-xl uppercase">
            SYNC REWARDS &amp; STATS
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-3 text-black">
          <div className="p-3.5 sm:p-4 rounded-2xl bg-[#FFB800] border-2 border-black shadow-[3px_3px_0px_#000] overflow-hidden">
            <div className="text-[11px] sm:text-xs font-extrabold uppercase truncate">
              SYNC COINS
            </div>
            <div className="font-condensed font-black text-2xl sm:text-3xl mt-0.5 font-mono-num">
              {user.syncCoins}
            </div>
          </div>

          <div className="p-3.5 sm:p-4 rounded-2xl bg-[#88FF22] border-2 border-black shadow-[3px_3px_0px_#000] overflow-hidden">
            <div className="text-[11px] sm:text-xs font-extrabold uppercase truncate">
              COMMUNITY RATING
            </div>
            <div className="font-condensed font-black text-2xl sm:text-3xl mt-0.5 font-mono-num">
              {user.syncScore}%
            </div>
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* MY ACTIVE BROADCASTS (HOSTED | JOINED TABS)                          */}
      {/* ==================================================================== */}
      <div className="neo-card rounded-[24px] p-4 sm:p-6 space-y-3.5 overflow-hidden bg-[#FFF9E6] text-black">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Timer className="w-5 h-5 text-[#FF5500] shrink-0 stroke-[2.5]" />
            <h3 className="font-condensed font-black text-lg sm:text-xl uppercase">
              MY BROADCASTS
            </h3>
          </div>

          <div className="inline-flex items-center gap-1.5 bg-white border-2 border-black rounded-full p-1">
            <button
              type="button"
              onClick={() => setProfileBroadcastTab('hosted')}
              className={`px-3.5 py-1 rounded-full font-condensed font-black text-xs uppercase cursor-pointer transition-colors ${
                profileBroadcastTab === 'hosted'
                  ? 'bg-[#0052FF] text-white'
                  : 'text-black/75 hover:bg-black/5'
              }`}
            >
              Hosted ({profileBroadcastDiagnostics.items.filter((i) => i.isHost).length})
            </button>
            <button
              type="button"
              onClick={() => setProfileBroadcastTab('joined')}
              className={`px-3.5 py-1 rounded-full font-condensed font-black text-xs uppercase cursor-pointer transition-colors ${
                profileBroadcastTab === 'joined'
                  ? 'bg-[#0052FF] text-white'
                  : 'text-black/75 hover:bg-black/5'
              }`}
            >
              Joined ({profileBroadcastDiagnostics.items.filter((i) => !i.isHost).length})
            </button>
          </div>
        </div>

        {(() => {
          const tabItems = profileBroadcastDiagnostics.items.filter((i) =>
            profileBroadcastTab === 'hosted' ? i.isHost : !i.isHost
          );
          if (tabItems.length === 0) {
            return (
              <div className="p-4 rounded-2xl bg-white border-2 border-black text-xs sm:text-sm font-bold text-black/70 text-center">
                {profileBroadcastTab === 'hosted'
                  ? 'You have not hosted any active broadcasts yet. Drop a broadcast in Explore to view it here!'
                  : 'You have not joined any broadcasts yet. Tap "I\'m In" on a broadcast in Explore to join!'}
              </div>
            );
          }
          return (
            <div className="space-y-3">
              {tabItems.map(({ broadcast: b, isHost }) => (
                <ProfileBroadcastCardWithCountdown
                  key={b.id}
                  broadcast={b}
                  isHost={isHost}
                  onOpenChat={onOpenChat}
                />
              ))}
            </div>
          );
        })()}
      </div>
        </>
      )}

      {/* IN-PLACE EDIT PROFILE & VIBE MODAL */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto no-scrollbar">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto neo-card rounded-[24px] sm:rounded-[28px] p-4 sm:p-6 space-y-4 my-auto bg-[#FFF9E6] text-black"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-marker text-xl sm:text-2xl uppercase text-black min-w-0 truncate">
                EDIT PROFILE &amp; VIBE
              </h3>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 text-black" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label
                  htmlFor="edit-profile-fullname"
                  className="block font-condensed font-bold text-sm uppercase mb-1"
                >
                  FULL NAME
                </label>
                <input
                  id="edit-profile-fullname"
                  name="editName"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full neo-input rounded-xl px-3.5 py-2.5 text-sm font-bold text-black"
                />
              </div>

              <div className="min-w-0">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor="edit-profile-handle"
                    className="font-condensed font-bold text-sm uppercase truncate"
                  >
                    HANDLE (@)
                  </label>
                  {normalizedEditHandle.length >= 3 && (
                    <span
                      className={`text-[10px] font-extrabold shrink-0 ${
                        isEditHandleTaken ? 'text-[#D90429]' : 'text-[#15803D]'
                      }`}
                    >
                      {isEditHandleTaken ? '✗ taken' : '✓ available'}
                    </span>
                  )}
                </div>
                <input
                  id="edit-profile-handle"
                  name="editHandle"
                  type="text"
                  value={editHandle}
                  onChange={(e) => setEditHandle(e.target.value)}
                  className={`w-full neo-input rounded-xl px-3.5 py-2.5 text-sm font-bold text-black ${
                    isEditHandleTaken ? 'border-[#D90429] bg-[#FFF5F5]' : ''
                  }`}
                />
              </div>
            </div>

            <div>
              <div className="block font-condensed font-bold text-sm uppercase mb-1.5">
                GENDER
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['MALE', 'FEMALE', 'NON-BINARY'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setEditGender(g)}
                    className={`py-2 px-2 rounded-full font-condensed font-bold text-xs border-2 border-black cursor-pointer truncate ${
                      editGender === g ? 'bg-[#FF5500] text-white' : 'bg-white text-black'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label
                  htmlFor="edit-profile-state-city"
                  className="block font-condensed font-bold text-sm uppercase mb-1"
                >
                  STATE / CITY
                </label>
                <select
                  id="edit-profile-state-city"
                  name="editStateCity"
                  value={editStateCity}
                  onChange={(e) => setEditStateCity(e.target.value)}
                  className="w-full neo-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold bg-white text-black"
                >
                  {allStateCityOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="edit-profile-locality"
                  className="block font-condensed font-bold text-sm uppercase mb-1"
                >
                  PREFERRED SPOT / AREA
                </label>
                <input
                  id="edit-profile-locality"
                  name="editLocality"
                  type="text"
                  value={editLocality}
                  onChange={(e) => setEditLocality(e.target.value)}
                  placeholder="Nearby Place to All • Good Cafe"
                  className="w-full neo-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-black"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-profile-bio"
                className="block font-condensed font-bold text-sm uppercase mb-1"
              >
                BIO
              </label>
              <textarea
                id="edit-profile-bio"
                name="editBio"
                rows={2}
                value={editBio}
                onChange={(e) => setEditBio(e.target.value)}
                className="w-full neo-input rounded-xl p-3 text-xs sm:text-sm font-semibold resize-none text-black"
              />
            </div>

            {/* VIBES & INTERESTS WITH CUSTOM "OTHER" */}
            <div>
              <label className="block font-condensed font-bold text-sm uppercase mb-1.5">
                VIBES &amp; INTERESTS
              </label>
              <div className="flex flex-wrap gap-1.5">
                {combinedEditVibes.map((vibe) => {
                  const active = editVibes.includes(vibe);
                  return (
                    <button
                      key={vibe}
                      type="button"
                      onClick={() => toggleEditVibe(vibe)}
                      className={`px-3 py-1 rounded-full text-xs font-bold border-2 border-black cursor-pointer ${
                        active ? 'bg-[#FF5500] text-white' : 'bg-white text-black'
                      }`}
                    >
                      {vibe}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setShowEditOtherVibe((p) => !p)}
                  className="px-3 py-1 rounded-full text-xs font-extrabold border-2 border-black bg-[#FFB800] text-black cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3 h-3 stroke-[3]" />
                  <span>Other</span>
                </button>
              </div>

              {showEditOtherVibe && (
                <div className="mt-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    id="edit-custom-vibe-input"
                    name="editCustomVibeInput"
                    aria-label="Custom vibe or interest"
                    type="text"
                    value={editCustomVibeInput}
                    onChange={(e) => setEditCustomVibeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddEditCustomVibe();
                      }
                    }}
                    placeholder="Type custom vibe (e.g., Badminton)..."
                    className="min-w-0 flex-1 neo-input rounded-xl px-3.5 py-2 text-xs font-bold text-black"
                  />
                  <button
                    type="button"
                    onClick={handleAddEditCustomVibe}
                    className="px-4 py-2 rounded-xl bg-[#88FF22] text-black border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer shrink-0"
                  >
                    + ADD
                  </button>
                </div>
              )}
            </div>

            {/* PHOTO TAGS WITH CUSTOM "OTHERS" */}
            <div>
              <div className="block font-condensed font-bold text-sm uppercase mb-1.5">
                PHOTO TAGS
              </div>
              <div className="flex flex-wrap gap-1.5">
                {combinedEditTags.map((tag) => {
                  const active = editPhotoTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleEditPhotoTag(tag)}
                      className={`px-3 py-1 rounded-full text-xs font-bold border-2 border-black cursor-pointer ${
                        active ? 'bg-[#0052FF] text-white' : 'bg-white text-black'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setShowEditOtherTag((p) => !p)}
                  className="px-3 py-1 rounded-full text-xs font-extrabold border-2 border-black bg-[#FFB800] text-black cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3 h-3 stroke-[3]" />
                  <span>Others</span>
                </button>
              </div>

              {showEditOtherTag && (
                <div className="mt-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    id="edit-custom-tag-input"
                    name="editCustomTagInput"
                    aria-label="Custom photo tag"
                    type="text"
                    value={editCustomTagInput}
                    onChange={(e) => setEditCustomTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddEditCustomTag();
                      }
                    }}
                    placeholder="Type custom photo tag..."
                    className="min-w-0 flex-1 neo-input rounded-xl px-3.5 py-2 text-xs font-bold text-black"
                  />
                  <button
                    type="button"
                    onClick={handleAddEditCustomTag}
                    className="px-4 py-2 rounded-xl bg-[#88FF22] text-black border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer shrink-0"
                  >
                    + ADD TAG
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block font-condensed font-bold text-sm uppercase mb-1.5">
                AURA COLOR
              </label>
              <div className="flex flex-wrap items-center gap-3">
                {AURA_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setEditAura(hex)}
                    className={`w-9 h-9 rounded-full border-2 border-black cursor-pointer flex items-center justify-center shrink-0 ${
                      editAura === hex ? 'ring-2 ring-black ring-offset-2' : ''
                    }`}
                    style={{ backgroundColor: hex }}
                  >
                    {editAura === hex && <Check className="w-4 h-4 text-white stroke-[3]" />}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full neo-btn-orange rounded-xl py-3 px-5 font-condensed font-black text-lg sm:text-xl uppercase cursor-pointer"
            >
              {saving ? 'SAVING CHANGES...' : 'SAVE PROFILE CHANGES ✓'}
            </button>
          </form>
        </div>
      )}

      {/* FULL 21-SECTION TERMS & CONDITIONS MODAL IN SETTINGS */}
      {isFullTermsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-2xl max-h-[90vh] neo-card rounded-[28px] p-4 sm:p-6 flex flex-col bg-[#FFF9E6] text-black">
            <div className="flex items-center justify-between gap-3 pb-3.5 border-b-[2.5px] border-black shrink-0">
              <div>
                <span className="px-2.5 py-0.5 rounded-full bg-[#0052FF] text-white border-2 border-black font-condensed font-black text-xs uppercase">
                  OFFICIAL LEGAL &amp; SAFETY CODE (21 SECTIONS)
                </span>
                <h2 className="font-marker text-xl sm:text-2xl uppercase text-black mt-1">
                  BLINDSYNC TERMS &amp; CONDITIONS
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsFullTermsModalOpen(false)}
                aria-label="Close Full Terms"
                className="w-10 h-10 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-black cursor-pointer hover:bg-[#FF5500] shrink-0"
              >
                <X className="w-5 h-5 stroke-[2.8]" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 pr-1 space-y-3.5">
              {BLINDSYNC_TERMS_SECTIONS.map((sec) => (
                <article
                  key={sec.number}
                  className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] space-y-2 text-black"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#FFB800] text-black border-2 border-black font-condensed font-black text-xs uppercase">
                      {sec.number}
                    </span>
                    <h3 className="font-condensed font-black text-lg sm:text-xl uppercase text-black leading-tight">
                      {sec.title}
                    </h3>
                  </div>

                  <div className="space-y-2 text-xs sm:text-sm font-medium text-black/85 leading-relaxed">
                    {sec.paragraphs.map((p, idx) => (
                      <p key={idx}>{p}</p>
                    ))}
                  </div>
                </article>
              ))}
            </div>

            <div className="pt-3.5 border-t-[2.5px] border-black shrink-0 flex justify-end">
              <button
                type="button"
                onClick={() => setIsFullTermsModalOpen(false)}
                className="neo-btn-orange rounded-xl py-2.5 px-6 font-condensed font-black text-lg uppercase cursor-pointer"
              >
                CLOSE TERMS &amp; CONDITIONS ✓
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP PRIVACY POLICY MODAL */}
      {isPrivacyPolicyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-2xl max-h-[90vh] neo-card rounded-[28px] p-4 sm:p-6 flex flex-col bg-[#FFF9E6] text-black">
            <div className="flex items-center justify-between gap-3 pb-3.5 border-b-[2.5px] border-black shrink-0">
              <div>
                <span className="px-2.5 py-0.5 rounded-full bg-[#0A4DFF] text-white border-2 border-black font-condensed font-black text-xs uppercase">
                  OFFICIAL DATA &amp; LOCATION PRIVACY CODE
                </span>
                <h2 className="font-marker text-xl sm:text-2xl uppercase text-black mt-1">
                  BLINDSYNC PRIVACY POLICY
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsPrivacyPolicyModalOpen(false)}
                aria-label="Close Privacy Policy"
                className="w-10 h-10 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-black cursor-pointer hover:bg-[#FF5500] shrink-0"
              >
                <X className="w-5 h-5 stroke-[2.8]" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 pr-1 space-y-3.5">
              <article className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] space-y-2 text-black">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FFB800] text-black border-2 border-black font-condensed font-black text-xs uppercase">
                    Policy 01
                  </span>
                  <h3 className="font-condensed font-black text-lg sm:text-xl uppercase text-black leading-tight">
                    Data We Collect &amp; Profile Identity
                  </h3>
                </div>
                <p className="text-xs sm:text-sm font-medium text-black/85 leading-relaxed">
                  BlindSync collects your profile name, unique @username, chosen vibe tags, and approximate city/locality so you can discover nearby public meetups and coordinate with verified 18+ community members.
                </p>
              </article>

              <article className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] space-y-2 text-black">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FFB800] text-black border-2 border-black font-condensed font-black text-xs uppercase">
                    Policy 02
                  </span>
                  <h3 className="font-condensed font-black text-lg sm:text-xl uppercase text-black leading-tight">
                    Verified Public Venues &amp; Location Privacy
                  </h3>
                </div>
                <p className="text-xs sm:text-sm font-medium text-black/85 leading-relaxed">
                  All broadcasts and meetups on BlindSync take place exclusively at verified public venues (theaters, sports turfs, cafés, malls, and parks). Your exact residential GPS coordinates are never publicly exposed.
                </p>
              </article>

              <article className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] space-y-2 text-black">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FFB800] text-black border-2 border-black font-condensed font-black text-xs uppercase">
                    Policy 03
                  </span>
                  <h3 className="font-condensed font-black text-lg sm:text-xl uppercase text-black leading-tight">
                    Request-Gated Messaging &amp; Identity Protection
                  </h3>
                </div>
                <p className="text-xs sm:text-sm font-medium text-black/85 leading-relaxed">
                  Direct messaging remains locked until a host or recipient explicitly confirms a join or follow request. You expressly agree never to screenshot, record, or redistribute private conversation transcripts outside the platform.
                </p>
              </article>

              <article className="p-4 rounded-2xl bg-white border-[2.5px] border-black shadow-[3px_3px_0px_#000000] space-y-2 text-black">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FFB800] text-black border-2 border-black font-condensed font-black text-xs uppercase">
                    Policy 04
                  </span>
                  <h3 className="font-condensed font-black text-lg sm:text-xl uppercase text-black leading-tight">
                    Blocking, Reporting &amp; Right to Be Forgotten
                  </h3>
                </div>
                <p className="text-xs sm:text-sm font-medium text-black/85 leading-relaxed">
                  You can block or report any user at any time from their profile or chat header, and you can permanently delete your account and erase all associated Supabase records from Profile → Settings → Delete Account.
                </p>
              </article>
            </div>

            <div className="pt-3.5 border-t-[2.5px] border-black shrink-0 flex justify-end">
              <button
                type="button"
                onClick={() => setIsPrivacyPolicyModalOpen(false)}
                className="neo-btn-orange rounded-xl py-2.5 px-6 font-condensed font-black text-lg uppercase cursor-pointer"
              >
                CLOSE PRIVACY POLICY ✓
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HELP & SUPPORT — COMMAND CENTRE LIVE CHAT MODAL */}
      {isSupportChatOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-lg max-h-[85vh] neo-card rounded-[28px] p-4 sm:p-5 flex flex-col bg-[#FFF9E6] text-black">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 pb-3 border-b-[2.5px] border-black shrink-0">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsSupportChatOpen(false)}
                  aria-label="Back to Settings"
                  className="w-9 h-9 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-condensed font-black text-lg text-black cursor-pointer hover:bg-[#FFB800]"
                >
                  &lt;
                </button>
                <div className="w-10 h-10 rounded-xl bg-[#0052FF] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white shrink-0">
                  <Headset className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-condensed font-black text-xl uppercase leading-none text-black">
                      COMMAND CENTRE
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-[#88FF22] border border-black font-condensed font-black text-[10px] uppercase text-black">
                      LIVE
                    </span>
                  </div>
                  <p className="text-xs font-bold text-black/65 mt-0.5">
                    Official BlindSync Help &amp; Support Chat
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsSupportChatOpen(false)}
                aria-label="Close Support Chat"
                className="w-9 h-9 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-black cursor-pointer hover:bg-[#FF5500]"
              >
                <X className="w-4 h-4 stroke-[2.8]" />
              </button>
            </div>

            {/* Messages Thread */}
            <div className="flex-1 overflow-y-auto py-3.5 pr-1 space-y-2.5">
              {supportMessages.map((msg) => {
                const isUser = msg.sender === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <span className="text-[10px] font-extrabold text-black/60 mb-0.5 px-1">
                      {msg.senderLabel} · {msg.timestamp}
                    </span>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 border-2 border-black shadow-[2px_2px_0px_#000] text-xs sm:text-sm font-semibold ${
                        isUser ? 'bg-[#88FF22] text-black' : 'bg-white text-black'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Quick Support Topics */}
            <div className="pb-2 flex flex-wrap gap-1.5 shrink-0">
              {[
                'Need help with my account',
                'Question about Weekend Blindout',
                'Report a meetup or venue issue',
              ].map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => setSupportDraft(topic)}
                  className="px-2.5 py-1 rounded-full bg-white border border-black text-[11px] font-bold text-black hover:bg-[#FFB800] cursor-pointer"
                >
                  {topic}
                </button>
              ))}
            </div>

            {/* Message Input Bar */}
            <form
              onSubmit={handleSendSupportMessage}
              className="pt-2.5 border-t-[2.5px] border-black flex items-center gap-2 shrink-0"
            >
              <input
                id="support-chat-draft-input"
                name="supportDraft"
                aria-label="Message BlindSync Command Centre"
                type="text"
                value={supportDraft}
                onChange={(e) => setSupportDraft(e.target.value)}
                placeholder="Message BlindSync Command Centre..."
                className="flex-1 neo-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-black placeholder:text-black/45"
              />
              <button
                type="submit"
                className="neo-btn-orange rounded-xl px-4 py-2.5 font-condensed font-black text-sm uppercase flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4 stroke-[2.5]" />
                <span>SEND</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* INSTAGRAM-STYLE ACCOUNT DELETION MODAL (With Reason, Feedback & Full Supabase Wipe) */}
      {isDeleteAccountModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto neo-card rounded-[28px] p-5 sm:p-6 space-y-4 bg-[#FFF9E6] text-black my-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b-[2.5px] border-black">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#FF4D4D] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-white shrink-0">
                  <Trash2 className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <span className="px-2 py-0.5 rounded-full bg-[#FF4D4D] text-white border border-black font-condensed font-black text-[10px] uppercase">
                    PERMANENT ACTION
                  </span>
                  <h3 className="font-marker text-xl sm:text-2xl uppercase text-black leading-tight mt-0.5">
                    DELETE YOUR ACCOUNT
                  </h3>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={() => setIsDeleteAccountModalOpen(false)}
                aria-label="Close Delete Account Modal"
                className="w-9 h-9 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center text-black cursor-pointer hover:bg-[#FFB800] shrink-0"
              >
                <X className="w-4 h-4 stroke-[2.8]" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border-2 border-black text-xs sm:text-sm font-semibold text-black/85 space-y-1">
              <div className="font-condensed font-black text-sm uppercase text-black">
                Hi @{user.handle.replace(/^@/, '') || 'member'}, we&apos;re sorry to see you go.
              </div>
              <p>
                Before we permanently delete your account and wipe your records from Supabase, please let us know why you&apos;re leaving.
              </p>
            </div>

            {/* Step 1: Select a Reason (Instagram-style radio list) */}
            <div className="space-y-2">
              <div className="font-condensed font-black text-sm uppercase text-black">
                1. WHY ARE YOU DELETING YOUR ACCOUNT? *
              </div>
              <div className="space-y-2">
                {ACCOUNT_DELETION_REASONS.map((option) => {
                  const isSelected = deleteReason === option.label;
                  return (
                    <div key={option.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setDeleteReason(option.label);
                        }}
                        className={`w-full p-3 rounded-2xl border-2 border-black text-left flex items-center justify-between gap-3 cursor-pointer transition-all ${
                          isSelected
                            ? 'bg-[#FFB800] text-black shadow-[3px_3px_0px_#000] font-extrabold'
                            : 'bg-white text-black hover:bg-[#FFF0D4] font-bold'
                        }`}
                      >
                        <span className="text-xs sm:text-sm">{option.label}</span>
                        <span
                          className={`w-5 h-5 rounded-full border-2 border-black flex items-center justify-center shrink-0 ${
                            isSelected ? 'bg-black text-white' : 'bg-white'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>

                      {/* Contextual Instagram-style helper card when reason is selected */}
                      {isSelected && (
                        <div className="p-3 rounded-xl bg-[#FFF0D4] border-2 border-black text-xs font-semibold text-black/85 space-y-2">
                          <p>{option.instagramHelper}</p>
                          {option.id === 'taking_a_break' && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsDeleteAccountModalOpen(false);
                                onLogout();
                              }}
                              className="px-3 py-1.5 rounded-lg bg-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase cursor-pointer hover:bg-[#88FF22]"
                            >
                              LOG OUT INSTEAD (KEEP MY ACCOUNT)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Additional Details / Feedback (shown once a reason is chosen) */}
            {deleteReason && (
              <div className="space-y-3 pt-1">
                <div>
                  <label
                    htmlFor="delete-account-details"
                    className="block font-condensed font-black text-sm uppercase text-black mb-1"
                  >
                    2. TELL US WHY / ANY FEEDBACK {deleteReason === 'Something else' ? '*' : '(OPTIONAL)'}
                  </label>
                  <textarea
                    id="delete-account-details"
                    rows={2}
                    value={deleteDetails}
                    onChange={(e) => setDeleteDetails(e.target.value)}
                    placeholder="Share what could have been better or why you are deleting your account..."
                    className="w-full neo-input rounded-xl p-3 text-xs sm:text-sm font-semibold text-black placeholder:text-black/45 resize-none bg-white"
                  />
                </div>

                {/* Permanent Supabase Data Wipe Warning */}
                <div className="p-3.5 rounded-2xl bg-[#FFF0F3] border-2 border-black space-y-2">
                  <div className="flex items-center gap-2 text-[#D90429] font-condensed font-black text-sm uppercase">
                    <AlertTriangle className="w-4 h-4 shrink-0 stroke-[2.5]" />
                    <span>WHAT WILL BE DELETED IN SUPABASE</span>
                  </div>
                  <p className="text-xs font-semibold text-black/80 leading-relaxed">
                    Continuing will permanently delete your profile (<strong>@{user.handle.replace(/^@/, '')}</strong>), active &amp; past broadcasts, broadcast pings, BlindHub RSVPs, and chat messages directly from our live Supabase database. This cannot be undone.
                  </p>
                  <div>
                    <label
                      htmlFor="delete-confirm-handle"
                      className="block text-[11px] font-extrabold uppercase text-black mb-1"
                    >
                      Type <span className="text-[#D90429]">DELETE</span> or your handle{' '}
                      <span className="text-[#D90429]">@{user.handle.replace(/^@/, '')}</span> to confirm:
                    </label>
                    <input
                      id="delete-confirm-handle"
                      type="text"
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder={`Type DELETE or @${user.handle.replace(/^@/, '')}`}
                      className="w-full neo-input rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-black bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={() => setIsDeleteAccountModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-white text-black border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-sm uppercase cursor-pointer"
              >
                CANCEL &amp; KEEP ACCOUNT
              </button>

              <button
                type="button"
                disabled={
                  isDeletingAccount ||
                  !deleteReason ||
                  (deleteReason === 'Something else' && !deleteDetails.trim()) ||
                  (deleteConfirmText.trim().toLowerCase() !== 'delete' &&
                    deleteConfirmText.trim().toLowerCase().replace(/^@/, '') !==
                      (user.handle || '').trim().toLowerCase().replace(/^@/, ''))
                }
                onClick={async () => {
                  if (!deleteReason) return;
                  triggerHaptic('medium');
                  setIsDeletingAccount(true);
                  try {
                    if (onDeleteAccount) {
                      const ok = await onDeleteAccount(deleteReason, deleteDetails.trim());
                      if (ok) {
                        setIsDeleteAccountModalOpen(false);
                      }
                    } else {
                      setIsDeleteAccountModalOpen(false);
                      onLogout();
                    }
                  } finally {
                    setIsDeletingAccount(false);
                  }
                }}
                className="px-5 py-2.5 rounded-xl bg-[#FF4D4D] text-white border-2 border-black shadow-[3px_3px_0px_#000] font-condensed font-black text-sm uppercase flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:bg-[#D90429]"
              >
                <Trash2 className="w-4 h-4 stroke-[2.5]" />
                <span>
                  {isDeletingAccount
                    ? 'DELETING FROM SUPABASE...'
                    : 'PERMANENTLY DELETE ACCOUNT'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

