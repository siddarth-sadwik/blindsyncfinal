import React, { useState, useEffect } from 'react';
import {
  ThumbsUp,
  Lock,
  CheckCircle2,
  MapPin,
  X,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from 'lucide-react';
import {
  BlindDateEntry,
  BroadcastItem,
  UserProfile,
} from '../types';
import { CustomPlaceholderBox } from './CustomPlaceholderBox';
import {
  fetchUserBlindHubRsvpsFromSupabase,
  isSupabaseConfigured,
  supabase,
  syncBlindEventRegistrationToSupabase,
} from '../supabaseClient';

interface BlindHubViewProps {
  user: UserProfile;
  waitlist: BlindDateEntry[];
  broadcasts?: BroadcastItem[];
  selectedStateCity: string;
  selectedArea: string;
  onRegisterBlindDate: (payload: {
    genderCategory: 'Boys' | 'Girls' | 'Transgender';
    preferredArea: string;
    note: string;
  }) => Promise<void>;
  onOpenChatRoom: (roomId: string) => void;
  onOpenCreateBroadcast: () => void;
}

const DEMOGRAPHIC_TABS = ['All Areas', 'Boys', 'Girls', 'Transgender'] as const;

export const BINARY_INTAKE_LINKS = {
  blindDate: 'https://binary.so/alkNddA',
  blindSneakOut: 'https://binary.so/TiesM0B',
  blindOnlineMeet: 'https://binary.so/Un7RHD6',
  allFriendsMeet: 'https://binary.so/s13Mvrm',
  hostBlindEvent: 'https://binary.so/d9GvGIk',
} as const;

function computeSecondsUntilFirstBlindHubEvent(): number {
  const now = new Date();
  const currentYear = now.getFullYear();
  let target = new Date(currentYear, 10, 22, 18, 0, 0, 0); // Nov 22nd, 6:00 PM
  if (target.getTime() <= now.getTime()) {
    target = new Date(currentYear + 1, 10, 22, 18, 0, 0, 0);
  }
  return Math.max(3600, Math.floor((target.getTime() - now.getTime()) / 1000));
}

export const BlindHubView: React.FC<BlindHubViewProps> = ({
  user,
  waitlist,
  selectedArea,
  onRegisterBlindDate,
}) => {
  const [subView, setSubView] = useState<'hub' | 'waitlist'>('hub');
  const [showRegModal, setShowRegModal] = useState(false);
  const [showHostRules, setShowHostRules] = useState(false);
  const [demographicTab, setDemographicTab] =
    useState<(typeof DEMOGRAPHIC_TABS)[number]>('All Areas');
  const [areaFilter, setAreaFilter] = useState('All');

  const [rsvpMap, setRsvpMap] = useState<Record<string, boolean>>({});

  const handleHostEventClick = () => {
    void handleRsvpCategory('Host a Blind Event');
    window.open(BINARY_INTAKE_LINKS.hostBlindEvent, '_blank', 'noopener,noreferrer');
  };

  // Load user RSVPs directly from Supabase `blind_events_registrations`
  useEffect(() => {
    let active = true;
    const loadRsvpsFromSupabase = async () => {
      if (!isSupabaseConfigured || !user.id) return;
      try {
        const { data, error } = await supabase
          .from('blind_events_registrations')
          .select('*')
          .eq('user_id', user.id);

        if (!error && Array.isArray(data) && data.length > 0) {
          const nextRsvps: Record<string, boolean> = {};
          for (const row of data) {
            const cat = String(row.event_category || '').trim();
            if (cat) nextRsvps[cat] = true;
          }
          if (active) setRsvpMap(nextRsvps);
          return;
        }
      } catch {
        // Fall through to deterministic UUID lookup helper
      }

      const fallbackMap = await fetchUserBlindHubRsvpsFromSupabase(user);
      if (active && Object.keys(fallbackMap).length > 0) {
        setRsvpMap(fallbackMap);
      }
    };

    void loadRsvpsFromSupabase();
    return () => {
      active = false;
    };
  }, [user.id, user.handle]);

  const handleRsvpCategory = async (categoryName: string) => {
    setRsvpMap((prev) => ({ ...prev, [categoryName]: true }));
    await syncBlindEventRegistrationToSupabase({
      userProfile: user,
      eventCategory: categoryName,
      area: selectedArea || user.locality || 'Gachibowli',
      eventDate: new Date().toISOString().slice(0, 10),
      status: 'registered',
    });
  };

  const [genderCategory, setGenderCategory] = useState<'Boys' | 'Girls' | 'Transgender'>(
    user.gender === 'FEMALE' ? 'Girls' : user.gender === 'NON-BINARY' ? 'Transgender' : 'Boys'
  );
  const [preferredArea, setPreferredArea] = useState(
    selectedArea || 'Gachibowli'
  );
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    computeSecondsUntilFirstBlindHubEvent()
  );
  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : s));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const days = Math.floor(secondsLeft / 86400);
  const hours = Math.floor((secondsLeft % 86400) / 3600);
  const mins = Math.floor((secondsLeft % 3600) / 60);

  const handleConfirmSubmitted = async () => {
    setSubmitting(true);
    try {
      await handleRsvpCategory('Blind Dates');
      await onRegisterBlindDate({
        genderCategory,
        preferredArea: preferredArea.trim() || selectedArea || 'Gachibowli',
        note:
          note.trim() ||
          user.bio ||
          'Up for specialty coffee, good conversations, or weekend bistro plans!',
      });
      setShowRegModal(false);
      setSubView('waitlist');
      setDemographicTab(genderCategory);
    } finally {
      setSubmitting(false);
    }
  };

  const filteredWaitlist = waitlist.filter((entry) => {
    const matchesDemo =
      demographicTab === 'All Areas' || entry.genderCategory === demographicTab;
    const matchesArea =
      areaFilter === 'All' ||
      entry.area.toLowerCase().includes(areaFilter.toLowerCase());
    return matchesDemo && matchesArea;
  });

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      {/* 1. COMPACT TOP NAVIGATION BAR WHEN IN WAITLIST SUBVIEW */}
      {subView === 'waitlist' && (
        <div className="bg-[#FFF9E6] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] px-4 py-2.5 flex items-center justify-between rounded-2xl">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSubView('hub')}
              aria-label="Back to Blind Hub"
              className="w-8 h-8 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-condensed font-black text-lg leading-none text-black cursor-pointer hover:bg-[#FFB800]"
            >
              &lt;
            </button>
            <h1 className="font-marker text-xl sm:text-2xl uppercase tracking-wide text-black">
              WEEKEND BLINDOUT WAITING LIST
            </h1>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-black text-[#88FF22] border-2 border-black font-mono-num text-xs font-extrabold">
            ⏳ {days}D {hours}H {mins}M
          </span>
        </div>
      )}

      {/* PRIMARY VIEW: BLIND HUB */}
      {subView === 'hub' && (
        <div className="space-y-4">
          {/* 1. UNIFIED HERO BANNER: BROADCAST #001 + COUNTDOWN + STRICT GATE */}
          <div className="neo-card rounded-[24px] p-5 bg-[#FFF9E6] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="px-3 py-1 rounded-full bg-[#FFB800] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase text-black">
                ⚡ BROADCAST #001: BLINDHUB EXCLUSIVE
              </span>

              <div className="px-3 py-1 rounded-xl bg-black text-[#88FF22] border-2 border-black font-mono-num text-xs font-extrabold flex items-center gap-1.5">
                <span>⏳ {days}D</span>
                <span>:</span>
                <span>{hours}H</span>
                <span>:</span>
                <span>{mins}M</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-0.5">
              <div className="space-y-1">
                <h1 className="font-marker text-2xl sm:text-3xl uppercase tracking-wide text-black leading-none">
                  First BlindHub Event: Nov 22nd!
                </h1>
                <p className="text-xs sm:text-sm font-extrabold text-[#FF4081]">
                  Registrations close on Nov 19th! (Strict Gate)
                </p>
                <p className="text-xs font-semibold text-black/75">
                  Curated off-day mystery drops in {selectedArea || 'Hyderabad'}. Pick your mode below to lock your spot.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSubView('waitlist')}
                  className="rounded-xl py-2.5 px-3.5 bg-white border-2 border-black shadow-[3px_3px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase text-black hover:bg-[#FFB800] cursor-pointer whitespace-nowrap"
                >
                  WAITLIST ({waitlist.length})
                </button>
                <a
                  href={BINARY_INTAKE_LINKS.blindDate}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void handleRsvpCategory('Blind Dates')}
                  className="neo-btn-orange rounded-xl py-2.5 px-4 font-condensed font-black text-sm sm:text-base tracking-wide uppercase cursor-pointer whitespace-nowrap text-center no-underline"
                >
                  REGISTER NOW! ➔
                </a>
              </div>
            </div>
          </div>

          {/* 2. SYMMETRICAL 2x2 BENTO GRID FOR ALL 4 BLINDHUB MODES */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Mode 1: Blind Dates (18+) */}
            <div className="neo-card rounded-[24px] p-4 bg-[#FFF9E6] flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <CustomPlaceholderBox
                  variant="blind_date_dining"
                  label="GOOD CAFE / BISTRO"
                  color="#FFE8D6"
                  heightClass="h-28"
                />
                <div>
                  <div className="flex items-center justify-between gap-1.5 mb-0.5">
                    <span className="text-[10px] font-extrabold uppercase text-[#FF4081]">
                      18+ VERIFIED • BLURRED PHOTO
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubView('waitlist')}
                      className="text-[10px] font-extrabold underline text-[#0052FF] cursor-pointer"
                    >
                      Waitlist ({waitlist.length})
                    </button>
                  </div>
                  <h3 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black leading-tight">
                    Blind Dates (18+)
                  </h3>
                  <p className="text-xs font-semibold text-black/75 mt-0.5 leading-snug">
                    Planned at a nearby good cafe or bistro. Your photo stays safely blurred until match day!
                  </p>
                </div>
              </div>

              <a
                href={BINARY_INTAKE_LINKS.blindDate}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleRsvpCategory('Blind Dates')}
                className={`w-full rounded-xl py-2.5 px-4 font-condensed font-black text-base sm:text-lg uppercase tracking-wide border-2 border-black shadow-[3px_3px_0_#000] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer text-center block no-underline ${
                  rsvpMap['Blind Dates'] || user.registeredBlindDate
                    ? 'bg-[#88FF22] text-black'
                    : 'bg-[#FF5500] text-black'
                }`}
              >
                {rsvpMap['Blind Dates'] || user.registeredBlindDate
                  ? "✓ I'M IN (RSVP'D) ➔"
                  : 'REGISTER NOW! ➔'}
              </a>
            </div>

            {/* Mode 2: BlindSynced Sneak Outs */}
            <div className="neo-card rounded-[24px] p-4 bg-[#FFF9E6] flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <CustomPlaceholderBox
                  variant="blind_sneak_out"
                  label="INSTANT LINKUP"
                  color="#FEF3C7"
                  heightClass="h-28"
                />
                <div>
                  <span className="block text-[10px] font-extrabold uppercase text-[#FF5500] mb-0.5">
                    SPONTANEOUS • NIGHT &amp; WEEKEND
                  </span>
                  <h3 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black leading-tight">
                    BlindSynced Sneak Outs
                  </h3>
                  <p className="text-xs font-semibold text-black/75 mt-0.5 leading-snug">
                    Spontaneous late-night chai, street food runs &amp; instant local cafe linkups.
                  </p>
                </div>
              </div>

              <a
                href={BINARY_INTAKE_LINKS.blindSneakOut}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleRsvpCategory('BlindSynced Sneak Outs')}
                className={`w-full rounded-xl py-2.5 px-4 font-condensed font-black text-base sm:text-lg uppercase tracking-wide border-2 border-black shadow-[3px_3px_0_#000] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer text-center block no-underline ${
                  rsvpMap['BlindSynced Sneak Outs']
                    ? 'bg-[#88FF22] text-black'
                    : 'bg-[#FF5500] text-black'
                }`}
              >
                {rsvpMap['BlindSynced Sneak Outs']
                  ? "✓ I'M IN (RSVP'D) ➔"
                  : 'REGISTER NOW! ➔'}
              </a>
            </div>

            {/* Mode 3: Blind Online Meets */}
            <div className="neo-card rounded-[24px] p-4 bg-[#FFF9E6] flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <CustomPlaceholderBox
                  variant="blind_online_meet"
                  label="AUDIO / VIDEO"
                  color="#F3E8FF"
                  heightClass="h-28"
                />
                <div>
                  <span className="block text-[10px] font-extrabold uppercase text-[#0052FF] mb-0.5">
                    SPEED VIBE • VOICE &amp; VIDEO
                  </span>
                  <h3 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black leading-tight">
                    Blind Online Meets
                  </h3>
                  <p className="text-xs font-semibold text-black/75 mt-0.5 leading-snug">
                    Voice &amp; speed-vibe rooms with nearby members before heading out in person.
                  </p>
                </div>
              </div>

              <a
                href={BINARY_INTAKE_LINKS.blindOnlineMeet}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleRsvpCategory('Blind Online Meets')}
                className={`w-full rounded-xl py-2.5 px-4 font-condensed font-black text-base sm:text-lg uppercase tracking-wide border-2 border-black shadow-[3px_3px_0_#000] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer text-center block no-underline ${
                  rsvpMap['Blind Online Meets']
                    ? 'bg-[#88FF22] text-black'
                    : 'bg-[#FF5500] text-black'
                }`}
              >
                {rsvpMap['Blind Online Meets']
                  ? "✓ I'M IN (RSVP'D) ➔"
                  : 'REGISTER NOW! ➔'}
              </a>
            </div>

            {/* Mode 4: All BlindSync Community Meet Up! */}
            <div className="neo-card rounded-[24px] p-4 bg-[#FFF9E6] flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <CustomPlaceholderBox
                  variant="blind_friend_1v1"
                  label="COMMUNITY MEET UP"
                  color="#E0F2FE"
                  heightClass="h-28"
                />
                <div>
                  <span className="block text-[10px] font-extrabold uppercase text-emerald-700 mb-0.5">
                    CITYWIDE MIXER • GROUP HANGOUT
                  </span>
                  <h3 className="font-condensed font-black text-xl sm:text-2xl uppercase text-black leading-tight">
                    All BlindSync Community Meet Up!
                  </h3>
                  <p className="text-xs font-semibold text-black/75 mt-0.5 leading-snug">
                    Connect with the entire local BlindSync community for curated social hangouts, games &amp; cafes.
                  </p>
                </div>
              </div>

              <a
                href={BINARY_INTAKE_LINKS.allFriendsMeet}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleRsvpCategory('All BlindSync Community Meet Up')}
                className={`w-full rounded-xl py-2.5 px-4 font-condensed font-black text-base sm:text-lg uppercase tracking-wide border-2 border-black shadow-[3px_3px_0_#000] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none cursor-pointer text-center block no-underline ${
                  rsvpMap['All BlindSync Community Meet Up']
                    ? 'bg-[#88FF22] text-black'
                    : 'bg-[#FF5500] text-black'
                }`}
              >
                {rsvpMap['All BlindSync Community Meet Up']
                  ? "✓ I'M IN (RSVP'D) ➔"
                  : 'REGISTER NOW! ➔'}
              </a>
            </div>
          </div>

          {/* 3. FEATURED ACTION CARD: HOST A BLIND EVENT CTA */}
          <section
            aria-label="Host a Blind Event"
            className="neo-card rounded-[24px] p-5 bg-[#FFF9E6] space-y-3.5 relative overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="px-3 py-1 rounded-full bg-[#88FF22] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase text-black inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-black stroke-[2.5]" />
                <span>Earn 85% Per Ticket</span>
              </span>

              <span className="px-2.5 py-0.5 rounded-lg bg-white border-2 border-black font-condensed font-extrabold text-[11px] uppercase text-[#0052FF]">
                VERIFIED 18+ SQUADS • UPI PAYOUT
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1">
                <h2 className="font-condensed font-black text-2xl sm:text-3xl uppercase tracking-tight text-black leading-none">
                  Host a Blind Event
                </h2>
                <p className="text-xs sm:text-sm font-semibold text-black/80 leading-relaxed">
                  Pitch a movie watch party, turf game, or café meetup. Set your entry fee, let BlindSync match verified 18+ squads, and receive 85% of every ticket sold (15% platform commission).
                </p>
              </div>

              <div className="shrink-0">
                <button
                  type="button"
                  onClick={handleHostEventClick}
                  className="w-full sm:w-auto neo-btn-orange rounded-xl py-3 px-5 font-condensed font-black text-base sm:text-lg tracking-wide uppercase cursor-pointer whitespace-nowrap text-center"
                >
                  Pitch &amp; Host →
                </button>
              </div>
            </div>

            <div className="pt-1 border-t-2 border-black/10">
              <button
                type="button"
                onClick={() => setShowHostRules((prev) => !prev)}
                aria-expanded={showHostRules}
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0052FF] hover:text-black underline cursor-pointer transition-colors"
              >
                <span>View Host Rules &amp; Payout Terms</span>
                {showHostRules ? (
                  <ChevronUp className="w-3.5 h-3.5 stroke-[2.5]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 stroke-[2.5]" />
                )}
              </button>

              {showHostRules && (
                <div className="mt-3 p-3.5 rounded-2xl bg-white border-2 border-black shadow-[3px_3px_0px_#000000] space-y-2.5 text-xs text-black/85">
                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#88FF22] border border-black font-condensed font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <p className="leading-snug">
                      <strong className="font-extrabold text-black">
                        85% Host / 15% Platform Split:
                      </strong>{' '}
                      BlindSync collects ticket fees and transfers your 85% payout via UPI within 24 hours after the event starts.
                    </p>
                  </div>

                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#FFB800] border border-black font-condensed font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <p className="leading-snug">
                      <strong className="font-extrabold text-black">
                        18+ Verified Public Venues Only:
                      </strong>{' '}
                      Must be hosted at verified public venues (theaters, cafés, turfs, malls, parks). No private residences or isolated locations.
                    </p>
                  </div>

                  <div className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#FF5500] border border-black font-condensed font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                      3
                    </span>
                    <p className="leading-snug">
                      <strong className="font-extrabold text-black">
                        Zero Hidden Charges &amp; Zero No-Show Policy:
                      </strong>{' '}
                      Deliver everything promised in the entry fee; canceling within 12 hours or no-showing triggers a 100% attendee refund and host ban.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* SECONDARY VIEW: WEEKEND BLINDOUT WAITING LIST & REGISTRATION */}
      {subView === 'waitlist' && (
        <div className="space-y-4">
          <div className="neo-card rounded-[24px] p-5 bg-[#FFF9E6] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-condensed font-black text-2xl sm:text-3xl uppercase text-black">
                BLIND DATE (18+) WAITING LIST ({filteredWaitlist.length})
              </h2>
              {user.registeredBlindDate && (
                <span className="px-3 py-1 rounded-full bg-[#88FF22] border-2 border-black font-condensed font-black text-xs uppercase text-black">
                  STATUS: WAITING ✓
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm font-medium text-black/80">
              Planned once a week on a fine day at a nearby place to all — a good cafe/bistro. All photos stay blurred for privacy until match day!
            </p>

            <button
              type="button"
              onClick={() => setShowRegModal(true)}
              className="w-full neo-btn-orange rounded-xl py-3 px-4 font-condensed font-black text-base sm:text-lg uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <ThumbsUp className="w-4 h-4 stroke-[2.5]" />
              <span>[ 📝 CLICK TO REGISTER ➔ JOIN THE WAITING LIST ⏳ ]</span>
            </button>
          </div>

          {/* DEMOGRAPHIC FILTER TABS: [ ALL AREAS ] | [ BOYS ] | [ GIRLS ] | [ TRANSGENDER ] */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {DEMOGRAPHIC_TABS.map((tab) => {
                const active = demographicTab === tab;
                const label =
                  tab === 'All Areas' ? '[ ALL ]' : `[ ${tab.toUpperCase()} ]`;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setDemographicTab(tab)}
                    className={`px-3.5 py-1.5 rounded-full font-condensed font-black text-sm border-2 border-black shadow-[2px_2px_0px_#000] cursor-pointer transition-colors whitespace-nowrap ${
                      active ? 'bg-[#FF4081] text-white' : 'bg-[#FFF9E6] text-black'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 bg-[#FFF9E6] border-2 border-black rounded-full px-3 py-1 shadow-[2px_2px_0px_#000]">
              <MapPin className="w-3.5 h-3.5 text-[#FF5500]" />
              <select
                id="blindhub-area-filter"
                name="areaFilter"
                aria-label="Filter waitlist by area"
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="bg-transparent text-xs font-bold focus:outline-none cursor-pointer"
              >
                <option value="All">All Nearby Cafe / Bistro Spots</option>
                <option value="Cafe">Good Cafe / Bistro</option>
                <option value="Central">Central Hub</option>
              </select>
            </div>
          </div>

          {filteredWaitlist.length === 0 ? (
            <div className="neo-card rounded-[24px] p-6 bg-[#FFF9E6] text-black text-center space-y-2.5">
              <h3 className="font-condensed font-black text-2xl uppercase text-black">
                NO WAITLIST REGISTRATIONS YET
              </h3>
              <p className="text-xs sm:text-sm font-semibold text-black/75 max-w-md mx-auto">
                Be the first to register for this week&apos;s Weekend Blindout! Your photo remains safely blurred until match day.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {filteredWaitlist.map((entry, idx) => {
                const unmaskPct = entry.unmaskProgress ?? (62 + ((idx * 11) % 30));
                return (
                  <div
                    key={entry.id}
                    className="neo-card rounded-[24px] p-4 bg-[#FFF9E6] flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="relative w-16 h-16 rounded-2xl border-2 border-black shadow-[2px_2px_0px_#000] overflow-hidden shrink-0 bg-slate-900 flex items-center justify-center">
                        <div
                          className="w-full h-full flex items-center justify-center font-condensed font-black text-white text-xl blur-md scale-125"
                          style={{ backgroundColor: entry.auraColor }}
                        >
                          {entry.displayName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="absolute inset-0 bg-black/35 flex flex-col items-center justify-center text-white">
                          <Lock className="w-4 h-4" />
                          <span className="text-[9px] font-extrabold uppercase mt-0.5">BLURRED</span>
                        </div>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between text-[11px] font-bold text-[#0052FF]">
                          <span>
                            [{entry.genderCategory.toUpperCase()}] • {entry.area}
                          </span>
                          <span className="text-black/60">{entry.submittedAt}</span>
                        </div>
                        <h3 className="font-condensed font-black text-xl text-black truncate">
                          {entry.displayName}
                        </h3>
                        <p className="text-xs font-semibold text-black/65">
                          @•••••••• (Blurred until match day)
                        </p>
                      </div>
                    </div>

                    <p className="text-xs font-medium text-black/85 line-clamp-2">
                      &ldquo;{entry.bio}&rdquo;
                    </p>

                    {/* Unmask Progress Indicator */}
                    <div className="p-2.5 rounded-xl bg-white border-2 border-black space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-extrabold uppercase">
                        <span className="text-black">UNMASK PROGRESS</span>
                        <span className="text-[#FF5500] font-mono-num">{unmaskPct}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-black/15 overflow-hidden border border-black/30">
                        <div
                          className="h-full bg-[#FF5500] rounded-full transition-all"
                          style={{ width: `${unmaskPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="pt-1 border-t border-black/15 flex items-center justify-between text-[11px] font-bold">
                      <span className="text-emerald-800 flex items-center gap-1 uppercase">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Status: {entry.status || 'waiting'}
                      </span>
                      <span className="text-black/75 truncate max-w-[160px]">
                        {entry.vibes.slice(0, 2).join(' · ')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* REGISTRATION MODAL */}
      {showRegModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto no-scrollbar">
          <div className="w-full max-w-md neo-card rounded-[26px] p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-marker text-xl sm:text-2xl uppercase text-black">
                BLIND DATE (18+) REGISTRATION
              </h3>
              <button
                type="button"
                onClick={() => setShowRegModal(false)}
                className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-condensed font-bold text-sm uppercase mb-1">
                  DEMOGRAPHIC FILTER TAB
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Boys', 'Girls', 'Transgender'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setGenderCategory(cat)}
                      className={`py-1.5 px-2 rounded-xl font-condensed font-bold text-sm border-2 border-black cursor-pointer ${
                        genderCategory === cat
                          ? 'bg-[#FF4081] text-white'
                          : 'bg-white text-black'
                      }`}
                    >
                      [ {cat.toUpperCase()} ]
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="blindhub-preferred-area"
                  className="block font-condensed font-bold text-sm uppercase mb-1"
                >
                  PREFERRED VENUE / CAFE SPOT
                </label>
                <input
                  id="blindhub-preferred-area"
                  name="preferredArea"
                  type="text"
                  value={preferredArea}
                  onChange={(e) => setPreferredArea(e.target.value)}
                  placeholder="Nearby Place to All • Good Cafe/Bistro"
                  className="w-full neo-input rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <div>
                <label
                  htmlFor="blindhub-applicant-note"
                  className="block font-condensed font-bold text-sm uppercase mb-1"
                >
                  APPLICANT NOTE
                </label>
                <input
                  id="blindhub-applicant-note"
                  name="note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Share a quick one-liner about your ideal cafe/bistro plan..."
                  className="w-full neo-input rounded-xl px-3.5 py-2 text-sm font-medium placeholder:text-black/45"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirmSubmitted}
              className="w-full neo-btn-orange rounded-2xl py-3.5 px-5 font-condensed font-black text-xl uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <ThumbsUp className="w-5 h-5 stroke-[2.5]" />
              <span>{submitting ? 'UPDATING STATUS...' : '[ 👍 SUBMITTED ]'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
