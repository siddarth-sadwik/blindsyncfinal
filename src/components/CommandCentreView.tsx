import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldAlert,
  RefreshCw,
  EyeOff,
  Eye,
  Snowflake,
  Trash2,
  ArrowLeft,
  Sliders,
} from 'lucide-react';
import {
  supabase,
  CommandCentreBroadcastRow,
  CommandCentreProfileRow,
  fetchCommandCentreBroadcastsFromSupabase,
  fetchCommandCentreProfilesFromSupabase,
  adminKillBroadcastInSupabase,
  adminToggleShadowHideBroadcastInSupabase,
  adminToggleFreezeProfileInSupabase,
  adminAdjustProfileTrustScoreInSupabase,
} from '../supabaseClient';
import { triggerHaptic } from '../utils/haptics';

interface CommandCentreViewProps {
  onBackToRadar: () => void;
  onShowToast?: (msg: string, variant?: 'success' | 'error') => void;
  onDataMutated?: () => void;
}

export const CommandCentreView: React.FC<CommandCentreViewProps> = ({
  onBackToRadar,
  onShowToast,
  onDataMutated,
}) => {
  const [profiles, setProfiles] = useState<CommandCentreProfileRow[]>([]);
  const [broadcasts, setBroadcasts] = useState<CommandCentreBroadcastRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, number>>({});

  const loadLiveCommandCentreData = useCallback(async () => {
    setLoading(true);
    try {
      const [liveProfiles, liveBroadcasts] = await Promise.all([
        fetchCommandCentreProfilesFromSupabase(),
        fetchCommandCentreBroadcastsFromSupabase(),
      ]);

      setProfiles(liveProfiles);
      setBroadcasts(liveBroadcasts);

      const nextDrafts: Record<string, number> = {};
      for (const p of liveProfiles) {
        nextDrafts[p.id] = p.sync_score;
      }
      setScoreDrafts(nextDrafts);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveCommandCentreData();
  }, [loadLiveCommandCentreData]);

  const handleKillBroadcast = async (broadcast: CommandCentreBroadcastRow) => {
    triggerHaptic('medium');
    setBusyActionId(`kill-${broadcast.id}`);
    try {
      const res = await adminKillBroadcastInSupabase(broadcast.id);
      if (!res.ok) {
        onShowToast?.(res.errorMessage || 'Failed to terminate broadcast in Supabase.', 'error');
        return;
      }
      onShowToast?.(`Broadcast "${broadcast.title}" terminated in Supabase.`, 'success');
      await loadLiveCommandCentreData();
      onDataMutated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleToggleShadowHide = async (broadcast: CommandCentreBroadcastRow) => {
    triggerHaptic('light');
    setBusyActionId(`shadow-${broadcast.id}`);
    try {
      const res = await adminToggleShadowHideBroadcastInSupabase(
        broadcast.id,
        broadcast.is_shadow_hidden
      );
      if (!res.ok) {
        onShowToast?.(
          res.errorMessage || 'Failed to update is_shadow_hidden in Supabase.',
          'error'
        );
        return;
      }
      onShowToast?.(
        res.nextValue
          ? `Broadcast "${broadcast.title}" shadow-hidden in Supabase.`
          : `Broadcast "${broadcast.title}" restored to Radar feed.`,
        'success'
      );
      await loadLiveCommandCentreData();
      onDataMutated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleToggleFreezeProfile = async (profile: CommandCentreProfileRow) => {
    triggerHaptic('medium');
    setBusyActionId(`freeze-${profile.id}`);
    try {
      const res = await adminToggleFreezeProfileInSupabase(profile.id, profile.is_frozen);
      if (!res.ok) {
        onShowToast?.(res.errorMessage || 'Failed to update is_frozen in Supabase.', 'error');
        return;
      }
      onShowToast?.(
        res.nextValue
          ? `@${profile.handle} frozen in Supabase.`
          : `@${profile.handle} unfrozen in Supabase.`,
        'success'
      );
      await loadLiveCommandCentreData();
      onDataMutated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  const handleAdjustTrustScore = async (profile: CommandCentreProfileRow, targetScore: number) => {
    const bounded = Math.max(0, Math.min(100, Math.round(targetScore)));
    triggerHaptic('light');
    setBusyActionId(`score-${profile.id}`);
    try {
      const res = await adminAdjustProfileTrustScoreInSupabase(profile.id, bounded);
      if (!res.ok) {
        onShowToast?.(res.errorMessage || 'Failed to update sync_score in Supabase.', 'error');
        return;
      }
      onShowToast?.(
        `Updated @${profile.handle} sync_score to ${res.boundedScore} in Supabase.`,
        'success'
      );
      await loadLiveCommandCentreData();
      onDataMutated?.();
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4">
      {/* Header */}
      <div className="neo-card rounded-[24px] p-4 sm:p-5 bg-[#FFF9E6] text-black flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToRadar}
            aria-label="Back to Radar Feed"
            className="w-10 h-10 rounded-xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] flex items-center justify-center cursor-pointer hover:bg-[#FFB800]"
          >
            <ArrowLeft className="w-5 h-5 text-black stroke-[2.5]" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-[#FF5500] stroke-[2.5]" />
              <h1 className="font-marker text-xl sm:text-2xl uppercase text-black">
                COMMAND CENTRE (/ADMIN)
              </h1>
            </div>
            <p className="text-xs font-bold text-black/70">
              Live Supabase Profiles ({profiles.length}) &amp; Broadcasts ({broadcasts.length})
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadLiveCommandCentreData()}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-[#88FF22] text-black border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'LOADING...' : 'REFRESH SUPABASE'}</span>
        </button>
      </div>

      {/* Live Broadcasts Section */}
      <div className="neo-card rounded-[24px] p-4 sm:p-5 bg-[#FFF9E6] text-black space-y-3">
        <h2 className="font-condensed font-black text-lg sm:text-xl uppercase">
          LIVE BROADCASTS ({broadcasts.length})
        </h2>

        {broadcasts.length === 0 ? (
          <div className="p-4 rounded-2xl bg-white border-2 border-black text-xs font-bold text-black/65 text-center">
            {loading ? 'Loading live broadcasts from Supabase...' : 'No broadcasts found in Supabase.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {broadcasts.map((b) => {
              const hostHandle = b.profiles?.handle || 'member';
              const isTerminated = b.status === 'terminated';
              return (
                <div
                  key={b.id}
                  className="p-3.5 rounded-2xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-condensed font-black text-base uppercase text-black">
                        {b.title}
                      </div>
                      <div className="text-xs font-bold text-black/70">
                        @{hostHandle} · {b.venue} ({b.area}) · Status:{' '}
                        <span className="uppercase font-extrabold">{b.status}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        disabled={busyActionId !== null}
                        onClick={() => void handleToggleShadowHide(b)}
                        className={`px-3 py-1.5 rounded-xl border-2 border-black font-condensed font-black text-xs uppercase flex items-center gap-1 cursor-pointer ${
                          b.is_shadow_hidden
                            ? 'bg-[#FFB800] text-black'
                            : 'bg-white text-black hover:bg-slate-100'
                        }`}
                      >
                        {b.is_shadow_hidden ? (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>UNHIDE</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>SHADOW-HIDE</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={busyActionId !== null || isTerminated}
                        onClick={() => void handleKillBroadcast(b)}
                        className="px-3 py-1.5 rounded-xl bg-[#FF4D4D] text-white border-2 border-black font-condensed font-black text-xs uppercase flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{isTerminated ? 'TERMINATED' : 'KILL BROADCAST'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Profiles Section */}
      <div className="neo-card rounded-[24px] p-4 sm:p-5 bg-[#FFF9E6] text-black space-y-3">
        <h2 className="font-condensed font-black text-lg sm:text-xl uppercase">
          LIVE PROFILES ({profiles.length})
        </h2>

        {profiles.length === 0 ? (
          <div className="p-4 rounded-2xl bg-white border-2 border-black text-xs font-bold text-black/65 text-center">
            {loading ? 'Loading live profiles from Supabase...' : 'No profiles found in Supabase.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {profiles.map((p) => {
              const draftScore = scoreDrafts[p.id] ?? p.sync_score;
              return (
                <div
                  key={p.id}
                  className="p-3.5 rounded-2xl bg-white border-2 border-black shadow-[2px_2px_0px_#000] space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-condensed font-black text-base uppercase text-black">
                        @{p.handle}
                      </div>
                      <div className="text-xs font-bold text-black/70">
                        {p.city} · {p.area} · Trust Score: {p.sync_score}%
                        {p.is_frozen ? ' · [FROZEN]' : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyActionId !== null}
                      onClick={() => void handleToggleFreezeProfile(p)}
                      className={`px-3 py-1.5 rounded-xl border-2 border-black font-condensed font-black text-xs uppercase flex items-center gap-1 cursor-pointer ${
                        p.is_frozen
                          ? 'bg-[#0052FF] text-white'
                          : 'bg-white text-black hover:bg-slate-100'
                      }`}
                    >
                      <Snowflake className="w-3.5 h-3.5" />
                      <span>{p.is_frozen ? 'UNFREEZE PROFILE' : 'FREEZE PROFILE'}</span>
                    </button>
                  </div>

                  {/* Adjust Trust Score (0-100) */}
                  <div className="pt-2 border-t border-black/15 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                      <Sliders className="w-3.5 h-3.5 text-[#FF5500] shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={draftScore}
                        onChange={(e) =>
                          setScoreDrafts((prev) => ({
                            ...prev,
                            [p.id]: Math.max(0, Math.min(100, Number(e.target.value))),
                          }))
                        }
                        aria-label={`Adjust trust score for @${p.handle}`}
                        className="flex-1 accent-[#FF5500] cursor-pointer"
                      />
                      <span className="font-mono-num text-xs font-extrabold w-10 text-right">
                        {draftScore}%
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={busyActionId !== null || draftScore === p.sync_score}
                      onClick={() => void handleAdjustTrustScore(p, draftScore)}
                      className="px-3 py-1 rounded-lg bg-[#88FF22] text-black border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer disabled:opacity-45"
                    >
                      SAVE TRUST SCORE
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
