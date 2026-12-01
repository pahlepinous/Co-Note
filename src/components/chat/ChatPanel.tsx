'use client';

import {
  useEffect, useId, useMemo, useRef, useState,
  type FormEvent, type KeyboardEvent, type RefObject,
} from 'react';
import Link from 'next/link';
import { addDoc, collection, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { renderFormattedAiAnswer } from '@/components/chat/format-ai-answer';
import { db } from '@/lib/firebase/config';
import type { AiMessage, ChatMessage, NotebookMember } from '@/types';

type ChatTab = 'ai' | 'member';

export interface AiTurnLock {
  uid: string;
  displayName: string;
  avatarUrl?: string | null;
  questionPreview?: string;
  startedAtMs?: number;
  expiresAtMs: number;
}

interface AiMessageItem extends AiMessage {
  askedByName?: string | null;
  askedByAvatar?: string | null;
}

export interface ChatPanelProps {
  notebookId: string;
  currentUser: { uid: string; displayName: string; avatarUrl: string | null };
  members: NotebookMember[];
  aiLock: AiTurnLock | null;
  selectedSourceCount: number;
  prefillQuestion?: string | null;
  onPrefillConsumed?: () => void;
  getIdToken: () => Promise<string>;
  onHighlightSource: (sourceId: string) => void;
  onOpenUpload: () => void;
}

function AvatarBadge({ name, avatarUrl }: { name: string; avatarUrl?: string | null }) {
  const initial = (name.trim().charAt(0) || 'A').toUpperCase();
  if (avatarUrl) {
    return <img src={avatarUrl} alt={name} className="h-6 w-6 shrink-0 rounded-full border border-border object-cover" />;
  }
  return (
    <span aria-hidden="true" className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
      {initial}
    </span>
  );
}

export interface ChatComposerProps {
  formRef: RefObject<HTMLFormElement | null>;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  label: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  maxLength?: number;
  onChange: (next: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function ChatComposer({
  formRef, inputRef, label, value, placeholder, disabled, maxLength, onChange, onSubmit,
}: ChatComposerProps) {
  const inputId = useId();

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    if (event.nativeEvent.isComposing || event.keyCode === 229 || disabled) return;
    formRef.current?.requestSubmit();
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="border-t border-border bg-card p-3">
      <label htmlFor={inputId} className="visually-hidden">{label}</label>
      <div className="flex items-end gap-2">
        <textarea
          ref={inputRef}
          id={inputId}
          value={value}
          disabled={disabled}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          className="w-full min-h-[2.75rem] max-h-[8lh] resize-none rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground [field-sizing:content] disabled:cursor-not-allowed disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={disabled || !value.trim()}
          aria-label="Kirim"
          className="pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12 5 19 12 12 19" />
          </svg>
        </button>
      </div>
    </form>
  );
}

export function ChatPanel({
  notebookId,
  currentUser,
  members,
  aiLock,
  selectedSourceCount,
  prefillQuestion,
  onPrefillConsumed,
  getIdToken,
  onHighlightSource,
  onOpenUpload,
}: ChatPanelProps) {
  const aiFormRef = useRef<HTMLFormElement>(null);
  const aiInputRef = useRef<HTMLTextAreaElement>(null);
  const memberFormRef = useRef<HTMLFormElement>(null);
  const aiEndRef = useRef<HTMLDivElement>(null);
  const memberEndRef = useRef<HTMLDivElement>(null);
  const aiTabRef = useRef<HTMLButtonElement>(null);
  const memberTabRef = useRef<HTMLButtonElement>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiTabId = useId();

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
    };
  }, []);
  const memberTabId = useId();
  const aiPanelId = `${aiTabId}-panel`;
  const memberPanelId = `${memberTabId}-panel`;

  const [activeTab, setActiveTab] = useState<ChatTab>('ai');
  const [aiMessages, setAiMessages] = useState<AiMessageItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [aiLoading, setAiLoading] = useState(true);
  const [chatLoading, setChatLoading] = useState(true);

  const [aiPrompt, setAiPrompt] = useState('');
  const [memberText, setMemberText] = useState('');
  const [sendingAi, setSendingAi] = useState(false);
  const [sendingMember, setSendingMember] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [needsPoints, setNeedsPoints] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!prefillQuestion) return;
    setActiveTab('ai');
    setAiPrompt(prefillQuestion);
    onPrefillConsumed?.();
    requestAnimationFrame(() => aiInputRef.current?.focus());
  }, [prefillQuestion, onPrefillConsumed]);

  const memberMap = useMemo(() => {
    const map = new Map<string, NotebookMember>();
    for (const member of members) {
      map.set(member.uid, member);
    }
    return map;
  }, [members]);

  useEffect(() => {
    if (!aiLock) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 2000);
    return () => clearInterval(id);
  }, [aiLock]);

  useEffect(() => {
    setAiLoading(true);
    setChatLoading(true);

    const unsubAi = onSnapshot(
      query(collection(db, 'notebooks', notebookId, 'aiMessages'), orderBy('createdAt', 'asc')),
      (snap) => {
        setAiMessages(snap.docs.map((d) => ({ ...(d.data() as Omit<AiMessageItem, 'id'>), id: d.id })));
        setAiLoading(false);
      },
      () => setAiLoading(false),
    );

    const unsubMember = onSnapshot(
      query(collection(db, 'notebooks', notebookId, 'chatMessages'), orderBy('createdAt', 'asc')),
      (snap) => {
        setChatMessages(snap.docs.map((d) => ({ ...(d.data() as Omit<ChatMessage, 'id'>), id: d.id })));
        setChatLoading(false);
      },
      () => setChatLoading(false),
    );

    return () => {
      unsubAi();
      unsubMember();
    };
  }, [notebookId]);

  useEffect(() => {
    if (activeTab === 'ai') aiEndRef.current?.scrollIntoView({ block: 'end' });
    else memberEndRef.current?.scrollIntoView({ block: 'end' });
  }, [aiMessages.length, chatMessages.length, activeTab, aiLock]);

  const lockActive = Boolean(aiLock && aiLock.expiresAtMs > nowMs);
  const aiLockedOrBusy = lockActive || sendingAi;

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: ChatTab = activeTab === 'ai' ? 'member' : 'ai';
    setActiveTab(next);
    if (next === 'ai') aiTabRef.current?.focus();
    else memberTabRef.current?.focus();
  }

  async function handleAiSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = aiPrompt.trim();
    if (!question || aiLockedOrBusy) return;
    if (selectedSourceCount === 0) {
      setAiError(
        'Belum ada sumber belajar aktif. Unggah atau centang minimal 1 sumber di panel Sumber terlebih dahulu.',
      );
      return;
    }

    setSendingAi(true);
    setAiError(null);
    setNeedsPoints(false);
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      const token = await getIdToken();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ notebookId, question }),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; balance?: { totalPoints?: number; subscriptionTier?: 'free' | 'pro' } };
      if (!res.ok) {
        if (res.status === 402 || data.code === 'INSUFFICIENT_POINTS') {
          setNeedsPoints(true);
        }
        throw new Error(data.error ?? 'Gagal memproses pertanyaan AI.');
      }

      setAiPrompt('');
      window.dispatchEvent(data.balance && typeof data.balance.totalPoints === 'number' ? new CustomEvent('conote:points-updated', { detail: data.balance }) : new Event('conote:points-updated'));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setAiError(err instanceof Error ? err.message : 'Gagal mengirim pertanyaan AI.');
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setSendingAi(false);
    }
  }

  async function handleMemberSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = memberText.trim();
    if (!content || sendingMember) return;

    setSendingMember(true);
    setMemberError(null);
    try {
      await addDoc(collection(db, 'notebooks', notebookId, 'chatMessages'), {
        content,
        senderId: currentUser.uid,
        senderName: currentUser.displayName,
        senderAvatar: currentUser.avatarUrl,
        createdAt: serverTimestamp(),
      });
      setMemberText('');
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'Gagal mengirim pesan anggota.');
    } finally {
      setSendingMember(false);
    }
  }

  return (
    <section aria-label="Ruang diskusi notebook" className="flex h-full min-h-0 min-w-0 flex-col bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
        <div role="tablist" aria-label="Mode percakapan" className="inline-flex rounded-xl bg-muted/80 p-1">
          {(
            [
              { id: 'ai', domId: aiTabId, panelId: aiPanelId, label: 'Tanya AI', ref: aiTabRef },
              { id: 'member', domId: memberTabId, panelId: memberPanelId, label: 'Chat Anggota', ref: memberTabRef },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={tab.domId}
                ref={tab.ref}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={tab.panelId}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={handleTabKeyDown}
                className={`pressable min-h-11 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                  selected
                    ? 'bg-card text-primary shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="text-xs text-muted-foreground font-mono tabular-nums">
          {activeTab === 'ai' ? `${selectedSourceCount} sumber aktif` : `${members.length} anggota`}
        </span>
      </div>

      <div id={aiPanelId} role="tabpanel" aria-labelledby={aiTabId} hidden={activeTab !== 'ai'} className="flex-1 min-h-0">
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {aiLoading ? (
              <div className="space-y-3">
                <div className="ml-auto h-12 w-2/3 rounded-2xl bg-muted animate-pulse" />
                <div className="h-24 w-4/5 rounded-2xl border border-border bg-card animate-pulse" />
              </div>
            ) : aiMessages.length === 0 ? (
              <div className="mx-auto my-8 max-w-md rounded-2xl border border-dashed border-border bg-card p-6 text-center">
                <p className="text-sm font-semibold text-foreground">Mulai tanya jawab berbasis sumber</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {selectedSourceCount > 0
                    ? 'Tanyakan konsep, ringkasan, atau latihan soal dari sumber tercentang di panel Sumber. Pertanyaan di luar sumber tetap dihitung sebagai panggilan AI.'
                    : 'Belum ada sumber belajar aktif. Unggah materi atau tautan terlebih dahulu.'}
                </p>
                {selectedSourceCount === 0 && (
                  <button type="button" onClick={onOpenUpload} className="pressable mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
                    + Tambah Sumber
                  </button>
                )}
              </div>
            ) : (
              aiMessages.map((msg) => {
                if (msg.role === 'user') {
                  const member = msg.askedBy ? memberMap.get(msg.askedBy) : undefined;
                  const senderName = msg.askedByName ?? member?.displayName ?? 'Anggota';
                  const senderAvatar = msg.askedByAvatar ?? member?.avatarUrl ?? null;
                  return (
                    <div key={msg.id} className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-muted-foreground">{senderName}</span>
                        <AvatarBadge name={senderName} avatarUrl={senderAvatar} />
                      </div>
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground whitespace-pre-wrap wrap-anywhere">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const citations = Array.isArray(msg.citations) ? msg.citations : [];
                return (
                  <div key={msg.id} className="max-w-[92%] rounded-2xl rounded-tl-sm border border-border bg-card p-4 text-sm leading-relaxed text-foreground shadow-2xs">
                    <div className="wrap-anywhere">
                      {renderFormattedAiAnswer(msg.content, citations, onHighlightSource)}
                    </div>
                    {citations.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {citations.map((c, idx) => (
                          <button
                            key={`${c.sourceId}-${c.chunkIndex}-${idx}`}
                            type="button"
                            onClick={() => onHighlightSource(c.sourceId)}
                            className="pressable inline-flex max-w-full items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/40 hover:bg-primary/5"
                          >
                            <span className="font-mono font-bold text-primary">[{idx + 1}]</span>
                            <span className="truncate max-w-[180px]" title={c.sourceTitle}>{c.sourceTitle}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {typeof msg.pointsUsed === 'number' && (
                      <div className="mt-3 border-t border-border pt-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {msg.pointsUsed === 0 ? '0 poin (tersimpan)' : `${msg.pointsUsed} poin terpakai`}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {lockActive && aiLock && (
              <div role="status" aria-live="polite" className="flex items-center gap-2.5 rounded-2xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground">
                <AvatarBadge name={aiLock.displayName} avatarUrl={aiLock.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-primary">{aiLock.displayName} sedang memproses pertanyaan AI...</p>
                  {aiLock.questionPreview && <p className="truncate text-[11px] text-muted-foreground">&ldquo;{aiLock.questionPreview}&rdquo;</p>}
                </div>
              </div>
            )}
            <div ref={aiEndRef} />
          </div>

          {aiError && (
            <div role="alert" className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error">
              <span className="min-w-0 wrap-anywhere">{aiError}</span>
              {needsPoints && (
                <Link href="/billing" className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90">
                  Top-Up / Pro &rarr;
                </Link>
              )}
            </div>
          )}

          <ChatComposer
            formRef={aiFormRef}
            inputRef={aiInputRef}
            label="Tanyakan sesuatu ke AI berdasarkan sumber terpilih"
            value={aiPrompt}
            disabled={aiLockedOrBusy}
            maxLength={2000}
            placeholder={lockActive && aiLock ? `Menunggu ${aiLock.displayName} selesai menerima jawaban...` : 'Tanyakan materi dari sumber tercentang...'}
            onChange={setAiPrompt}
            onSubmit={handleAiSubmit}
          />
        </div>
      </div>

      <div id={memberPanelId} role="tabpanel" aria-labelledby={memberTabId} hidden={activeTab !== 'member'} className="flex-1 min-h-0">
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {chatLoading ? (
              <div className="space-y-3">
                <div className="h-12 w-2/3 rounded-2xl bg-card animate-pulse" />
                <div className="ml-auto h-12 w-1/2 rounded-2xl bg-muted animate-pulse" />
              </div>
            ) : chatMessages.length === 0 ? (
              <div className="mx-auto my-8 max-w-md px-6 py-4 text-center">
                <p className="text-sm font-semibold text-foreground">Belum ada chat anggota</p>
                <p className="mt-1 text-xs text-muted-foreground">Diskusikan catatan, pembagian bab, atau hasil tanya AI bersama teman di sini.</p>
              </div>
            ) : (
              chatMessages.map((msg) => {
                const isSelf = msg.senderId === currentUser.uid;
                return (
                  <div key={msg.id} className={`flex flex-col gap-1 ${isSelf ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center gap-1.5">
                      {!isSelf && <AvatarBadge name={msg.senderName} avatarUrl={msg.senderAvatar} />}
                      <span className="text-[11px] font-semibold text-muted-foreground">{msg.senderName}</span>
                      {isSelf && <AvatarBadge name={msg.senderName} avatarUrl={msg.senderAvatar} />}
                    </div>
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap wrap-anywhere ${isSelf ? 'rounded-tr-sm bg-primary text-primary-foreground' : 'rounded-tl-sm border border-border bg-card text-foreground'}`}>
                      {msg.content}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={memberEndRef} />
          </div>

          {memberError && (
            <div role="alert" className="mx-4 mb-2 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error">
              {memberError}
            </div>
          )}

          <ChatComposer
            formRef={memberFormRef}
            label="Kirim pesan ke anggota notebook"
            value={memberText}
            disabled={sendingMember}
            maxLength={2000}
            placeholder="Tulis pesan ke anggota notebook..."
            onChange={setMemberText}
            onSubmit={handleMemberSubmit}
          />
        </div>
      </div>
    </section>
  );
}
