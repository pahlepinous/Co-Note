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

export interface FriendSearchUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  avatarUrl: string | null;
}

export type FriendshipStatus = 'pending' | 'accepted' | 'rejected';

export interface Friendship {
  id: string;
  fromUid: string;
  toUid: string;
  status: FriendshipStatus;
  fromDisplayName?: string;
  fromAvatarUrl?: string | null;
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
export const MAX_SOURCE_FILE_SIZE_MB = 10;
export const MAX_SOURCE_FILE_SIZE_BYTES = MAX_SOURCE_FILE_SIZE_MB * 1024 * 1024;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const ALLOWED_AVATAR_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
export const ALLOWED_COVER_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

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

export type StudioOutputType = 'summary' | 'audio';

export interface StudioDialogueTurn {
  speaker: string;
  style?: string;
  text: string;
  startRatio: number;
  endRatio: number;
}

export interface StudioSummaryGlossaryItem {
  term: string;
  definition: string;
}

export interface StudioSummaryQuizItem {
  question: string;
  answer: string;
}

export interface StudioSummaryContent {
  title: string;
  overview: string;
  keyPoints: string[];
  glossary: StudioSummaryGlossaryItem[];
  quiz: StudioSummaryQuizItem[];
}

export interface StudioOutput {
  id: string;
  type: StudioOutputType;
  title: string;
  sourceIds: string[];
  sourceTitles: string[];
  sourceSignature: string;
  summary?: StudioSummaryContent;
  dialogue?: StudioDialogueTurn[];
  audioPath?: string | null;
  audioUrl?: string | null;
  pointsUsed: number;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
}
