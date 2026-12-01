'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ChatPanel, type AiTurnLock } from '@/components/chat/ChatPanel';
import { InviteModal } from '@/components/notebook/invite-modal';
import { WorkspaceHeader } from '@/components/notebook/workspace-header';
import { SourcesPanel } from '@/components/sources/SourcesPanel';
import { SourceUploadModal } from '@/components/sources/SourceUploadModal';
import { StudioPanel, type StudioLock } from '@/components/studio/StudioPanel';
import { useAuth } from '@/hooks/use-auth';
import { useNotebookWorkspace } from '@/hooks/use-notebooks';
import {
  deleteNotebook,
  leaveNotebook,
  renameNotebook,
} from '@/lib/firebase/notebooks';
import { subscribeNotebookSources } from '@/lib/firebase/sources';
import type { Notebook, Source } from '@/types';

type MobilePane = 'studio' | 'chat' | 'sources';

const STUDIO_STORAGE_KEY = 'conote:studio-collapsed';

export default function NotebookWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const notebookId = typeof params?.id === 'string' ? params.id : '';
  const { user } = useAuth();
  const { notebook, members, loading, notFound, error } =
    useNotebookWorkspace(notebookId);

  const mobileTabPrefix = useId();
  const mobileTabRefs = useRef<Partial<Record<MobilePane, HTMLButtonElement | null>>>({});
  const [studioCollapsed, setStudioCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');
  const [sources, setSources] = useState<Source[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [highlightedSourceId, setHighlightedSourceId] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [prefillAiQuestion, setPrefillAiQuestion] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STUDIO_STORAGE_KEY);
      if (saved === '1') setStudioCollapsed(true);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    if (!notebookId) return;
    setSourcesLoading(true);
    setSourcesError(null);
    return subscribeNotebookSources(
      notebookId,
      (nextSources) => {
        setSources(nextSources);
        setSourcesLoading(false);
      },
      () => {
        setSourcesError('Gagal memuat daftar sumber belajar.');
        setSourcesLoading(false);
      },
    );
  }, [notebookId]);

  const getIdToken = useCallback(async () => {
    if (!user) throw new Error('Sesi login tidak aktif.');
    return user.getIdToken();
  }, [user]);

  function toggleStudio() {
    setStudioCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STUDIO_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }

  function handleHighlightSource(sourceId: string) {
    setHighlightedSourceId(sourceId);
    setMobilePane('sources');
  }

  const handleAskAboutSection = useCallback((question: string) => {
    setPrefillAiQuestion(question);
    setMobilePane('chat');
  }, []);

  const handlePrefillConsumed = useCallback(() => {
    setPrefillAiQuestion(null);
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <div className="h-12 animate-pulse rounded-xl bg-muted" />
        <div className="mt-4 grid h-[60dvh] gap-4 lg:grid-cols-[290px_1fr_300px]">
          <div className="animate-pulse rounded-2xl border border-border bg-card" />
          <div className="animate-pulse rounded-2xl border border-border bg-card" />
          <div className="animate-pulse rounded-2xl border border-border bg-card" />
        </div>
      </div>
    );
  }

  const isMember = Boolean(
    notebook && user && notebook.memberIds.includes(user.uid),
  );

  if (notFound || error || !notebook || !isMember || !user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-border bg-card p-8 shadow-xs">
          <h1 className="text-lg font-bold text-foreground">
            Notebook tidak ditemukan atau akses ditolak
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {error ??
              'Notebook ini mungkin telah dihapus atau Anda bukan anggota ruang kerja ini.'}
          </p>
          <Link
            href="/notebooks"
            className="pressable mt-6 inline-flex min-h-10 items-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Kembali ke Notebooks
          </Link>
        </div>
      </div>
    );
  }

  const isOwner = notebook.ownerId === user.uid;
  const currentUserDisplayName =
    user.displayName || user.email?.split('@')[0] || 'Anggota';
  const selectedSourceCount = sources.filter(
    (s) => s.status === 'ready' && s.isSelected !== false,
  ).length;
  const aiLock =
    (notebook as Notebook & { aiLock?: AiTurnLock | null }).aiLock ?? null;
  const studioLock =
    (notebook as Notebook & { studioLock?: StudioLock | null }).studioLock ?? null;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-[520px] flex-col overflow-hidden bg-background">
      <WorkspaceHeader
        notebook={notebook}
        members={members}
        isOwner={isOwner}
        onRename={(title) => renameNotebook(notebook.id, title)}
        onOpenInvite={() => setInviteOpen(true)}
        onDelete={async () => {
          await deleteNotebook(notebook.id);
          router.replace('/notebooks');
        }}
        onLeave={async () => {
          await leaveNotebook(notebook.id, user.uid);
          router.replace('/notebooks');
        }}
        onError={setActionError}
      />

      {actionError && (
        <div
          role="alert"
          className="shrink-0 border-b border-error/30 bg-error/10 px-4 py-2 text-xs font-medium text-error"
        >
          {actionError}
        </div>
      )}

      {/* Mobile Workspace Pane Switcher (< lg) */}
      <div
        role="tablist"
        aria-label="Panel ruang kerja mobile"
        className="flex shrink-0 border-b border-border bg-card px-3 py-1 lg:hidden"
      >
        {(
          [
            { id: 'studio', label: 'Studio' },
            { id: 'chat', label: 'Diskusi' },
            { id: 'sources', label: `Sumber (${sources.length})` },
          ] as const
        ).map((pane, idx, list) => {
          const selected = mobilePane === pane.id;
          return (
            <button
              key={pane.id}
              ref={(el) => {
                mobileTabRefs.current[pane.id] = el;
              }}
              id={`${mobileTabPrefix}-tab-${pane.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${mobileTabPrefix}-panel-${pane.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setMobilePane(pane.id)}
              onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const offset = e.key === 'ArrowRight' ? 1 : -1;
                const next = list[(idx + offset + list.length) % list.length].id;
                setMobilePane(next);
                mobileTabRefs.current[next]?.focus();
              }}
              className={`pressable min-h-11 flex-1 rounded-lg px-2 py-2 text-xs font-semibold ${
                selected
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {pane.label}
            </button>
          );
        })}
      </div>

      {/* 3-Column Adaptive Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div
          id={`${mobileTabPrefix}-panel-studio`}
          className={
            mobilePane === 'studio'
              ? 'flex flex-1 min-h-0 flex-col lg:flex-none'
              : 'hidden lg:flex lg:flex-none lg:min-h-0'
          }
        >
          <StudioPanel
            notebookId={notebook.id}
            notebookTitle={notebook.title}
            currentUid={user.uid}
            notebookOwnerId={notebook.ownerId}
            collapsed={studioCollapsed}
            onToggle={toggleStudio}
            selectedSourceCount={selectedSourceCount}
            studioLock={studioLock}
            getIdToken={getIdToken}
            onAskAboutSection={handleAskAboutSection}
            onOpenUpload={() => setUploadOpen(true)}
          />
        </div>

        <div
          id={`${mobileTabPrefix}-panel-chat`}
          className={
            mobilePane === 'chat'
              ? 'flex flex-1 min-h-0 min-w-0 flex-col'
              : 'hidden lg:flex lg:flex-1 lg:min-h-0 lg:min-w-0 lg:flex-col'
          }
        >
          <ChatPanel
            notebookId={notebook.id}
            currentUser={{
              uid: user.uid,
              displayName: currentUserDisplayName,
              avatarUrl: user.photoURL ?? null,
            }}
            members={members}
            aiLock={aiLock}
            selectedSourceCount={selectedSourceCount}
            prefillQuestion={prefillAiQuestion}
            onPrefillConsumed={handlePrefillConsumed}
            getIdToken={getIdToken}
            onHighlightSource={handleHighlightSource}
            onOpenUpload={() => setUploadOpen(true)}
          />
        </div>

        <div
          id={`${mobileTabPrefix}-panel-sources`}
          className={
            mobilePane === 'sources'
              ? 'flex flex-1 min-h-0 flex-col lg:w-[300px] lg:flex-none lg:border-l lg:border-border'
              : 'hidden lg:flex lg:w-[300px] lg:flex-none lg:min-h-0 lg:flex-col lg:border-l lg:border-border'
          }
        >
          <SourcesPanel
            notebookId={notebook.id}
            sources={sources}
            loading={sourcesLoading}
            error={sourcesError}
            highlightedSourceId={highlightedSourceId}
            onOpenUpload={() => setUploadOpen(true)}
          />
        </div>
      </div>

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        notebookId={notebook.id}
        notebookTitle={notebook.title}
        currentUid={user.uid}
        memberIds={notebook.memberIds}
      />

      <SourceUploadModal
        open={uploadOpen}
        notebookId={notebook.id}
        uid={user.uid}
        getIdToken={getIdToken}
        onClose={() => setUploadOpen(false)}
        onAdded={(sourceId) => setHighlightedSourceId(sourceId)}
      />
    </div>
  );
}
