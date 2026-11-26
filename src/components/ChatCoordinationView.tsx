import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  ArrowLeft,
  MoreVertical,
  Send,
  CornerUpLeft,
  X,
  AlertTriangle,
  ShieldBan,
  User,
  MessageSquare,
  Eye,
  EyeOff,
  Trash2,
} from 'lucide-react';
import {
  BroadcastItem,
  ChatMessage,
  ChatRoom,
  SocialPersonProfile,
  UserProfile,
} from '../types';
import { resolveAreaLabel } from '../data/indianLocations';
import { triggerHaptic } from '../utils/haptics';
import {
  blockUserInSupabase,
  confirmIncomingFollowRequestInSupabase,
  deleteDirectConversationInSupabase,
  deleteIncomingFollowRequestInSupabase,
  fetchLiveConversationsFromSupabase,
  fetchSocialPeopleDirectory,
  followBackInstantMutualInSupabase,
  getDirectConversationThreads,
  getOrCreateConversationInSupabase,
  getRelationshipWithPerson,
  isConversationDeletedByUser,
  markDirectThreadAsNotSeen,
  markDirectThreadAsSeen,
  reportUserInSupabase,
  sendDirectMessageToThread,
  subscribeToConversationMessagesRealtime,
  subscribeToSocialAndMessagesRealtime,
  toDeterministicUuid,
} from '../supabaseClient';
import { RelationshipActionBar } from '../utils/useRelationship';

interface ChatCoordinationViewProps {
  user: UserProfile;
  chatRooms: ChatRoom[];
  broadcasts?: BroadcastItem[];
  activeRoomId: string;
  onSelectRoom: (roomId: string) => void;
  onSendMessage: (roomId: string, text: string, recommendedVenue?: string) => Promise<void>;
  onRequestUnmask: (roomId: string) => Promise<void>;
  onUnlockUnlimitedPass?: () => Promise<void>;
  onShowToast?: (message: string, variant?: 'success' | 'error') => void;
}

const REPORT_REASONS = [
  'Spam or fake broadcast',
  'Inappropriate messages or harassment',
  'No-show at confirmed public venue',
  'Asking for private residence meetup',
] as const;

export const ChatCoordinationView: React.FC<ChatCoordinationViewProps> = ({
  user,
  chatRooms,
  broadcasts = [],
  activeRoomId,
  onSelectRoom,
  onShowToast,
}) => {
  const meUuid = toDeterministicUuid(user.id || user.handle || 'user-live-01');

  const [inboxTab, setInboxTab] = useState<'primary' | 'requests'>('primary');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'inbox' | 'conversation'>(() =>
    activeRoomId ? 'conversation' : 'inbox'
  );
  const [selectedThreadId, setSelectedThreadId] = useState<string>(activeRoomId || '');

  const [directThreads, setDirectThreads] = useState<ChatRoom[]>(() =>
    getDirectConversationThreads(user.id)
  );
  const [allPeople, setAllPeople] = useState<SocialPersonProfile[]>([]);
  const [incomingPendingPeople, setIncomingPendingPeople] = useState<
    SocialPersonProfile[]
  >([]);

  const [messageText, setMessageText] = useState('');
  const [replyingToMessage, setReplyingToMessage] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [deletedChatsVersion, setDeletedChatsVersion] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // 1-on-1 Header `⋮` menu, View Profile modal, and Report modal state
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [profileModalPerson, setProfileModalPerson] =
    useState<SocialPersonProfile | null>(null);
  const [reportModalPerson, setReportModalPerson] = useState<{
    id: string;
    name: string;
    handle: string;
  } | null>(null);
  const [selectedReportReason, setSelectedReportReason] = useState<string>(
    REPORT_REASONS[0]
  );

  const refreshChatsAndSocial = async () => {
    const dir = await fetchSocialPeopleDirectory(user, broadcasts, '');
    setAllPeople(dir.allPeople);
    setIncomingPendingPeople(dir.incomingRequests);

    const liveConvs = await fetchLiveConversationsFromSupabase(
      user,
      dir.allPeople,
      broadcasts
    );
    setDirectThreads(liveConvs);
  };

  useEffect(() => {
    void refreshChatsAndSocial();
    const unsub = subscribeToSocialAndMessagesRealtime(() => {
      void refreshChatsAndSocial();
    });
    return () => {
      unsub();
    };
  }, [user.id, user.handle, broadcasts]);

  // Synchronize external activeRoomId selection (from Explore / Activity / Profile)
  useEffect(() => {
    if (!activeRoomId) return;
    const targetUuid = toDeterministicUuid(activeRoomId);
    const matching =
      directThreads.find(
        (t) =>
          toDeterministicUuid(t.id) === targetUuid ||
          t.id === activeRoomId ||
          (t.sourceBroadcastId &&
            (t.sourceBroadcastId === activeRoomId ||
              toDeterministicUuid(t.sourceBroadcastId) === targetUuid))
      ) ||
      chatRooms.find(
        (r) =>
          toDeterministicUuid(r.id) === targetUuid || r.id === activeRoomId
      );

    if (matching) {
      setSelectedThreadId(matching.id);
      setViewMode('conversation');
      void markDirectThreadAsSeen(matching.id, user.id);
    } else {
      setSelectedThreadId(targetUuid);
      setViewMode('conversation');
      void markDirectThreadAsSeen(targetUuid, user.id);
    }
  }, [activeRoomId, directThreads, chatRooms, user.id]);

  // Subscribe to Supabase Realtime INSERT and UPDATE events on `public.messages`
  // when a thread is open
  useEffect(() => {
    if (viewMode !== 'conversation' || !selectedThreadId) return;

    void markDirectThreadAsSeen(selectedThreadId, user.id);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void markDirectThreadAsSeen(selectedThreadId, user.id);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const unsubMessages = subscribeToConversationMessagesRealtime(
      selectedThreadId,
      () => {
        void refreshChatsAndSocial().then(() => {
          if (document.visibilityState === 'visible') {
            void markDirectThreadAsSeen(selectedThreadId, user.id);
          }
        });
      }
    );

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubMessages();
    };
  }, [viewMode, selectedThreadId, user.id]);

  // Primary Tab lists conversations where relationship is accepted or has real messages, and neither user is blocked.
  const primaryThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    const results: ChatRoom[] = [];
    const seenUsers = new Set<string>();
    const peopleById = new Map<string, SocialPersonProfile>();
    for (const p of allPeople) {
      peopleById.set(toDeterministicUuid(p.id), p);
    }

    // 1. Include existing conversations for accepted relationships or active message threads
    for (const thread of directThreads) {
      const otherId = toDeterministicUuid(thread.otherUserId || thread.id);
      if (!otherId || otherId === meUuid) continue;
      const lastNonSystem = [...thread.messages]
        .reverse()
        .find((m) => !m.isSystemAlert);
      if (
        isConversationDeletedByUser(
          thread.id,
          otherId,
          lastNonSystem?.createdAt || thread.lastMessageAt
        )
      ) {
        continue;
      }
      const rel = getRelationshipWithPerson(meUuid, otherId);
      if (rel.isBlocked) continue;

      const hasRealMessages = nonSystemCount(thread.messages) > 0;
      const isAccepted =
        rel.myFollowStatus === 'accepted' ||
        rel.theirFollowStatus === 'accepted' ||
        hasRealMessages;
      if (!isAccepted) continue;

      const person = peopleById.get(otherId);
      const areaLabel = resolveAreaLabel(
        thread.otherUserArea || person?.area,
        person?.city || user.stateCity
      );

      const nameStr = (thread.otherUserName || person?.fullName || thread.title || '').toLowerCase();
      const handleStr = (thread.otherUserHandle || person?.handle || '')
        .toLowerCase()
        .replace(/^@/, '');
      const lastMsgStr = (
        thread.messages[thread.messages.length - 1]?.text ||
        thread.lastMessage ||
        ''
      ).toLowerCase();

      if (
        q &&
        !nameStr.includes(q) &&
        !handleStr.includes(q) &&
        !lastMsgStr.includes(q) &&
        !areaLabel.toLowerCase().includes(q)
      ) {
        continue;
      }

      seenUsers.add(otherId);
      results.push({
        ...thread,
        otherUserName: person?.fullName || thread.otherUserName || 'Member',
        otherUserHandle: person?.handle
          ? `@${person.handle.replace(/^@/, '')}`
          : thread.otherUserHandle || '@member',
        otherUserAvatar: person?.avatarUrl || thread.otherUserAvatar,
        otherUserAura: person?.auraColor || thread.otherUserAura || '#0052FF',
        otherUserArea: areaLabel,
      });
    }

    // 2. Also include any accepted people from directory who don't have a local thread object yet
    for (const person of allPeople) {
      const otherId = toDeterministicUuid(person.id);
      if (!otherId || otherId === meUuid || seenUsers.has(otherId)) continue;
      const sortedPair = [meUuid, otherId].sort().join(':');
      const convId = toDeterministicUuid(`conv-${sortedPair}`);
      if (isConversationDeletedByUser(convId, otherId)) {
        continue;
      }
      const rel = getRelationshipWithPerson(meUuid, otherId);
      if (rel.isBlocked) continue;
      const isAccepted =
        rel.myFollowStatus === 'accepted' || rel.theirFollowStatus === 'accepted';
      if (!isAccepted) continue;

      const areaLabel = resolveAreaLabel(person.area, person.city);

      if (
        q &&
        !person.fullName.toLowerCase().includes(q) &&
        !person.handle.toLowerCase().includes(q) &&
        !areaLabel.toLowerCase().includes(q)
      ) {
        continue;
      }

      seenUsers.add(otherId);
      results.push({
        id: convId,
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
        otherUserId: otherId,
        otherUserName: person.fullName,
        otherUserHandle: `@${person.handle.replace(/^@/, '')}`,
        otherUserAvatar: person.avatarUrl,
        otherUserAura: person.auraColor,
        otherUserArea: areaLabel,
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
    }

    return results;
  }, [directThreads, allPeople, meUuid, searchQuery, deletedChatsVersion, user.stateCity]);

  // Requests Tab lists incoming rows where `status === 'pending'` (and neither user is blocked)
  const filteredIncomingRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    return incomingPendingPeople.filter((p) => {
      if (!q) return true;
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.handle.toLowerCase().includes(q) ||
        (p.sourceBroadcastTitle || '').toLowerCase().includes(q) ||
        (p.area || '').toLowerCase().includes(q)
      );
    });
  }, [incomingPendingPeople, searchQuery]);

  // Resolve active thread across primaryThreads, directThreads, chatRooms, or linked broadcasts
  const activeThread = useMemo(() => {
    if (!selectedThreadId) return null;
    const targetUuid = toDeterministicUuid(selectedThreadId);

    const fromPrimary = primaryThreads.find(
      (t) => t.id === selectedThreadId || toDeterministicUuid(t.id) === targetUuid
    );
    if (fromPrimary) return fromPrimary;

    const fromDirect = directThreads.find(
      (t) => t.id === selectedThreadId || toDeterministicUuid(t.id) === targetUuid
    );
    if (fromDirect) return fromDirect;

    const fromRooms = chatRooms.find(
      (r) => r.id === selectedThreadId || toDeterministicUuid(r.id) === targetUuid
    );
    if (fromRooms) {
      const linkedB = broadcasts.find(
        (b) =>
          b.chatRoomId === fromRooms.id ||
          toDeterministicUuid(b.chatRoomId || '') === targetUuid
      );
      return {
        ...fromRooms,
        otherUserId: fromRooms.otherUserId || linkedB?.hostId,
        otherUserName:
          fromRooms.otherUserName || linkedB?.hostName || fromRooms.title.split('•')[0].trim(),
        otherUserHandle:
          fromRooms.otherUserHandle || linkedB?.hostHandle || '@member',
        otherUserAura: fromRooms.otherUserAura || linkedB?.hostAura || '#0052FF',
        otherUserArea:
          fromRooms.otherUserArea ||
          (linkedB ? resolveAreaLabel(linkedB.area, linkedB.city) : undefined),
      };
    }

    const fromBroadcast = broadcasts.find(
      (b) =>
        b.chatRoomId === selectedThreadId ||
        toDeterministicUuid(b.chatRoomId || '') === targetUuid ||
        b.id === selectedThreadId ||
        toDeterministicUuid(b.id) === targetUuid
    );
    if (fromBroadcast) {
      return {
        id: targetUuid,
        title: `${fromBroadcast.hostName} • Direct Chat`,
        subtitle: fromBroadcast.title,
        roomType: '1v1',
        category: fromBroadcast.category,
        maxMessages: 999999,
        messageCount: 0,
        isLocked: false,
        isUnmasked: true,
        unmaskRequests: 0,
        expiresIn: 'Active',
        otherUserId: toDeterministicUuid(fromBroadcast.hostId || fromBroadcast.hostHandle),
        otherUserName: fromBroadcast.hostName,
        otherUserHandle: `@${fromBroadcast.hostHandle.replace(/^@/, '')}`,
        otherUserAura: fromBroadcast.hostAura || '#0052FF',
        otherUserArea: resolveAreaLabel(fromBroadcast.area, fromBroadcast.city),
        isOnline: true,
        sourceBroadcastId: fromBroadcast.id,
        sourceBroadcastTitle: fromBroadcast.title,
        sourceBroadcastVenue: fromBroadcast.venue,
        sourceBroadcastTime: fromBroadcast.scheduledTime,
        eventBadge: fromBroadcast.category,
        unreadCount: 0,
        lastRelativeTime: '',
        messages: [],
      } as ChatRoom;
    }

    return null;
  }, [primaryThreads, directThreads, chatRooms, broadcasts, selectedThreadId]);

  useEffect(() => {
    if (viewMode === 'conversation' && activeThread) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [viewMode, activeThread?.id, activeThread?.messages.length]);

  const handleOpenThread = async (thread: ChatRoom) => {
    triggerHaptic('light');
    let convId = thread.id;
    if (thread.otherUserId) {
      convId = await getOrCreateConversationInSupabase(
        thread.otherUserId,
        user.id,
        {
          otherUserName: thread.otherUserName,
          otherUserHandle: thread.otherUserHandle,
          otherUserAvatar: thread.otherUserAvatar,
          otherUserAura: thread.otherUserAura,
          sourceBroadcastId: thread.sourceBroadcastId,
          sourceBroadcastTitle: thread.sourceBroadcastTitle,
          sourceBroadcastVenue: thread.sourceBroadcastVenue,
          sourceBroadcastTime: thread.sourceBroadcastTime,
          eventBadge: thread.eventBadge,
        }
      );
    }
    setSelectedThreadId(convId);
    onSelectRoom(convId);
    setViewMode('conversation');
    setShowHeaderMenu(false);
    setReplyingToMessage(null);
    await markDirectThreadAsSeen(convId, user.id);
    void refreshChatsAndSocial();
  };

  const handleConfirmRequestInInbox = async (person: SocialPersonProfile) => {
    setBusyActionId(person.id);
    try {
      const convId = await confirmIncomingFollowRequestInSupabase(
        user.id,
        person.id,
        {
          fullName: person.fullName,
          handle: person.handle,
          avatarUrl: person.avatarUrl,
          auraColor: person.auraColor,
          broadcastId: person.sourceBroadcastId,
          broadcastTitle: person.sourceBroadcastTitle,
          broadcastVenue: person.sourceBroadcastVenue,
          broadcastTime: person.sourceBroadcastTime,
          eventBadge: person.eventBadge,
        }
      );
      await refreshChatsAndSocial();
      setInboxTab('primary');
      setSelectedThreadId(convId);
      onSelectRoom(convId);
      onShowToast?.(
        `Confirmed @${person.handle}! Conversation moved to Primary inbox.`,
        'success'
      );
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteRequestInInbox = async (person: SocialPersonProfile) => {
    setBusyActionId(person.id);
    try {
      await deleteIncomingFollowRequestInSupabase(user.id, person.id);
      await refreshChatsAndSocial();
      onShowToast?.(`Deleted request from @${person.handle}.`, 'success');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSendDirectMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    const clean = messageText.trim();
    if (!clean) return;

    setSending(true);
    triggerHaptic('medium');
    try {
      await sendDirectMessageToThread({
        conversationId: activeThread.id,
        sender: user,
        text: clean,
        replyToMessage: replyingToMessage,
        otherUser: {
          id: activeThread.otherUserId,
          name: activeThread.otherUserName,
          handle: activeThread.otherUserHandle,
          avatar: activeThread.otherUserAvatar,
          aura: activeThread.otherUserAura,
          area: activeThread.otherUserArea,
        },
      });
      setMessageText('');
      setReplyingToMessage(null);
      await refreshChatsAndSocial();
    } finally {
      setSending(false);
    }
  };

  const handleDeleteChatThread = async (
    conversationId: string,
    otherUserId?: string,
    otherName?: string
  ) => {
    triggerHaptic('medium');
    setBusyActionId(conversationId);
    try {
      await deleteDirectConversationInSupabase(
        conversationId,
        user.id,
        otherUserId
      );
      setDeletedChatsVersion((v) => v + 1);
      setShowHeaderMenu(false);
      if (selectedThreadId === conversationId) {
        setViewMode('inbox');
        setSelectedThreadId('');
        onSelectRoom('');
      }
      await refreshChatsAndSocial();
      onShowToast?.(
        `Deleted chat${otherName ? ` with ${otherName}` : ''}.`,
        'success'
      );
    } finally {
      setBusyActionId(null);
    }
  };

  const handleBlockActiveUser = async () => {
    if (!activeThread?.otherUserId) return;
    triggerHaptic('heavy');
    await blockUserInSupabase(user.id, activeThread.otherUserId);
    setShowHeaderMenu(false);
    setViewMode('inbox');
    onSelectRoom('');
    onShowToast?.(
      `Blocked ${activeThread.otherUserName || 'user'}. They have been removed from your inbox.`,
      'success'
    );
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportModalPerson) return;
    triggerHaptic('medium');
    await reportUserInSupabase({
      reporterId: user.id,
      reportedUserId: reportModalPerson.id,
      reason: selectedReportReason,
    });
    setReportModalPerson(null);
    onShowToast?.(
      `Report submitted for @${reportModalPerson.handle.replace(/^@/, '')}.`,
      'success'
    );
  };

  // ==========================================================================
  // VIEW 1: 1-ON-1 CHAT THREAD SCREEN (Matches right screen of image_d646c7f5.png)
  // ==========================================================================
  if (viewMode === 'conversation' && activeThread) {
    const otherName = activeThread.otherUserName || 'Member';
    const firstName = otherName.split(' ')[0] || otherName;
    const otherHandle = `@${(activeThread.otherUserHandle || 'member').replace(/^@/, '')}`;
    const otherId = activeThread.otherUserId || toDeterministicUuid(otherHandle);
    const matchedProfile =
      allPeople.find((p) => toDeterministicUuid(p.id) === toDeterministicUuid(otherId)) ||
      null;
    const otherArea = resolveAreaLabel(
      activeThread.otherUserArea || matchedProfile?.area,
      matchedProfile?.city || user.stateCity
    );

    const visibleMessages = activeThread.messages.filter((m) => !m.isSystemAlert);

    return (
      <div className="flex flex-col min-h-[calc(100vh-150px)] justify-between space-y-3 pb-4">
        {/* Top Cream Neo-Brutalist Header Card (`<- Back`, Name + `• Area`, `● ONLINE` pill, `⋮` menu) */}
        <div className="rounded-[26px] px-4 py-3.5 bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] flex items-center justify-between gap-2.5 relative">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setViewMode('inbox');
                setShowHeaderMenu(false);
                onSelectRoom('');
              }}
              aria-label="Back to Chats Inbox"
              className="px-3.5 py-1.5 rounded-full bg-white border-[2px] border-black shadow-[2px_2px_0px_#000000] flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-black cursor-pointer hover:bg-[#F2F5FF] shrink-0 active:translate-y-0.5 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-black stroke-[2.8]" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (matchedProfile) {
                  setProfileModalPerson(matchedProfile);
                }
              }}
              className="min-w-0 text-left cursor-pointer"
            >
              <h2 className="font-extrabold text-base sm:text-lg text-black truncate leading-tight">
                {otherName}
              </h2>
              <p className="text-xs font-semibold text-black/65 truncate mt-0.5">
                • {otherArea}
              </p>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] border border-[#15803D]/25 font-extrabold text-[10px] sm:text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#16A34A]" />
              <span>ONLINE</span>
            </span>

            {/* Safety & Receipt Controls (`⋮` Menu) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowHeaderMenu((prev) => !prev)}
                aria-label="Conversation Safety Menu"
                className="w-8 h-8 rounded-full bg-white border-[2px] border-black flex items-center justify-center cursor-pointer hover:bg-[#F2F5FF]"
              >
                <MoreVertical className="w-4 h-4 text-black" />
              </button>

              {showHeaderMenu && (
                <div className="absolute right-0 top-10 z-40 w-48 rounded-2xl bg-[#FCFBF5] border-[2.5px] border-black shadow-[4px_4px_0px_#000] py-1.5 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setProfileModalPerson(
                        matchedProfile || {
                          id: otherId,
                          fullName: otherName,
                          handle: otherHandle.replace(/^@/, ''),
                          avatarUrl: activeThread.otherUserAvatar,
                          auraColor: activeThread.otherUserAura || '#0052FF',
                          area: otherArea,
                          city: user.stateCity,
                          bio: 'BlindSync community member.',
                          vibes: ['Social'],
                          followersCount: 0,
                          followingCount: 0,
                          broadcastsCount: 0,
                          myFollowStatus: 'accepted',
                          theirFollowStatus: 'accepted',
                          relationshipState: 'Mutual',
                        }
                      );
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-black hover:bg-white flex items-center gap-2 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5 text-[#0052FF]" />
                    <span>View Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setShowHeaderMenu(false);
                      await markDirectThreadAsSeen(activeThread.id, user.id, true);
                      await refreshChatsAndSocial();
                      onShowToast?.('Marked conversation as Seen.', 'success');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-black hover:bg-white flex items-center gap-2 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#0052FF]" />
                    <span>Mark as Seen</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setShowHeaderMenu(false);
                      await markDirectThreadAsNotSeen(activeThread.id, user.id);
                      await refreshChatsAndSocial();
                      setViewMode('inbox');
                      onSelectRoom('');
                      onShowToast?.('Marked conversation as Not Seen.', 'success');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-black hover:bg-white flex items-center gap-2 cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5 text-[#FF6B2C]" />
                    <span>Mark as Not Seen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleDeleteChatThread(
                        activeThread.id,
                        otherId,
                        otherName
                      )
                    }
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-[#D90429] hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBlockActiveUser()}
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-[#D90429] hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                  >
                    <ShieldBan className="w-3.5 h-3.5" />
                    <span>Block User</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setReportModalPerson({
                        id: otherId,
                        name: otherName,
                        handle: otherHandle,
                      });
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-bold text-black hover:bg-white flex items-center gap-2 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-[#FF6B2C]" />
                    <span>Report User</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Messages Stream Directly on the #0052FF Electric Blue Canvas */}
        <div className="flex-1 overflow-y-auto px-1 py-2 space-y-4">
          {/* Centered TODAY Pill Badge */}
          <div className="flex justify-center">
            <span className="px-4 py-1 rounded-full bg-white/20 text-white font-extrabold text-[11px] uppercase tracking-wider">
              TODAY
            </span>
          </div>

          {visibleMessages.length === 0 ? (
            <div className="my-12 mx-auto max-w-xs rounded-[24px] bg-[#FCFBF5] border-[2.5px] border-black shadow-[4px_4px_0px_#000] p-6 text-center space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-[#DBEAFE] border-2 border-black mx-auto flex items-center justify-center">
                <MessageSquare className="w-5 h-5 text-[#0052FF]" />
              </div>
              <p className="font-condensed font-black text-lg uppercase text-black">
                Say Hello to {firstName}
              </p>
              <p className="text-xs font-semibold text-black/65">
                Start chatting with {otherName} ({otherArea}) to coordinate your plan.
              </p>
            </div>
          ) : (
            visibleMessages.map((msg) => {
              const isOutgoing = toDeterministicUuid(msg.senderId) === meUuid;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    isOutgoing ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    onClick={() => setReplyingToMessage(msg)}
                    title="Tap to reply"
                    className={`max-w-[82%] px-4 py-3 rounded-[20px] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] cursor-pointer transition-transform active:scale-[0.99] ${
                      isOutgoing
                        ? 'bg-[#0047FF] text-white'
                        : 'bg-[#FCFBF5] text-black'
                    }`}
                  >
                    {msg.replyToText && (
                      <div
                        className={`mb-1.5 px-2.5 py-1 rounded-lg text-[11px] border-l-2 ${
                          isOutgoing
                            ? 'bg-black/20 border-white/80 text-white/90'
                            : 'bg-black/5 border-[#0052FF] text-black/75'
                        }`}
                      >
                        <span className="font-bold block">
                          {msg.replyToSender || 'Reply'}
                        </span>
                        <span className="line-clamp-1">{msg.replyToText}</span>
                      </div>
                    )}
                    <p className="text-sm sm:text-[15px] font-medium leading-snug break-words">
                      {msg.text}
                    </p>
                  </div>

                  {/* Timestamp & Seen Receipt Below Bubble on Blue Canvas */}
                  <div className="mt-1.5 px-1 flex items-center gap-1 text-[11px] font-semibold text-white/90">
                    {isOutgoing ? (
                      <span>
                        {msg.isRead === true ? 'Seen' : 'Sent'} • {msg.timestamp}
                      </span>
                    ) : (
                      <span>{msg.timestamp}</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Bottom Composer Directly on #0052FF Blue Canvas */}
        <div className="pt-1 space-y-2">
          {replyingToMessage && (
            <div className="px-4 py-2 rounded-2xl bg-[#FCFBF5] border-[2px] border-black shadow-[3px_3px_0px_#000] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <CornerUpLeft className="w-3.5 h-3.5 text-[#0052FF] shrink-0" />
                <div className="truncate">
                  <span className="font-bold text-black">
                    Replying to {replyingToMessage.senderAlias}:{' '}
                  </span>
                  <span className="text-black/70">{replyingToMessage.text}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReplyingToMessage(null)}
                className="w-6 h-6 rounded-full bg-black/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => void handleSendDirectMessage(e)}
            className="flex items-center gap-2.5"
          >
            <input
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={`Message ${firstName}...`}
              className="flex-1 px-5 py-3.5 rounded-full bg-[#FCFBF5] border-[2.5px] border-black shadow-[4px_4px_0px_#000000] text-sm sm:text-base font-medium text-black placeholder:text-black/50 focus:outline-none"
            />

            <button
              type="submit"
              disabled={!messageText.trim() || sending}
              aria-label="Send Message"
              className="w-12 h-12 rounded-full bg-[#FF6B2C] text-white border-[2.5px] border-black shadow-[4px_4px_0px_#000000] flex items-center justify-center shrink-0 cursor-pointer hover:bg-[#e85a1e] disabled:opacity-50 active:translate-y-0.5 transition-all"
            >
              <Send className="w-5 h-5 stroke-[2.4]" />
            </button>
          </form>
        </div>

        {/* Profile Modal & Report Modal */}
        {profileModalPerson && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-md neo-card rounded-[26px] p-5 bg-[#FCFBF5] border-3 border-black shadow-[6px_6px_0px_#000] space-y-4">
              <div className="flex items-center justify-between">
                <span className="px-3 py-1 rounded-full bg-[#0052FF] text-white border-2 border-black font-condensed font-black text-xs uppercase">
                  PROFILE
                </span>
                <button
                  type="button"
                  onClick={() => setProfileModalPerson(null)}
                  className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3.5">
                {profileModalPerson.avatarUrl ? (
                  <img
                    src={profileModalPerson.avatarUrl}
                    alt={profileModalPerson.fullName}
                    className="w-16 h-16 rounded-full object-cover border-2 border-black"
                  />
                ) : (
                  <div
                    className="w-16 h-16 rounded-full border-2 border-black flex items-center justify-center font-condensed font-black text-white text-xl"
                    style={{ backgroundColor: profileModalPerson.auraColor }}
                  >
                    {profileModalPerson.fullName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="font-condensed font-black text-2xl uppercase text-black">
                    {profileModalPerson.fullName}
                  </h3>
                  <p className="text-xs font-bold text-[#0052FF]">
                    @{profileModalPerson.handle.replace(/^@/, '')} •{' '}
                    {profileModalPerson.area}
                  </p>
                </div>
              </div>
              <p className="text-xs font-semibold text-black/80">
                {profileModalPerson.bio}
              </p>
              <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-white border-2 border-black text-center">
                <div>
                  <div className="font-condensed font-black text-lg text-black">
                    {profileModalPerson.broadcastsCount}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-black/60">
                    Broadcasts
                  </div>
                </div>
                <div>
                  <div className="font-condensed font-black text-lg text-black">
                    {profileModalPerson.followersCount}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-black/60">
                    Followers
                  </div>
                </div>
                <div>
                  <div className="font-condensed font-black text-lg text-black">
                    {profileModalPerson.followingCount}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-black/60">
                    Following
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <RelationshipActionBar
                  currentUserId={user.id}
                  targetUserId={profileModalPerson.id}
                />
              </div>
            </div>
          </div>
        )}

        {reportModalPerson && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
            <form
              onSubmit={(e) => void handleSubmitReport(e)}
              className="w-full max-w-md neo-card rounded-[26px] p-5 bg-[#FCFBF5] border-3 border-black shadow-[6px_6px_0px_#000] space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-condensed font-black text-xl uppercase text-black">
                  Report {reportModalPerson.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setReportModalPerson(null)}
                  className="w-8 h-8 rounded-full bg-white border-2 border-black flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-2">
                {REPORT_REASONS.map((reason) => (
                  <label
                    key={reason}
                    className="p-3 rounded-xl bg-white border-2 border-black flex items-center gap-2.5 text-xs font-bold text-black cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      checked={selectedReportReason === reason}
                      onChange={() => setSelectedReportReason(reason)}
                      className="accent-[#0052FF]"
                    />
                    <span>{reason}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportModalPerson(null)}
                  className="px-4 py-2 rounded-xl bg-white border-2 border-black font-condensed font-black text-xs uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#FF6B2C] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs uppercase cursor-pointer"
                >
                  Submit Report
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // ==========================================================================
  // VIEW 2: CHATS INBOX SCREEN (Matches left screen of image_d646c7f5.png)
  // ==========================================================================
  return (
    <div className="space-y-3.5 pb-6">
      {/* Top Cream Header Card: CHATS + Search + Segmented Primary / Requests Pills */}
      <div className="rounded-[26px] p-4 sm:p-5 bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] space-y-3.5">
        <h1 className="font-condensed font-black text-2xl sm:text-3xl uppercase tracking-tight text-black leading-none">
          CHATS
        </h1>

        <div className="relative">
          <Search className="w-4 h-4 text-black/45 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full pl-10 pr-8 py-2.5 rounded-2xl bg-white border-[2px] border-black text-sm font-medium text-black placeholder:text-black/45 focus:outline-none focus:border-[#0052FF]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-black/10 flex items-center justify-center text-xs font-bold cursor-pointer"
            >
              ×
            </button>
          )}
        </div>

        {/* Segmented Primary & Requests Pills */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setInboxTab('primary');
            }}
            className={`py-2.5 px-4 rounded-full border-[2px] border-black font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-all ${
              inboxTab === 'primary'
                ? 'bg-[#0047FF] text-white shadow-[3px_3px_0px_#000000]'
                : 'bg-white text-black hover:bg-[#F2F5FF]'
            }`}
          >
            <span>Primary</span>
            <span
              className={`px-2 py-0.5 rounded-md text-xs font-extrabold ${
                inboxTab === 'primary'
                  ? 'bg-white text-[#0047FF]'
                  : 'bg-black/10 text-black'
              }`}
            >
              {primaryThreads.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setInboxTab('requests');
            }}
            className={`py-2.5 px-4 rounded-full border-[2px] border-black font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-all ${
              inboxTab === 'requests'
                ? 'bg-[#0047FF] text-white shadow-[3px_3px_0px_#000000]'
                : 'bg-white text-black hover:bg-[#F2F5FF]'
            }`}
          >
            <span>Requests</span>
            <span
              className={`px-2 py-0.5 rounded-md text-xs font-extrabold ${
                inboxTab === 'requests'
                  ? 'bg-white text-[#0047FF]'
                  : filteredIncomingRequests.length > 0
                  ? 'bg-[#FF6B2C] text-white'
                  : 'bg-black/10 text-black/70'
              }`}
            >
              {filteredIncomingRequests.length}
            </span>
          </button>
        </div>
      </div>

      {/* Individual Separate Cream Cards per Conversation over #0052FF Blue Canvas */}
      {inboxTab === 'primary' ? (
        primaryThreads.length === 0 ? (
          <div className="rounded-[24px] bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] p-8 text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-white border-2 border-black mx-auto flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-[#0052FF]" />
            </div>
            <h3 className="font-condensed font-black text-xl uppercase text-black">
              No Active Chats Yet
            </h3>
            <p className="text-xs sm:text-sm font-semibold text-black/65 max-w-xs mx-auto">
              Join a live broadcast or confirm an incoming request to start messaging your squad.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {primaryThreads.map((thread, idx) => {
              const otherName = thread.otherUserName || 'Member';
              const otherId = toDeterministicUuid(thread.otherUserId || thread.id);
              const rel = getRelationshipWithPerson(meUuid, otherId);
              const nonSystemMsgs = thread.messages.filter((m) => !m.isSystemAlert);
              const lastMsg = nonSystemMsgs[nonSystemMsgs.length - 1];
              const lastPreview =
                lastMsg?.text ||
                thread.lastMessage ||
                (thread.sourceBroadcastTitle
                  ? `Connected via ${thread.sourceBroadcastTitle}`
                  : 'Tap to start chatting');
              const isUnread =
                (thread.unreadCount || 0) > 0 ||
                (Boolean(lastMsg) &&
                  toDeterministicUuid(lastMsg.senderId) !== meUuid &&
                  lastMsg.isRead === false);

              const areaName = resolveAreaLabel(thread.otherUserArea, user.stateCity);
              const timeStr = lastMsg?.timestamp || thread.lastRelativeTime || 'Active';
              const avatarColors = ['#0047FF', '#FF7849', '#149E94', '#7C3AED'];
              const badgeColor =
                thread.otherUserAura && thread.otherUserAura !== '#0A4DFF'
                  ? thread.otherUserAura
                  : avatarColors[idx % avatarColors.length];

              return (
                <div
                  key={thread.id}
                  onClick={() => void handleOpenThread(thread)}
                  className="rounded-[24px] bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] p-4 flex items-center justify-between gap-3 cursor-pointer hover:translate-y-[-1px] transition-all"
                >
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    {/* Circular Initials / Photo Avatar */}
                    <div className="relative shrink-0">
                      {thread.otherUserAvatar ? (
                        <img
                          src={thread.otherUserAvatar}
                          alt={otherName}
                          className="w-13 h-13 rounded-full object-cover border-[2.5px] border-black"
                        />
                      ) : (
                        <div
                          className="w-13 h-13 rounded-full border-[2.5px] border-black flex items-center justify-center font-extrabold text-white text-base tracking-tight"
                          style={{ backgroundColor: badgeColor }}
                        >
                          {getInitials(otherName)}
                        </div>
                      )}
                    </div>

                    {/* Name, `{Area} • {Time}`, and Message Preview */}
                    <div className="min-w-0 flex-1">
                      <h3 className="font-extrabold text-base sm:text-[17px] text-black truncate leading-tight">
                        {otherName}
                      </h3>
                      <p className="text-xs font-medium text-black/60 truncate mt-0.5">
                        {areaName} • {timeStr}
                      </p>
                      <p
                        className={`text-xs sm:text-sm truncate mt-1 ${
                          isUnread
                            ? 'font-extrabold text-black'
                            : 'font-medium text-black/80'
                        }`}
                      >
                        {lastPreview}
                      </p>
                    </div>
                  </div>

                  {/* Right Side: Coral Unread Dot + Subtle Delete / Action Controls */}
                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {rel.status === 'follow_back' && (
                      <button
                        type="button"
                        disabled={busyActionId === otherId}
                        onClick={async () => {
                          setBusyActionId(otherId);
                          try {
                            await followBackInstantMutualInSupabase(
                              user.id,
                              otherId,
                              thread.sourceBroadcastId
                            );
                            await refreshChatsAndSocial();
                          } finally {
                            setBusyActionId(null);
                          }
                        }}
                        className="px-2.5 py-1 rounded-full bg-[#DBEAFE] text-[#0047FF] border border-black font-bold text-xs cursor-pointer hover:bg-[#0047FF] hover:text-white transition-colors"
                      >
                        Follow Back
                      </button>
                    )}

                    {isUnread && (
                      <span
                        className="w-3 h-3 rounded-full bg-[#FF6B4A] shrink-0"
                        title="Unread message"
                      />
                    )}

                    <button
                      type="button"
                      title="Delete Chat"
                      disabled={busyActionId === thread.id}
                      onClick={() =>
                        void handleDeleteChatThread(
                          thread.id,
                          otherId,
                          otherName
                        )
                      }
                      className="p-1.5 rounded-full text-black/40 hover:text-[#D90429] hover:bg-red-50 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredIncomingRequests.length === 0 ? (
        <div className="rounded-[24px] bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] p-8 text-center space-y-2">
          <h3 className="font-condensed font-black text-xl uppercase text-black">
            No Pending Requests
          </h3>
          <p className="text-xs sm:text-sm font-semibold text-black/65 max-w-xs mx-auto">
            When someone taps &ldquo;I&apos;m In&rdquo; on your broadcast or sends a follow request, they appear here for your approval.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredIncomingRequests.map((reqPerson) => (
            <div
              key={reqPerson.id}
              className="rounded-[24px] bg-[#FCFBF5] border-[2.5px] border-black shadow-[5px_5px_0px_#000000] p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                {reqPerson.avatarUrl ? (
                  <img
                    src={reqPerson.avatarUrl}
                    alt={reqPerson.fullName}
                    className="w-13 h-13 rounded-full object-cover border-[2.5px] border-black shrink-0"
                  />
                ) : (
                  <div
                    className="w-13 h-13 rounded-full border-[2.5px] border-black flex items-center justify-center font-extrabold text-white text-base shrink-0"
                    style={{ backgroundColor: reqPerson.auraColor || '#0047FF' }}
                  >
                    {getInitials(reqPerson.fullName)}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="font-extrabold text-base text-black truncate">
                    {reqPerson.fullName}
                  </h3>
                  <p className="text-xs font-medium text-black/60 truncate">
                    {resolveAreaLabel(reqPerson.area, reqPerson.city)} • @{reqPerson.handle}
                  </p>
                  <p className="text-xs font-semibold text-black/80 truncate mt-0.5">
                    {reqPerson.sourceBroadcastTitle
                      ? `Wants to join ${reqPerson.sourceBroadcastTitle}`
                      : 'Sent you a request to connect'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyActionId === reqPerson.id}
                  onClick={() => void handleConfirmRequestInInbox(reqPerson)}
                  className="px-3.5 py-1.5 rounded-full bg-[#0047FF] text-white border-2 border-black shadow-[2px_2px_0px_#000] font-condensed font-black text-xs sm:text-sm uppercase cursor-pointer hover:bg-[#0039CC]"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busyActionId === reqPerson.id}
                  onClick={() => void handleDeleteRequestInInbox(reqPerson)}
                  className="px-3 py-1.5 rounded-full bg-white text-black border-2 border-black font-condensed font-black text-xs sm:text-sm uppercase cursor-pointer hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || 'BS').toUpperCase();
}

function nonSystemCount(messages: ChatMessage[] = []): number {
  return messages.filter((m) => !m.isSystemAlert).length;
}
