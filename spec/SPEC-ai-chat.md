# Spec: ai-chat — V1

Module id: `ai-chat` · Depends on: `sources`, `notebook`

## Objective

Gemini-powered Q&A interface within a notebook. AI answers are grounded in the notebook's sources with inline citations. Shared across all notebook members — everyone sees the same conversation history.

## Firestore Schema

```
notebooks/{notebookId}/aiMessages/{id}
  role: "user" | "assistant"
  content: string                → message text (markdown)
  citations: Citation[]          → array of source references
  askedBy: string | null         → UID (null for assistant messages)
  createdAt: Timestamp

Citation {
  sourceId: string
  sourceTitle: string
  snippet: string                → relevant excerpt from source
  chunkIndex: number             → which chunk was used
}
```

## AI Pipeline (API Route: `POST /api/ai`)

```
User question
  → Token manager check (see SPEC-token-manager)
  → Retrieve relevant chunks from notebook sources
  → Build prompt with system instruction + source context + question
  → Call Gemini API (gemini-2.0-flash)
  → Parse response, extract citations
  → Store assistant message
  → Return streamed response to client
```

### Chunk Retrieval (V1: Keyword Matching)

1. Tokenize user question into keywords (remove stop words)
2. Score each source chunk by keyword overlap (TF-based)
3. Select top 5-8 chunks (stay within ~4000 token context budget)
4. Include chunk metadata (source title, chunk index) for citation

### System Prompt Template

```
You are a study assistant for a notebook called "{notebookTitle}".
Answer questions ONLY based on the provided sources below.
If the answer is not in the sources, say so clearly.

For every claim, cite the source using [Source: {title}] format.

SOURCES:
---
[Source: {title1}] (Chunk {n})
{chunk_text}
---
[Source: {title2}] (Chunk {n})
{chunk_text}
---

USER QUESTION:
{question}
```

### Streaming

Use Gemini's `generateContentStream` for token-by-token streaming to the client via a ReadableStream response from the API route. This gives immediate feedback while the model generates.

## Implementation Notes

- Chat UI: message list with `onSnapshot` + input box at bottom
- New message: optimistic UI (show immediately), then API call
- AI response: streamed via `fetch` with `ReadableStream` reader, displayed progressively
- Citations rendered as clickable links that scroll to the source in the Sources tab
- Shared conversation: all members see the same `aiMessages` collection via `onSnapshot`
- Any member can ask questions; `askedBy` tracks who asked

## Success Criteria

1. User can type a question and receive an AI-generated answer
2. AI answer is grounded in notebook sources (not general knowledge)
3. Answer includes inline citations linking to specific sources
4. Response streams to the client (not all-at-once)
5. AI chat history is shared and visible to all notebook members
6. If no relevant source content exists, AI clearly states it cannot answer
7. Each request stays within Gemini free tier token limits (see token-manager)
