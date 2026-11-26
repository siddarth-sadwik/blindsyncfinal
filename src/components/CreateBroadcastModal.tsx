import React, { useState } from 'react';
import {
  MapPin,
  Calendar,
  Minus,
  Plus,
  Zap,
  X,
  Search,
  Link2,
  FileText,
  Check,
  AlertCircle,
  Clock,
  Users,
} from 'lucide-react';
import { BroadcastAudienceFilter, BroadcastItem } from '../types';

/**
 * Regex validation for Google Maps links:
 * Matches any string containing a valid 'maps.app.goo.gl', 'goo.gl/maps',
 * 'google.com/maps', 'maps.google.com', or regional 'google.co.xx/maps' link
 * (including mobile Google Maps share text that prefixes the place name before the URL).
 */
export const GOOGLE_MAPS_URL_REGEX =
  /(?:https?:\/\/)?(?:(?:www\.)?google\.(?:com|co\.[a-z]{2}|[a-z]{2,3})\/maps|maps\.google\.(?:com|co\.[a-z]{2}|[a-z]{2,3})|maps\.app\.goo\.gl|goo\.gl\/maps)(?:\/|\?|$)[^\s]*/i;

export function extractGoogleMapsUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const match = trimmed.match(GOOGLE_MAPS_URL_REGEX);
  if (!match) return null;
  const matchedUrl = match[0].trim();
  return matchedUrl.startsWith('http://') || matchedUrl.startsWith('https://')
    ? matchedUrl
    : `https://${matchedUrl}`;
}

export function isValidGoogleMapsUrl(rawUrl: string): boolean {
  return extractGoogleMapsUrl(rawUrl) !== null;
}

const DURATION_PRESETS = [2, 4, 8, 12, 16] as const;

interface CreateBroadcastModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLocality: string;
  defaultCity: string;
  userGender?: string;
  initialVenue?: string;
  initialMapUri?: string;
  initialCategory?: string;
  onShowToast?: (msg: string, variant?: 'success' | 'error') => void;
  onCreate: (payload: {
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
    duration_hours: number;
    expires_at: string;
    audience_filter: BroadcastAudienceFilter;
    status: 'active';
  }) => Promise<void>;
}

const ALL_CATEGORIES: Array<{ label: string; tag: string }> = [
  { label: 'Watch Parties', tag: 'Cinema & Movies' },
  { label: 'Turf & Sports', tag: 'Turf & Match' },
  { label: 'Cafés', tag: 'Cafe / Bistro' },
  { label: 'Fitness', tag: 'Gym & Workout' },
  { label: 'Coffee', tag: 'Cafe / Bistro' },
  { label: 'Tech', tag: 'Co-working & Dev' },
  { label: 'Music', tag: 'Live Jam & Gigs' },
  { label: 'Sports', tag: 'Match' },
  { label: 'Pickleball', tag: 'Rally' },
  { label: 'Badminton', tag: 'Court' },
  { label: 'Turf Cricket', tag: 'Turf' },
  { label: 'Social', tag: 'Hangout' },
  { label: 'Movies', tag: 'Cinema' },
  { label: 'Late-Night Chai', tag: 'Chai' },
  { label: 'Board Games', tag: 'Games' },
];

export const CreateBroadcastModal: React.FC<CreateBroadcastModalProps> = ({
  isOpen,
  onClose,
  defaultLocality,
  defaultCity,
  userGender = 'MALE',
  initialVenue = '',
  initialMapUri = '',
  initialCategory = '',
  onShowToast,
  onCreate,
}) => {
  const [category, setCategory] = useState<string>(initialCategory || 'Coffee');
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [venue, setVenue] = useState(initialVenue || '');
  const [venueMapUri, setVenueMapUri] = useState(initialMapUri || '');
  const [scheduledTime, setScheduledTime] = useState('TODAY, 6:30 PM');
  const [spotsNeeded, setSpotsNeeded] = useState(3);
  const [joinMode, setJoinMode] = useState<'instant' | 'request'>('request');
  const [selectedAudience, setSelectedAudience] = useState<BroadcastAudienceFilter>('all');
  const [selectedDuration, setSelectedDuration] = useState<number>(4);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (isOpen) {
      if (initialVenue) setVenue(initialVenue);
      if (initialMapUri) setVenueMapUri(initialMapUri);
      if (initialCategory) setCategory(initialCategory);
    }
  }, [isOpen, initialVenue, initialMapUri, initialCategory]);

  const normalizedGender = String(userGender || 'MALE').trim().toUpperCase();
  const isFemaleUser = normalizedGender === 'F' || normalizedGender === 'FEMALE';
  const exclusiveAudienceValue: BroadcastAudienceFilter = isFemaleUser
    ? 'girls_only'
    : 'boys_only';
  const exclusiveAudienceLabel = isFemaleUser ? 'Girls Only' : 'Boys Only';

  const effectiveAudience: BroadcastAudienceFilter =
    selectedAudience === 'all' ? 'all' : exclusiveAudienceValue;

  if (!isOpen) return null;

  const filteredCategories = ALL_CATEGORIES.filter(
    (c) =>
      c.label.toLowerCase().includes(categorySearchQuery.trim().toLowerCase()) ||
      c.tag.toLowerCase().includes(categorySearchQuery.trim().toLowerCase())
  );

  const quickVenues = [
    {
      tag: '[Nearby Place to All]',
      venue: 'Central Hub (Nearby Place to All)',
      mapLink: 'https://www.google.com/maps/search/?api=1&query=Central+Cafe+Bistro',
    },
    {
      tag: '[Good Cafe / Bistro]',
      venue: 'Artisan Coffee & Bistro',
      mapLink: 'https://www.google.com/maps/search/?api=1&query=Artisan+Coffee+Bistro',
    },
    {
      tag: '[Indoor Arena]',
      venue: 'City Indoor Badminton & Pickleball Arena',
      mapLink: 'https://maps.app.goo.gl/IndoorSportsArenaHub',
    },
  ];

  const hasMapLinkInput = venueMapUri.trim().length > 0;
  const mapLinkIsValid = hasMapLinkInput && isValidGoogleMapsUrl(venueMapUri);

  const triggerValidationError = (msg: string) => {
    setErrorMessage(msg);
    if (onShowToast) {
      onShowToast(msg, 'error');
    }
  };

  const handlePasteMapUri = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pastedText = e.clipboardData.getData('text');
    if (!pastedText) return;
    const trimmed = pastedText.trim();
    const extracted = extractGoogleMapsUrl(trimmed);
    if (trimmed && !extracted) {
      triggerValidationError(
        "Invalid Google Maps URL! Please paste a valid 'maps.app.goo.gl' or 'google.com/maps' link."
      );
    } else {
      setErrorMessage(null);
    }
  };

  const handleBlurMapUri = () => {
    const trimmed = venueMapUri.trim();
    if (!trimmed) return;
    const extracted = extractGoogleMapsUrl(trimmed);
    if (!extracted) {
      triggerValidationError(
        "Invalid Google Maps URL! Please enter a valid 'maps.app.goo.gl' or 'google.com/maps' link."
      );
    } else if (extracted !== trimmed) {
      setVenueMapUri(extracted);
      setErrorMessage(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const activeCategory = categorySearchQuery.trim() || category.trim() || 'Coffee';
    const finalTitle =
      title.trim() ||
      (description.trim()
        ? description.trim().slice(0, 45)
        : `${activeCategory} Meetup`);

    const finalVenue =
      venue.trim() || defaultLocality || 'Good Cafe / Bistro (Nearby Place to All)';

    const trimmedLink = venueMapUri.trim();
    if (trimmedLink && !isValidGoogleMapsUrl(trimmedLink)) {
      triggerValidationError(
        "Invalid Google Maps URL! Please enter a valid 'maps.app.goo.gl' or 'google.com/maps' link."
      );
      return;
    }

    let normalizedLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${finalVenue} ${defaultCity || ''}`.trim()
    )}`;

    if (trimmedLink) {
      const extracted = extractGoogleMapsUrl(trimmedLink);
      normalizedLink =
        extracted ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${trimmedLink} ${defaultCity || ''}`.trim()
        )}`;
    }

    if (
      !Number.isFinite(selectedDuration) ||
      selectedDuration < 1 ||
      selectedDuration > 16
    ) {
      triggerValidationError('Broadcast duration must be between 1 and 16 hours.');
      return;
    }

    const validatedDuration = Math.min(16, Math.max(1, Math.round(selectedDuration)));
    const expiresAtMs = Date.now() + validatedDuration * 60 * 60 * 1000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    setSubmitting(true);
    try {
      await onCreate({
        category: activeCategory,
        title: finalTitle,
        description:
          description.trim() ||
          `Joining for ${activeCategory} at ${finalVenue}.`,
        venue: finalVenue,
        venueMapUri: normalizedLink,
        area: defaultLocality || 'Nearby Place to All',
        city: defaultCity || 'All Cities',
        scheduledTime: scheduledTime.trim() || 'TODAY, 6:30 PM',
        targetTimestamp: expiresAtMs,
        spotsNeeded,
        joinMode,
        duration_hours: validatedDuration,
        expires_at: expiresAtIso,
        audience_filter: effectiveAudience,
        status: 'active',
      });
      setTitle('');
      setDescription('');
      setVenue('');
      setVenueMapUri('');
      setCategorySearchQuery('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0052FF]/95 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto no-scrollbar">
      <div className="w-full max-w-[460px] my-auto py-2">
        {/* Tilted Cream Banner Box */}
        <div className="relative mb-3.5 bg-[#FFF9E6] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] px-4 py-2.5 -rotate-1 flex items-center justify-between">
          <h2 className="font-marker text-2xl sm:text-[28px] uppercase tracking-wide text-black mx-auto">
            CREATE BROADCAST
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-7 h-7 rounded-full bg-white border-2 border-black flex items-center justify-center hover:bg-[#FF5500] hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4 stroke-[2.5]" />
          </button>
        </div>

        {/* Main Cream Card */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="neo-card rounded-[28px] p-5 sm:p-6 space-y-3.5 text-black"
        >
          {errorMessage && (
            <div className="p-3 rounded-xl bg-[#FFE4E6] border-2 border-black shadow-[2px_2px_0px_#000] flex items-center gap-2 text-xs font-extrabold text-black">
              <AlertCircle className="w-4 h-4 text-[#FF5500] shrink-0 stroke-[2.5]" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* CHOOSE CATEGORY WITH BUILT-IN SEARCHABLE INPUT FIELD */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="broadcast-category-search"
                className="font-condensed font-bold text-lg sm:text-xl uppercase tracking-wide"
              >
                CHOOSE CATEGORY
              </label>
              <span className="px-2.5 py-0.5 rounded-full bg-[#FFB800] border border-black font-condensed font-black text-xs uppercase text-black">
                Selected: {category}
              </span>
            </div>

            {/* Searchable Category Input Field */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-black/60 absolute left-3 top-1/2 -translate-y-1/2 stroke-[2.5]" />
                <input
                  id="broadcast-category-search"
                  name="categorySearchQuery"
                  type="text"
                  value={categorySearchQuery}
                  onChange={(e) => setCategorySearchQuery(e.target.value)}
                  placeholder="Type to filter or add a category (e.g., Coffee, Fitness, Tech, Music)..."
                  className="w-full rounded-xl border-2 border-black bg-white pl-9 pr-3 py-2 text-xs sm:text-sm font-bold text-black placeholder:text-black/45 focus:outline-none"
                />
              </div>
              {categorySearchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setCategory(categorySearchQuery.trim());
                    setCategorySearchQuery('');
                  }}
                  className="px-3 py-2 rounded-xl bg-[#FF5500] border-2 border-black font-condensed font-black text-xs uppercase text-black cursor-pointer shrink-0"
                >
                  USE &ldquo;{categorySearchQuery.trim().slice(0, 12)}&rdquo;
                </button>
              )}
            </div>

            {/* Filtered Interest Chips */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
              {filteredCategories.map((cat) => {
                const active = category.toLowerCase() === cat.label.toLowerCase();
                return (
                  <button
                    key={cat.label}
                    type="button"
                    onClick={() => setCategory(cat.label)}
                    className={`py-1.5 px-3.5 rounded-full font-bold text-xs sm:text-sm neo-btn-pill flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                      active ? 'bg-[#FF5500] text-black font-extrabold' : 'bg-white text-black'
                    }`}
                  >
                    <span>{cat.label}</span>
                    {active && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </button>
                );
              })}
              {filteredCategories.length === 0 && categorySearchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setCategory(categorySearchQuery.trim());
                    setCategorySearchQuery('');
                  }}
                  className="py-1.5 px-3.5 rounded-full font-bold text-xs sm:text-sm neo-btn-pill bg-[#FF5500] text-black flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <span>+ Set Custom Category: &ldquo;{categorySearchQuery.trim()}&rdquo;</span>
                </button>
              )}
            </div>
          </div>

          {/* WHAT'S THE PLAN? */}
          <div>
            <label
              htmlFor="broadcast-title-input"
              className="block font-condensed font-bold text-lg sm:text-xl uppercase tracking-wide mb-1"
            >
              WHAT&apos;S THE PLAN?
            </label>
            <input
              id="broadcast-title-input"
              name="title"
              type="text"
              maxLength={50}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Evening Coffee & Board Games or Badminton 2v2"
              className="w-full rounded-xl border-2 border-black bg-white px-3.5 py-2.5 text-sm sm:text-base font-bold text-black placeholder:text-black/45 focus:outline-none"
            />
            <div className="text-right mt-0.5 text-[11px] font-semibold text-black/70">
              {title.length}/50 characters
            </div>
          </div>

          {/* DEDICATED MULTI-LINE DESCRIPTION FIELD */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="broadcast-description-input"
                className="flex items-center gap-1.5 font-condensed font-bold text-lg sm:text-xl uppercase tracking-wide"
              >
                <FileText className="w-4 h-4 text-[#FF5500] stroke-[2.5]" />
                <span>DESCRIPTION</span>
              </label>
              <span className="text-[11px] font-semibold text-black/70">
                {description.length}/200 chars
              </span>
            </div>
            <textarea
              id="broadcast-description-input"
              name="description"
              rows={3}
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide specific details about your planned meetup: skill level, equipment, agenda, or what to bring..."
              className="w-full rounded-xl border-2 border-black bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-black placeholder:text-black/45 resize-none focus:outline-none"
            />
          </div>

          {/* WHERE? (Place Name Optional + Google Maps Link) */}
          <div className="p-3.5 rounded-2xl bg-white/80 border-2 border-black space-y-2.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="broadcast-venue-input"
                  className="font-condensed font-bold text-base sm:text-lg uppercase tracking-wide"
                >
                  WHERE? (PLACE NAME — OPTIONAL)
                </label>
                <span className="text-[10px] font-bold uppercase text-black/60">Optional</span>
              </div>
              <div className="relative">
                <MapPin className="w-4 h-4 text-black stroke-[2.3] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="broadcast-venue-input"
                  name="venue"
                  type="text"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="Good Cafe / Bistro — Nearby Place to All"
                  className="w-full rounded-xl border-2 border-black bg-white pl-9 pr-3 py-2 text-xs sm:text-sm font-bold text-black placeholder:text-black/45 focus:outline-none"
                />
              </div>
            </div>

            {/* GOOGLE MAPS URL LINK */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="broadcast-map-link-input"
                  className="font-condensed font-bold text-base sm:text-lg uppercase tracking-wide text-[#0052FF] flex items-center gap-1"
                >
                  <Link2 className="w-4 h-4 text-[#FF5500] stroke-[2.5]" />
                  <span>PASTE GOOGLE MAPS LINK *</span>
                </label>
                <span className="px-2 py-0.5 rounded bg-[#FF5500] text-black text-[10px] font-extrabold uppercase">
                  Mandatory
                </span>
              </div>
              <input
                id="broadcast-map-link-input"
                name="venueMapUri"
                type="url"
                value={venueMapUri}
                onPaste={handlePasteMapUri}
                onBlur={handleBlurMapUri}
                onChange={(e) => {
                  setVenueMapUri(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="https://maps.app.goo.gl/... or https://www.google.com/maps/..."
                className={`w-full rounded-xl border-2 bg-white px-3 py-2 text-xs sm:text-sm font-bold text-black placeholder:text-black/45 focus:outline-none ${
                  hasMapLinkInput && !mapLinkIsValid ? 'border-red-600' : 'border-black'
                }`}
              />
              {hasMapLinkInput && (
                <div className="mt-1 text-[11px] font-extrabold flex items-center gap-1">
                  {mapLinkIsValid ? (
                    <span className="text-emerald-700 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                      Valid Google Maps URL format
                    </span>
                  ) : (
                    <span className="text-red-600 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                      Must be a valid Google Maps link (maps.app.goo.gl or google.com/maps)
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {quickVenues.map((q) => (
                <button
                  key={q.tag}
                  type="button"
                  onClick={() => {
                    setVenue(q.venue);
                    setVenueMapUri(q.mapLink);
                    setErrorMessage(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#FFF9E6] border border-black hover:bg-[#FFB800] text-[11px] font-bold text-black cursor-pointer transition-colors"
                >
                  {q.tag}
                </button>
              ))}
            </div>
          </div>

          {/* WHEN? */}
          <div>
            <div className="flex items-center gap-2.5 mb-2">
              <label
                htmlFor="broadcast-scheduled-time-input"
                className="font-condensed font-bold text-lg sm:text-xl uppercase tracking-wide shrink-0"
              >
                WHEN?
              </label>
              <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-xl bg-white border-2 border-black">
                <Calendar className="w-4 h-4 text-[#FF5500] shrink-0" />
                <input
                  id="broadcast-scheduled-time-input"
                  name="scheduledTime"
                  type="text"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full bg-transparent font-bold text-sm sm:text-base text-black focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {['TODAY, 6:30 PM', 'Tomorrow, 7:00 AM', 'This Weekend, 7:30 PM'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setScheduledTime(preset)}
                  className={`px-3 py-1 rounded-full text-xs font-bold border border-black cursor-pointer ${
                    scheduledTime === preset ? 'bg-[#FFB800] text-black' : 'bg-white text-black'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* AUDIENCE SELECTOR & BEACON DURATION (1–16 HOURS MAX) */}
          <div className="p-3.5 rounded-2xl bg-white/80 border-2 border-black space-y-3">
            {/* Audience Selector */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-condensed font-bold text-base uppercase tracking-wide flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#FF5500] stroke-[2.5]" />
                  <span>AUDIENCE CHANNEL</span>
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#FFF9E6] border border-black text-[10px] font-extrabold uppercase">
                  {effectiveAudience === 'all' ? 'All (Public)' : exclusiveAudienceLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedAudience('all')}
                  className={`py-2 px-3 rounded-xl font-bold text-xs sm:text-sm border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    effectiveAudience === 'all'
                      ? 'bg-[#FFB800] text-black font-extrabold'
                      : 'bg-white text-black/80 hover:bg-[#FFF9E6]'
                  }`}
                >
                  <span>All (Public)</span>
                  {effectiveAudience === 'all' && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedAudience(exclusiveAudienceValue)}
                  className={`py-2 px-3 rounded-xl font-bold text-xs sm:text-sm border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    effectiveAudience === exclusiveAudienceValue
                      ? 'bg-[#FF5500] text-black font-extrabold'
                      : 'bg-white text-black/80 hover:bg-[#FFF9E6]'
                  }`}
                >
                  <span>{exclusiveAudienceLabel}</span>
                  {effectiveAudience === exclusiveAudienceValue && (
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  )}
                </button>
              </div>
            </div>

            {/* Duration Selector (1 to 16 Hours Max) */}
            <div className="pt-1 border-t border-black/15">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="broadcast-duration-slider"
                  className="font-condensed font-bold text-base uppercase tracking-wide flex items-center gap-1.5"
                >
                  <Clock className="w-4 h-4 text-[#0052FF] stroke-[2.5]" />
                  <span>BEACON DURATION (1–16H MAX)</span>
                </label>
                <span className="px-2.5 py-0.5 rounded-full bg-[#FF5500] border border-black font-condensed font-black text-xs uppercase text-black">
                  {selectedDuration} {selectedDuration === 1 ? 'Hour' : 'Hours'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5 mb-2">
                {DURATION_PRESETS.map((hrs) => {
                  const active = selectedDuration === hrs;
                  return (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => setSelectedDuration(hrs)}
                      className={`px-3 py-1 rounded-lg font-condensed font-black text-xs uppercase border border-black cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#FFB800] text-black shadow-[2px_2px_0px_#000]'
                          : 'bg-white text-black/80 hover:bg-[#FFF9E6]'
                      }`}
                    >
                      {hrs === 16 ? '16h max' : `${hrs}h`}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-extrabold text-black/70">1h</span>
                <input
                  id="broadcast-duration-slider"
                  name="duration_hours"
                  type="range"
                  min={1}
                  max={16}
                  step={1}
                  value={selectedDuration}
                  onChange={(e) => {
                    const val = Math.min(16, Math.max(1, Number(e.target.value) || 4));
                    setSelectedDuration(val);
                  }}
                  className="w-full accent-[#FF5500] cursor-pointer"
                />
                <span className="text-[11px] font-extrabold text-black/70">16h</span>
              </div>
            </div>
          </div>

          {/* SPOTS NEEDED & JOIN MODE */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <span className="block font-condensed font-bold text-base uppercase tracking-wide mb-1">
                SPOTS NEEDED
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSpotsNeeded(Math.max(1, spotsNeeded - 1))}
                  className="w-8 h-8 rounded-lg bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-bold cursor-pointer"
                >
                  <Minus className="w-4 h-4 stroke-[3]" />
                </button>
                <span className="font-bold text-lg px-2">[ {spotsNeeded} ]</span>
                <button
                  type="button"
                  onClick={() => setSpotsNeeded(Math.min(10, spotsNeeded + 1))}
                  className="w-8 h-8 rounded-lg bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                </button>
              </div>
            </div>

            <div>
              <label className="block font-condensed font-bold text-base uppercase tracking-wide mb-1">
                JOIN MODE
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setJoinMode('instant')}
                  className={`px-2.5 py-1.5 rounded-lg font-bold text-xs border border-black flex items-center gap-1 cursor-pointer ${
                    joinMode === 'instant' ? 'bg-[#FFB800] text-black' : 'bg-white text-black/80'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 fill-current text-[#FF5500]" />
                  <span>Instant</span>
                </button>

                <button
                  type="button"
                  onClick={() => setJoinMode('request')}
                  className={`px-2.5 py-1.5 rounded-lg font-bold text-xs border border-black cursor-pointer ${
                    joinMode === 'request' ? 'bg-[#FFB800] text-black' : 'bg-white text-black/80'
                  }`}
                >
                  Request
                </button>
              </div>
            </div>
          </div>

          {/* SUBMIT BUTTON */}
          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 neo-btn-orange rounded-xl py-3.5 px-4 font-condensed font-black text-lg sm:text-xl uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>{submitting ? 'BROADCASTING...' : 'BROADCAST PLAN NOW ➔'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
