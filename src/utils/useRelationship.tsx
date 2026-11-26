import React, { useState, useEffect, useCallback } from 'react';
import {
  confirmIncomingFollowRequestInSupabase,
  deleteIncomingFollowRequestInSupabase,
  followBackInstantMutualInSupabase,
  getOrCreateConversationInSupabase,
  getRelationshipWithPerson,
  subscribeToSocialAndMessagesRealtime,
  upsertFollowEdgeInSupabase,
} from '../supabaseClient';
import { BidirectionalRelationshipStatus, FollowEdge } from '../types';
import { triggerHaptic } from './haptics';

export interface UseRelationshipResult {
  outgoing: FollowEdge | null;
  incoming: FollowEdge | null;
  isBlocked: boolean;
  status: BidirectionalRelationshipStatus;
  canMessage: boolean;
  follow: (broadcastId?: string) => Promise<void>;
  cancelRequest: () => Promise<void>;
  unfollow: () => Promise<void>;
  followBack: (broadcastId?: string) => Promise<string>;
  confirmIncoming: (meta?: {
    fullName?: string;
    handle?: string;
    avatarUrl?: string;
    auraColor?: string;
    broadcastId?: string;
    broadcastTitle?: string;
    broadcastVenue?: string;
    broadcastTime?: string;
    eventBadge?: string;
  }) => Promise<string>;
  deleteIncoming: () => Promise<void>;
  openConversation: (meta?: {
    otherUserName?: string;
    otherUserHandle?: string;
    otherUserAvatar?: string;
    otherUserAura?: string;
    sourceBroadcastId?: string;
    sourceBroadcastTitle?: string;
    sourceBroadcastVenue?: string;
    sourceBroadcastTime?: string;
    eventBadge?: string;
  }) => Promise<string>;
}

/**
 * Reusable Bidirectional Follow / Follow-Back State Machine Hook:
 * Queries `public.follows` for BOTH directions:
 * - `outgoing`: row where `requester_id = currentUserId` AND `target_id = targetUserId`
 * - `incoming`: row where `requester_id = targetUserId` AND `target_id = currentUserId`
 * Subscribes to Supabase Realtime changes on `public.follows` so buttons update instantaneously.
 */
export function useRelationship(
  currentUserId: string,
  targetUserId: string
): UseRelationshipResult {
  const [rel, setRel] = useState(() =>
    getRelationshipWithPerson(currentUserId, targetUserId)
  );

  useEffect(() => {
    setRel(getRelationshipWithPerson(currentUserId, targetUserId));
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      setRel(getRelationshipWithPerson(currentUserId, targetUserId));
    });
    return () => {
      unsub();
    };
  }, [currentUserId, targetUserId]);

  const follow = useCallback(
    async (broadcastId?: string) => {
      triggerHaptic('medium');
      await upsertFollowEdgeInSupabase({
        followerId: currentUserId,
        targetId: targetUserId,
        status: 'pending',
        sourceBroadcastId: broadcastId,
      });
    },
    [currentUserId, targetUserId]
  );

  const cancelRequest = useCallback(async () => {
    triggerHaptic('light');
    await upsertFollowEdgeInSupabase({
      followerId: currentUserId,
      targetId: targetUserId,
      status: 'none',
    });
  }, [currentUserId, targetUserId]);

  const unfollow = useCallback(async () => {
    triggerHaptic('light');
    await upsertFollowEdgeInSupabase({
      followerId: currentUserId,
      targetId: targetUserId,
      status: 'none',
    });
  }, [currentUserId, targetUserId]);

  const followBack = useCallback(
    async (broadcastId?: string) => {
      triggerHaptic('medium');
      return await followBackInstantMutualInSupabase(
        currentUserId,
        targetUserId,
        broadcastId
      );
    },
    [currentUserId, targetUserId]
  );

  const confirmIncoming = useCallback(
    async (meta?: {
      fullName?: string;
      handle?: string;
      avatarUrl?: string;
      auraColor?: string;
      broadcastId?: string;
      broadcastTitle?: string;
      broadcastVenue?: string;
      broadcastTime?: string;
      eventBadge?: string;
    }) => {
      triggerHaptic('medium');
      return await confirmIncomingFollowRequestInSupabase(
        currentUserId,
        targetUserId,
        meta
      );
    },
    [currentUserId, targetUserId]
  );

  const deleteIncoming = useCallback(async () => {
    triggerHaptic('light');
    await deleteIncomingFollowRequestInSupabase(currentUserId, targetUserId);
  }, [currentUserId, targetUserId]);

  const openConversation = useCallback(
    async (meta?: {
      otherUserName?: string;
      otherUserHandle?: string;
      otherUserAvatar?: string;
      otherUserAura?: string;
      sourceBroadcastId?: string;
      sourceBroadcastTitle?: string;
      sourceBroadcastVenue?: string;
      sourceBroadcastTime?: string;
      eventBadge?: string;
    }) => {
      triggerHaptic('light');
      return await getOrCreateConversationInSupabase(
        targetUserId,
        currentUserId,
        meta
      );
    },
    [currentUserId, targetUserId]
  );

  return {
    outgoing: rel.outgoing,
    incoming: rel.incoming,
    isBlocked: rel.isBlocked,
    status: rel.status,
    canMessage: rel.canMessage,
    follow,
    cancelRequest,
    unfollow,
    followBack,
    confirmIncoming,
    deleteIncoming,
    openConversation,
  };
}

export interface RelationshipActionBarProps {
  currentUserId: string;
  targetUserId: string;
  targetName?: string;
  targetHandle?: string;
  targetAvatar?: string;
  targetAura?: string;
  sourceBroadcastId?: string;
  sourceBroadcastTitle?: string;
  sourceBroadcastVenue?: string;
  sourceBroadcastTime?: string;
  eventBadge?: string;
  targetMeta?: {
    fullName?: string;
    handle?: string;
    avatarUrl?: string;
    auraColor?: string;
    broadcastId?: string;
    broadcastTitle?: string;
    broadcastVenue?: string;
    broadcastTime?: string;
    eventBadge?: string;
  };
  onOpenChat?: (conversationId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  compact?: boolean;
}

/**
 * Renders the exact Bidirectional Follow / Follow-Back buttons for a user pair:
 * - `mutual`: "Following" (outline pill with inline unfollow confirm) + "Message" (Royal Blue button)
 * - `follow_back`: "Follow Back" (Royal Blue pill, instant mutual) + "Message"
 * - `incoming_pending`: "Confirm" (Royal Blue) + "Delete" (gray)
 * - `requested`: "Requested" (muted pill; tapping cancels request)
 * - `none`: "Follow" (Royal Blue pill)
 */
export const RelationshipActionBar: React.FC<RelationshipActionBarProps> = ({
  currentUserId,
  targetUserId,
  targetName,
  targetHandle,
  targetAvatar,
  targetAura,
  sourceBroadcastId,
  sourceBroadcastTitle,
  sourceBroadcastVenue,
  sourceBroadcastTime,
  eventBadge,
  targetMeta,
  onOpenChat,
  onOpenConversation,
  compact = false,
}) => {
  const {
    status,
    follow,
    cancelRequest,
    unfollow,
    followBack,
    confirmIncoming,
    deleteIncoming,
    openConversation,
  } = useRelationship(currentUserId, targetUserId);

  const [confirmUnfollow, setConfirmUnfollow] = useState(false);
  const [busy, setBusy] = useState(false);

  if (status === 'blocked') return null;

  const resolvedMeta = {
    fullName: targetMeta?.fullName ?? targetName,
    handle: targetMeta?.handle ?? targetHandle,
    avatarUrl: targetMeta?.avatarUrl ?? targetAvatar,
    auraColor: targetMeta?.auraColor ?? targetAura,
    broadcastId: targetMeta?.broadcastId ?? sourceBroadcastId,
    broadcastTitle: targetMeta?.broadcastTitle ?? sourceBroadcastTitle,
    broadcastVenue: targetMeta?.broadcastVenue ?? sourceBroadcastVenue,
    broadcastTime: targetMeta?.broadcastTime ?? sourceBroadcastTime,
    eventBadge: targetMeta?.eventBadge ?? eventBadge,
  };

  const handleOpenCallback = onOpenChat || onOpenConversation;

  const btnPadding = compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs sm:text-sm';

  const handleOpenChatClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const convId = await openConversation({
        otherUserName: resolvedMeta.fullName,
        otherUserHandle: resolvedMeta.handle,
        otherUserAvatar: resolvedMeta.avatarUrl,
        otherUserAura: resolvedMeta.auraColor,
        sourceBroadcastId: resolvedMeta.broadcastId,
        sourceBroadcastTitle: resolvedMeta.broadcastTitle,
        sourceBroadcastVenue: resolvedMeta.broadcastVenue,
        sourceBroadcastTime: resolvedMeta.broadcastTime,
        eventBadge: resolvedMeta.eventBadge,
      });
      handleOpenCallback?.(convId);
    } finally {
      setBusy(false);
    }
  };

  if (status === 'incoming_pending') {
    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await confirmIncoming(resolvedMeta);
            } finally {
              setBusy(false);
            }
          }}
          className={`${btnPadding} rounded-xl bg-[#0A4DFF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer hover:bg-[#0039CC] transition-colors`}
        >
          Confirm
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await deleteIncoming();
            } finally {
              setBusy(false);
            }
          }}
          className={`${btnPadding} rounded-xl bg-[#E2E8F0] text-black border-2 border-black font-condensed font-black uppercase cursor-pointer hover:bg-red-100 transition-colors`}
        >
          Delete
        </button>
      </div>
    );
  }

  if (status === 'follow_back') {
    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await followBack(resolvedMeta.broadcastId);
            } finally {
              setBusy(false);
            }
          }}
          className={`${btnPadding} rounded-xl bg-[#0A4DFF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer hover:bg-[#0039CC] transition-colors`}
        >
          Follow Back
        </button>
        {handleOpenCallback && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleOpenChatClick()}
            className={`${btnPadding} rounded-xl bg-white text-[#0A4DFF] border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer hover:bg-[#DBEAFE] transition-colors`}
          >
            Message
          </button>
        )}
      </div>
    );
  }

  if (status === 'mutual') {
    if (confirmUnfollow) {
      return (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await unfollow();
                setConfirmUnfollow(false);
              } finally {
                setBusy(false);
              }
            }}
            className={`${btnPadding} rounded-xl bg-[#FF4D4D] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer`}
          >
            Unfollow?
          </button>
          <button
            type="button"
            onClick={() => setConfirmUnfollow(false)}
            className={`${btnPadding} rounded-xl bg-white text-black border-2 border-black font-condensed font-black uppercase cursor-pointer`}
          >
            Keep
          </button>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setConfirmUnfollow(true)}
          className={`${btnPadding} rounded-xl bg-white text-black border-2 border-black font-condensed font-black uppercase cursor-pointer hover:bg-black/5 transition-colors`}
        >
          Following
        </button>
        {handleOpenCallback && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleOpenChatClick()}
            className={`${btnPadding} rounded-xl bg-[#0A4DFF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer hover:bg-[#0039CC] transition-colors`}
          >
            Message
          </button>
        )}
      </div>
    );
  }

  if (status === 'requested') {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await cancelRequest();
          } finally {
            setBusy(false);
          }
        }}
        title="Tap to cancel request"
        className={`${btnPadding} rounded-xl bg-[#E2E8F0] text-black/75 border-2 border-black font-condensed font-black uppercase cursor-pointer hover:bg-red-100 hover:text-black transition-colors shrink-0`}
      >
        Requested
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await follow(resolvedMeta.broadcastId);
        } finally {
          setBusy(false);
        }
      }}
      className={`${btnPadding} rounded-xl bg-[#0A4DFF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black uppercase cursor-pointer hover:bg-[#0039CC] transition-colors shrink-0`}
    >
      Follow
    </button>
  );
};
