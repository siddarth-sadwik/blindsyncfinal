export interface UserProfile {
  id: string;
  fullName: string;
  handle: string;
  username?: string;
  email: string;
  stateCity: string;
  locality: string;
  gender: 'MALE' | 'FEMALE' | 'NON-BINARY';
  vibes: string[];
  interests?: string[];
  bio: string;
  auraColor: string;
  photoUrl: string;
  avatarUrl?: string;
  photoTags: string[];
  isPhotoBlurred: boolean;
  agreedTerms18Plus: boolean;
  termsAcceptedAt?: string | null;
  syncCoins: number;
  syncScore: number;
  hasUnlimitedPass: boolean;
  registeredBlindDate: boolean;
  hasSeenOnboarding?: boolean;
  hasAcceptedTerms?: boolean;
  latitude?: number;
  longitude?: number;
  followersCount?: number;
  followingCount?: number;
  broadcastsCount?: number;
}

export type FollowEdgeStatus = 'pending' | 'accepted' | 'blocked';

export type BidirectionalRelationshipStatus =
  | 'blocked'
  | 'mutual'
  | 'follow_back'
  | 'incoming_pending'
  | 'requested'
  | 'none';

export type FollowRelationshipState =
  | 'Follow'
  | 'Requested'
  | 'Following'
  | 'Follow Back'
  | 'Mutual'
  | 'Blocked';

export interface FollowEdge {
  id: string;
  requester_id?: string;
  follower_id: string;
  target_id: string;
  status: FollowEdgeStatus;
  created_at: string;
  broadcast_id?: string;
  source_broadcast_id?: string;
}

export interface BroadcastJoinRow {
  id?: string;
  broadcast_id: string;
  user_id: string;
  status: 'requested' | 'pending' | 'accepted' | 'declined';
  created_at?: string;
}

export interface SocialPersonProfile {
  id: string;
  fullName: string;
  handle: string;
  avatarUrl?: string;
  auraColor: string;
  area: string;
  city: string;
  bio: string;
  vibes: string[];
  isOnline?: boolean;
  statusNote?: string;
  followersCount: number;
  followingCount: number;
  broadcastsCount: number;
  myFollowStatus: FollowEdgeStatus | 'none';
  theirFollowStatus: FollowEdgeStatus | 'none';
  relationshipState: FollowRelationshipState;
  bidirectionalStatus?: BidirectionalRelationshipStatus;
  incomingFollowEdgeId?: string;
  outgoingFollowEdgeId?: string;
  sourceBroadcastId?: string;
  sourceBroadcastTitle?: string;
  sourceBroadcastVenue?: string;
  sourceBroadcastTime?: string;
  eventBadge?: string;
}

export interface UserReportRecord {
  id: string;
  reporter_id: string;
  reported_user_id: string;
  reason: string;
  created_at: string;
}

export type OnboardingStepId =
  | 'auth'
  | 'profile'
  | 'vibe'
  | 'terms'
  | 'walkthrough'
  | 'radar';

export interface BroadcastJoinRequest {
  id: string;
  applicantId: string;
  applicantName: string;
  applicantHandle: string;
  applicantAura: string;
  note: string;
  status: 'pending' | 'accepted' | 'passed';
  timestamp: string;
}

export type BroadcastAudienceFilter = 'all' | 'boys_only' | 'girls_only';

export interface BroadcastItem {
  id: string;
  hostId: string;
  hostName: string;
  hostHandle: string;
  hostAge: number;
  hostAura: string;
  category: string;
  activityTag?: string;
  title: string;
  description?: string;
  venue: string;
  venueAddress?: string;
  venueMapUri?: string;
  venueRating?: number;
  venueLat?: number;
  venueLng?: number;
  city: string;
  area: string;
  scheduledTime: string;
  targetTimestamp?: number;
  createdAtMs?: number;
  distanceKm: number;
  spotsTotal: number;
  spotsFilled: number;
  joinMode: 'instant' | 'request';
  joinedUserIds: string[];
  incomingRequests?: BroadcastJoinRequest[];
  completed?: boolean;
  reviewed?: boolean;
  chatRoomId: string;
  duration_hours?: number;
  expires_at?: string;
  audience_filter?: BroadcastAudienceFilter;
  status?: 'active' | 'completed' | 'terminated';
}

export interface BlindDateEntry {
  id: string;
  userId: string;
  displayName: string;
  handle: string;
  age: number;
  genderCategory: 'Boys' | 'Girls' | 'Transgender';
  city: string;
  area: string;
  vibes: string[];
  auraColor: string;
  bio: string;
  photoTags: string[];
  isBlurred: boolean;
  status?: 'waiting' | 'matched';
  unmaskProgress?: number;
  submittedAt: string;
}

export interface SynchronizerLeaderEntry {
  id: string;
  fullName: string;
  handle: string;
  area: string;
  auraColor: string;
  syncScore: number;
  syncCoins: number;
  meetupsCompleted: number;
}

export interface ChatMessage {
  id: string;
  conversationId?: string;
  senderId: string;
  senderAlias: string;
  senderRealHandle: string;
  senderAura: string;
  text: string;
  timestamp: string;
  createdAt?: string;
  isSystemAlert?: boolean;
  recommendedVenue?: string;
  venueAddress?: string;
  venueMapUri?: string;
  replyToId?: string | null;
  replyToText?: string;
  replyToSender?: string;
  isRead: boolean;
  readAt?: string | null;
}

export interface ChatRoom {
  id: string;
  title: string;
  subtitle: string;
  roomType: '1v1' | 'gc';
  category: string;
  maxMessages: number;
  messageCount: number;
  isLocked: boolean;
  isUnmasked: boolean;
  unmaskRequests: number;
  handleSwapState?: 'none' | 'requested_by_me' | 'opponent_accepted_and_requested' | 'confirmed';
  expiresIn: string;
  messages: ChatMessage[];
  userOne?: string;
  userTwo?: string;
  lastMessage?: string;
  lastMessageAt?: string;
  otherUserId?: string;
  otherUserName?: string;
  otherUserHandle?: string;
  otherUserAvatar?: string;
  otherUserAura?: string;
  otherUserArea?: string;
  isOnline?: boolean;
  sourceBroadcastId?: string;
  sourceBroadcastTitle?: string;
  sourceBroadcastVenue?: string;
  sourceBroadcastTime?: string;
  eventBadge?: string;
  unreadCount?: number;
  lastRelativeTime?: string;
}

export type ActiveTab = 'explore' | 'activity' | 'blind_hub' | 'chats' | 'profile';

