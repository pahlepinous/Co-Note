# Spec: sources — V1

Module id: `sources` · Depends on: `notebook`

## Objective

Upload and process diverse source types into a notebook. Extract text content and store it for AI grounding. Supported types: PDF, DOCX, MP3, plain text, URLs (YouTube, Instagram, general web).

## Firestore Schema

```
notebooks/{notebookId}/sources/{id}
  title: string
  type: "pdf" | "docx" | "mp3" | "text" | "url"
  originalUrl: string | null       → for URL-type sources
  storagePath: string | null       → temporary upload path (deleted & set to null after text extraction)
  content: string                  → extracted text (truncated if > 50KB)
  contentChunks: string[]          → content split into chunks for AI context
  metadata: {
    pageCount?: number
    duration?: number              → audio duration in seconds
    domain?: string                → for URL sources
    fileSize: number
  }
  status: "processing" | "ready" | "error"
  errorMessage: string | null
  addedBy: string                  → UID of uploader
  createdAt: Timestamp
```

### Content Storage Strategy

- **Short content (< 50KB text):** stored directly in `content` field + `contentChunks`.
- **Long content (> 50KB):** `content` stores first 50KB; full text stored in Firebase Storage as `sources/{notebookId}/{sourceId}.txt`. Chunks reference storage.

`shortcut: 50KB Firestore field limit is generous for most study materials. Upgrade to full Storage-based chunking if users hit limits with very long documents.`

## Processing Pipeline (API Route: `POST /api/sources/process`)

```
Upload/URL → Validate (≤ 50MB) → Extract/Transcribe to Text → Chunk → Store Text → Delete Raw Upload
```

| Source Type | Extraction Method |
| ----------- | ----------------- |
| **PDF**     | `pdf-parse` (npm) — extract text per page |
| **DOCX**    | `mammoth` (npm) — convert to plain text |
| **MP3**     | Gemini API `generateContent` with audio input — transcription |
| **Text**    | Direct storage, no processing |
| **URL (web)** | Firecrawl `scrape` → markdown/text output |
| **URL (YouTube)** | Firecrawl or Gemini with video URL — extract transcript |
| **URL (Instagram)** | Firecrawl `scrape` — extract post text/caption |

### Chunking Strategy

Split extracted text into overlapping chunks for AI context:

- **Chunk size:** ~2000 characters (~500 tokens)
- **Overlap:** 200 characters between chunks
- **Purpose:** when user asks a question, relevant chunks are selected (simple keyword matching for V1) and sent as context to Gemini

`shortcut: keyword matching for chunk selection in V1. Upgrade to embedding-based retrieval (vector search) when Gemini free tier budget allows embedding API calls.`

## Implementation Notes

- File upload: client → temporary Firebase Storage path (`uploads/{notebookId}/{sourceId}`), then call `POST /api/sources/process`.
- **Auto-delete raw upload:** Once text extraction/transcription completes (or fails inside a `finally` block), the server deletes the raw uploaded file from Firebase Storage and sets `storagePath: null` so storage never fills up. Only extracted text is retained.
- URL sources: client sends URL → API route scrapes and processes into plain text.
- Processing is async from user perspective: source shows as "processing" immediately, updates to "ready" when done.
- Max file size: **50MB** per file.
- Max sources per notebook: 20 (V1 limit to manage token usage).

## Success Criteria

1. User can upload PDF, DOCX, MP3, and plain text files up to 50MB
2. User can add a URL (YouTube, Instagram, general web) and content is scraped
3. Raw uploaded files are transcribed/extracted to text only, then **automatically deleted** from Firebase Storage
4. Text content is stored in Firestore with chunks
5. MP3 files are transcribed via Gemini API
6. Source shows "processing" → "ready" status transition
7. Failed processing shows error message to user and still cleans up the temporary upload
8. Sources are visible to all notebook members
