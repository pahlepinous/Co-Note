import type { Timestamp } from 'firebase/firestore';

export type UserStatus = 'online' | 'offline';
export type SubscriptionTier = 'free' | 'pro';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  createdAt: Timestamp;
  lastLoginAt: Timestamp;
  bio: string;
  avatarUrl: string | null;
  status: UserStatus;
  lastSeenAt: Timestamp;
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAt: Timestamp | null;
  dailyPoints: number;
  dailyResetAt: Timestamp;
  bonusPoints: number;
}

export type PointTransactionType =
  | 'daily_reset'
  | 'deduct'
  | 'topup'
  | 'subscription';

export type PointPackageId = 'topup_100' | 'topup_500' | 'pro_monthly';

export type FriendshipStatus = 'pending' | 'accepted' | 'rejected';

export interface Friendship {
  id: string;
  fromUid: string;
  toUid: string;
  status: FriendshipStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FriendEntry {
  uid: string;
  displayName: string;
  avatarUrl: string | null;
  addedAt: Timestamp;
}

export type NotebookCoverPreset =
  | 'cobalt'
  | 'emerald'
  | 'amber'
  | 'coral'
  | 'slate';

export type NotebookCoverType = 'preset' | 'image';

export const MAX_COVER_IMAGE_SIZE_BYTES = 2 * 1024 * 1024;
export const MAX_SOURCE_FILE_SIZE_BYTES = 50 * 1024 * 1024;

export interface Notebook {
  id: string;
  title: string;
  description: string;
  coverType?: NotebookCoverType;
  coverValue?: string;
  ownerId: string;
  memberIds: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type NotebookRole = 'owner' | 'collaborator';

export interface NotebookMember {
  uid: string;
  role: NotebookRole;
  joinedAt: Timestamp;
  displayName: string;
  avatarUrl: string | null;
}

export type SourceType =
  | 'pdf'
  | 'docx'
  | 'mp3'
  | 'audio'
  | 'video'
  | 'text'
  | 'url';
export type SourceStatus = 'processing' | 'ready' | 'error';

export interface SourceMetadata {
  pageCount?: number;
  duration?: number;
  domain?: string;
  fileSize: number;
  mimeType?: string;
}

export interface Source {
  id: string;
  title: string;
  type: SourceType;
  originalUrl: string | null;
  storagePath: string | null;
  content: string;
  contentChunks: string[];
  metadata: SourceMetadata;
  status: SourceStatus;
  errorMessage: string | null;
  isSelected?: boolean;
  storageDeleted?: boolean;
  addedBy: string;
  createdAt: Timestamp;
}

export interface Citation {
  sourceId: string;
  sourceTitle: string;
  snippet: string;
  chunkIndex: number;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  pointsUsed?: number;
  askedBy: string | null;
  createdAt: Timestamp;
}

export interface ChatMessage {
  id: string;
  content: string;
  senderId: string;
  senderName: string;
  senderAvatar: string | null;
  createdAt: Timestamp;
}
