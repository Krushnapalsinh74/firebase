import React, { useState, useEffect, useRef } from 'react';
import {
  FileUp,
  Sparkles,
  Layers,
  LibraryBig,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  BookOpen,
  FileText,
  ChevronRight,
  ChevronDown,
  Check,
  Copy,
  RotateCcw,
  Plus,
  ArrowRight,
  Database,
  Wand2,
  RefreshCw,
  HelpCircle,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  Download,
  ZoomIn,
  Link2,
  Code,
  X,
  Server,
  Activity,
  Settings2,
  UploadCloud,
  Globe,
  FileCheck,
  Square,
  Clock,
  XCircle,
  Play,
  Eye,
  StopCircle
} from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthStore } from '@/hooks/use-auth';
import {
  useListBoards,
  useListStandards,
  useListSubjects,
  useListAiProviders,
  useListQuestionTypes,
} from '@workspace/api-client-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { MathText } from '@/lib/math-text';

const LEGACY_PDF_ENGINE_API_BASE = 'https://qsd10pnq-8503.inc1.devtunnels.ms';
export const DEFAULT_PDF_ENGINE_API_BASE =
  import.meta.env.VITE_PIX2TEXT_API_BASE || 'https://ocr.kparkit.com';
const ACTIVE_PDF_EXTRACTION_JOB_KEY = 'kpark_admin_active_pdf_extraction_job';
const LOCAL_OCR_HOST_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/i;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const repairPastedJsonEscapes = (input: string) => {
  let repaired = '';
  let inString = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (inString && char === '\\') {
      const next = input[i + 1];
      if (next === undefined) {
        repaired += char;
        continue;
      }

      if ('"\\/bfnrtu'.includes(next)) {
        repaired += char + next;
      } else {
        repaired += '\\\\' + next;
      }
      i++;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      repaired += char;
      continue;
    }

    const next = input[i + 1];
    if (!inString && char === '\\' && next && '[]{}'.includes(next)) {
      repaired += next;
      i++;
      continue;
    }

    repaired += char;
  }

  return repaired;
};

const extractFirstJsonValue = (input: string) => {
  let start = -1;
  let inString = false;
  let escaped = false;
  const closers: string[] = [];

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (start === -1) {
      if (char === '{' || char === '[') {
        start = i;
        closers.push(char === '{' ? '}' : ']');
      }
      continue;
    }

    if (inString && escaped) {
      escaped = false;
      continue;
    }
    if (inString && char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (char === '{' || char === '[') {
      closers.push(char === '{' ? '}' : ']');
    } else if (char === '}' || char === ']') {
      if (closers.pop() !== char) {
        throw new Error('The pasted text contains mismatched JSON brackets.');
      }
      if (closers.length === 0) {
        return input.slice(start, i + 1);
      }
    }
  }

  if (start === -1) {
    throw new Error('No JSON object or array was found in the pasted text.');
  }
  return input.slice(start);
};

const parsePastedJson = (input: string) => {
  try {
    return JSON.parse(input);
  } catch {
    const candidate = extractFirstJsonValue(input);
    try {
      return JSON.parse(candidate);
    } catch {
      return JSON.parse(repairPastedJsonEscapes(candidate));
    }
  }
};

class PdfEngineNetworkError extends Error { }

async function fetchPdfEngineApi(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    if (error instanceof TypeError) {
      const appOrigin = typeof window !== 'undefined' ? window.location.origin : 'unknown';
      throw new PdfEngineNetworkError(
        `Unable to reach the Pix2Text API at ${url} from ${appOrigin}. Check that the service is running and allow this app origin in PIX2TEXT_CORS_ORIGINS.`
      );
    }
    throw error;
  }
}

async function postPdfChunk(url: string, body: FormData, chunkNumber: number, signal?: AbortSignal): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const response = await fetchPdfEngineApi(url, { method: 'POST', body, signal });
      const result = await response.json();
      if (!response.ok) {
        const detail = typeof result.detail === 'string' ? result.detail : result.error;
        throw new Error(detail || `Pix2Text API returned HTTP ${response.status} while uploading chunk ${chunkNumber}.`);
      }
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (!(error instanceof PdfEngineNetworkError) || attempt === maxAttempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

async function probePix2TextHealth(cleanBase: string): Promise<boolean> {
  try {
    const res = await fetch(`${cleanBase}/api/health`, { method: 'GET', signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function fetchPdfJobStatus(url: string, cleanBase: string, signal?: AbortSignal): Promise<Response> {
  const maxAttempts = 12;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      return await fetchPdfEngineApi(url, { signal });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (!(error instanceof PdfEngineNetworkError) || attempt === maxAttempts - 1) {
        if (error instanceof PdfEngineNetworkError && (await probePix2TextHealth(cleanBase))) {
          throw new Error(
            'Connection to the Pix2Text worker was interrupted mid-job while polling status (the OCR server is online now). Please retry.'
          );
        }
        throw error;
      }
      const delayMs = Math.min(4000, 750 * (attempt + 1));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error('Pix2Text job status could not be reached.');
}

export interface PdfEngineProcessResult {
  markdown: string;
  files: string[];
  imageUrls: string[];
  processingTimeMs: number;
  pageCount?: number;
}

async function processSinglePdfWithPix2Text(
  file: File,
  apiBase: string = DEFAULT_PDF_ENGINE_API_BASE,
  onStatusUpdate?: (status: string, elapsedMs?: number, progress?: number) => void,
  signal?: AbortSignal
): Promise<PdfEngineProcessResult> {
  const cleanBase = (apiBase || DEFAULT_PDF_ENGINE_API_BASE).replace(/\/+$/, '');
  const startedAt = Date.now();

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (onStatusUpdate) onStatusUpdate('Uploading PDF to Pix2Text...', 0, 15);

  const initResponse = await fetchPdfEngineApi(`${cleanBase}/api/pdf-uploads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, fileSize: file.size }),
    signal,
  });
  const uploadSession = await initResponse.json();
  if (!initResponse.ok || typeof uploadSession.uploadId !== 'string' || typeof uploadSession.chunkSize !== 'number') {
    const detail = typeof uploadSession.detail === 'string' ? uploadSession.detail : uploadSession.error;
    throw new Error(detail || `Pix2Text API returned HTTP ${initResponse.status}`);
  }

  if (onStatusUpdate) onStatusUpdate('Upload session ready...', 0, 15);
  const totalChunks = Math.ceil(file.size / uploadSession.chunkSize);
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const start = chunkIndex * uploadSession.chunkSize;
    const end = Math.min(file.size, start + uploadSession.chunkSize);
    const chunk = file.slice(start, end);
    const chunkForm = new FormData();
    chunkForm.append('chunk', chunk, 'chunk.bin');
    await postPdfChunk(
      `${cleanBase}/api/pdf-uploads/${encodeURIComponent(uploadSession.uploadId)}/chunks/${chunkIndex}`,
      chunkForm,
      chunkIndex + 1,
      signal
    );

    if (onStatusUpdate) {
      const percent = 15 + Math.floor((end / file.size) * 40);
      onStatusUpdate(`Uploading PDF (${chunkIndex + 1} of ${totalChunks} chunks)...`, 0, percent);
    }
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const completeResponse = await fetchPdfEngineApi(
    `${cleanBase}/api/pdf-uploads/${encodeURIComponent(uploadSession.uploadId)}/complete`,
    { method: 'POST', signal }
  );
  const uploadData = await completeResponse.json();
  if (!completeResponse.ok || !uploadData.success || typeof uploadData.jobId !== 'string') {
    const detail = typeof uploadData.detail === 'string' ? uploadData.detail : uploadData.error;
    throw new Error(detail || `Pix2Text API returned HTTP ${completeResponse.status}`);
  }

  if (onStatusUpdate) onStatusUpdate('Pix2Text processing queued...', 0, 60);
  const pollIntervalMs = 1500;
  let elapsedMs = 0;

  while (true) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, pollIntervalMs);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      }
    });
    elapsedMs += pollIntervalMs;

    const pollResponse = await fetchPdfJobStatus(
      `${cleanBase}/api/process-pdf/${encodeURIComponent(uploadData.jobId)}`,
      cleanBase,
      signal
    );
    const job = await pollResponse.json();
    if (!pollResponse.ok) {
      if (pollResponse.status === 404) {
        throw new Error(
          'Pix2Text worker restarted mid-job and cleared active jobs (common when a single PDF exceeds server memory).'
        );
      }
      const detail = typeof job.detail === 'string' ? job.detail : job.error;
      throw new Error(detail || `Pix2Text API returned HTTP ${pollResponse.status} while checking the job.`);
    }

    if (job.status === 'queued' || job.status === 'processing') {
      const status = job.status === 'queued'
        ? 'Waiting for Pix2Text to start...'
        : `Pix2Text is extracting the PDF (${(elapsedMs / 1000).toFixed(0)}s)...`;
      if (onStatusUpdate) onStatusUpdate(status, elapsedMs, Math.min(90, 60 + Math.floor(elapsedMs / 5000)));
      continue;
    }

    if (job.status === 'failed') {
      throw new Error(job.error || 'Pix2Text PDF processing failed.');
    }

    if (job.status !== 'completed') {
      throw new Error(`Pix2Text returned an unknown job status: ${job.status}`);
    }

    const files = Array.isArray(job.files) ? job.files : [];
    if (onStatusUpdate) onStatusUpdate('Pix2Text extraction complete!', job.processingTimeMs, 100);
    return {
      markdown: typeof job.markdown === 'string' ? job.markdown : '',
      files,
      imageUrls: files.filter((url: string) => /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(url)),
      processingTimeMs: job.processingTimeMs || Date.now() - startedAt,
    };
  }
}

/**
 * Splits large PDFs (>5 pages) into 5-page batches so Pix2Text never hits worker OOM/timeouts,
 * then merges the extracted Markdown and diagram URLs across all batches.
 */
export async function processPdfWithPix2Text(
  file: File,
  apiBase: string = DEFAULT_PDF_ENGINE_API_BASE,
  onStatusUpdate?: (status: string, elapsedMs?: number, progress?: number) => void,
  signal?: AbortSignal
): Promise<PdfEngineProcessResult> {
  const PAGES_PER_OCR_BATCH = 5;
  const startedAt = Date.now();
  let totalPages = 0;
  let sourcePdf: any = null;

  try {
    if (onStatusUpdate) onStatusUpdate('Inspecting PDF page count...', 0, 5);
    const { PDFDocument } = await import('pdf-lib');
    const arrayBuffer = await file.arrayBuffer();
    sourcePdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
    totalPages = sourcePdf.getPageCount();
  } catch (inspectErr) {
    console.warn('Could not inspect/split PDF via pdf-lib, uploading full file directly:', inspectErr);
    sourcePdf = null;
  }

  if (!sourcePdf || totalPages <= PAGES_PER_OCR_BATCH) {
    const res = await processSinglePdfWithPix2Text(file, apiBase, onStatusUpdate, signal);
    return { ...res, pageCount: totalPages || res.pageCount };
  }

  const { PDFDocument } = await import('pdf-lib');
  const totalBatches = Math.ceil(totalPages / PAGES_PER_OCR_BATCH);
  const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
  const markdownParts: string[] = [];
  const allFiles: string[] = [];
  const allImageUrls: string[] = [];
  const seenFiles = new Set<string>();
  const seenImgs = new Set<string>();

  for (let batchIdx = 0; batchIdx < totalBatches; batchIdx += 1) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const startPage = batchIdx * PAGES_PER_OCR_BATCH;
    const endPage = Math.min(totalPages, startPage + PAGES_PER_OCR_BATCH);
    const pageRangeLabel = `Pages ${startPage + 1}–${endPage} of ${totalPages}`;
    const batchBasePct = Math.floor((batchIdx / totalBatches) * 90);
    const batchSpanPct = Math.max(4, Math.floor(90 / totalBatches));

    if (onStatusUpdate) {
      onStatusUpdate(
        `Preparing OCR Batch ${batchIdx + 1}/${totalBatches} (${pageRangeLabel})...`,
        Date.now() - startedAt,
        5 + batchBasePct
      );
    }

    const subDoc = await PDFDocument.create();
    const indices = Array.from({ length: endPage - startPage }, (_, k) => startPage + k);
    const copiedPages = await subDoc.copyPages(sourcePdf, indices);
    copiedPages.forEach((p: any) => subDoc.addPage(p));
    const subBytes = await subDoc.save();
    const batchFile = new File(
      [new Uint8Array(subBytes)],
      `${baseName}_pages_${startPage + 1}_${endPage}.pdf`,
      { type: 'application/pdf' }
    );

    let batchResult: PdfEngineProcessResult | null = null;
    let lastBatchErr: any = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        batchResult = await processSinglePdfWithPix2Text(
          batchFile,
          apiBase,
          (subStatus, _elapsed, subPct) => {
            if (!onStatusUpdate) return;
            const scaled = 5 + batchBasePct + Math.floor(((subPct ?? 50) / 100) * batchSpanPct);
            const retryTag = attempt > 0 ? ' [Retry]' : '';
            onStatusUpdate(
              `Batch ${batchIdx + 1}/${totalBatches} (${pageRangeLabel})${retryTag}: ${subStatus}`,
              Date.now() - startedAt,
              Math.min(96, scaled)
            );
          },
          signal
        );
        break;
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        lastBatchErr = err;
        if (attempt === 0) {
          if (onStatusUpdate) {
            onStatusUpdate(
              `Batch ${batchIdx + 1}/${totalBatches} interrupted — retrying (${pageRangeLabel})...`,
              Date.now() - startedAt,
              5 + batchBasePct
            );
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }

    if (!batchResult) {
      throw new Error(
        `Batch ${batchIdx + 1}/${totalBatches} (${pageRangeLabel}) failed: ${lastBatchErr?.message || 'OCR error'}`
      );
    }

    if (batchResult.markdown.trim()) {
      markdownParts.push(`<!-- page ${startPage + 1} -->\n${batchResult.markdown.trim()}`);
    }
    for (const f of batchResult.files) {
      if (!seenFiles.has(f)) {
        seenFiles.add(f);
        allFiles.push(f);
      }
    }
    for (const u of batchResult.imageUrls) {
      if (!seenImgs.has(u)) {
        seenImgs.add(u);
        allImageUrls.push(u);
      }
    }
  }

  if (onStatusUpdate) onStatusUpdate(`Pix2Text OCR complete across all ${totalPages} pages!`, Date.now() - startedAt, 100);

  return {
    markdown: markdownParts.join('\n\n'),
    files: allFiles,
    imageUrls: allImageUrls,
    processingTimeMs: Date.now() - startedAt,
    pageCount: totalPages,
  };
}

export interface ExtractedPdfImage {
  id: string;
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
  name?: string;
}

interface ExtractedChapter {
  id?: string;
  name: string;
  description?: string;
  orderIndex?: number;
  subjectName?: string;
  selected?: boolean;
}

interface ExtractedTopic {
  id?: string;
  name: string;
  description?: string;
  chapterName: string;
  subjectName?: string;
  selected?: boolean;
}

export const AVAILABLE_LANGUAGES = [
  { code: 'en', label: 'English', native: 'English', flag: '🇬🇧' },
  { code: 'gu', label: 'Gujarati', native: 'ગુજરાતી', flag: '🇮🇳' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', flag: '🇮🇳' },
  { code: 'mr', label: 'Marathi', native: 'મરાઠી', flag: '🇮🇳' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்', flag: '🇮🇳' },
  { code: 'te', label: 'Telugu', native: 'తెలుగు', flag: '🇮🇳' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা', flag: '🇮🇳' },
  { code: 'kn', label: 'Kannada', native: 'ಕನ್ನಡ', flag: '🇮🇳' },
  { code: 'ml', label: 'Malayalam', native: 'മലയാളം', flag: '🇮🇳' },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', flag: '🇮🇳' },
  { code: 'ur', label: 'Urdu', native: 'اردو', flag: '🇮🇳' },
];

export const DEFAULT_QUESTION_TYPES = [
  { id: 'mcq', name: 'Multiple Choice (MCQ)', slug: 'mcq', icon: '🔘' },
  { id: 'true-false', name: 'True / False', slug: 'true-false', icon: '⚖️' },
  { id: 'fill-blank', name: 'Fill in Blanks', slug: 'fill-blank', icon: '✍️' },
  { id: 'short-answer', name: 'Short Answer', slug: 'short-answer', icon: '📝' },
  { id: 'long-answer', name: 'Long Answer', slug: 'long-answer', icon: '📄' },
  { id: 'very-short', name: 'Very Short Answer', slug: 'very-short', icon: '⚡' },
  { id: 'assertion-reason', name: 'Assertion & Reason', slug: 'assertion-reason', icon: '🧠' },
  { id: 'match-following', name: 'Match Following', slug: 'match-following', icon: '🔗' },
  { id: 'hots', name: 'HOTS Questions', slug: 'hots', icon: '🔥' },
  { id: 'numerical', name: 'Numerical / Math', slug: 'numerical', icon: '🔢' },
  { id: 'case-study', name: 'Case Study', slug: 'case-study', icon: '📊' },
  { id: 'one-word', name: 'One Word', slug: 'one-word', icon: '💡' },
];

interface ExtractedQuestion {
  id?: string;
  question: string;
  questionType?: string; t
  difficulty?: 'easy' | 'medium' | 'hard';
  difficultyScore?: number;
  correctAnswer?: string;
  options?: Array<{ id: string; text: string }> | null;
  explanation?: string;
  marks?: number;
  subjectName?: string;
  chapterName?: string;
  topicName?: string;
  imageRef?: string;
  imageUrl?: string;
  selected?: boolean;
  isAiGeneratedVariant?: boolean;
  detectedLanguage?: string;
  translations?: Record<string, {
    question: string;
    options?: Array<{ id: string; text: string }> | null;
    explanation?: string;
    correctAnswer?: string;
  }>;
}

/**
 * Resolves diagram image URL for a question by matching the exact image name,
 * full filename, base name, numeric index, URL, or embedded markdown image reference.
 */
export function resolveQuestionDiagramImage(
  q: any,
  imagesList: ExtractedPdfImage[],
  doclingBase: string = DEFAULT_PDF_ENGINE_API_BASE
): string | undefined {
  if (!q || !imagesList || imagesList.length === 0) return undefined;

  const cleanBase = (doclingBase || DEFAULT_PDF_ENGINE_API_BASE).replace(/\/+$/, '');

  // Helper: extracts the clean filename from any path/URL (e.g. "/api/files/job/image_0.png" -> "image_0.png")
  const getBasename = (str: string): string => {
    if (!str) return '';
    const clean = str.split('?')[0].split('#')[0].trim();
    const parts = clean.split(/[/\\]/);
    return parts[parts.length - 1] || clean;
  };

  // Helper: removes file extension (e.g. "image_0.png" -> "image_0")
  const stripExt = (str: string): string => {
    return str.replace(/\.(png|jpe?g|webp|gif|svg)$/i, '').trim();
  };

  // 1. Direct valid absolute HTTP or data: URL in imageUrl
  if (q.imageUrl && typeof q.imageUrl === 'string' && q.imageUrl.trim()) {
    let url = q.imageUrl.trim();
    if (url.startsWith('/api/files/')) {
      url = `${cleanBase}${url}`;
    }
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:image/')) {
      return url;
    }
  }

  // 2. Gather all candidate references from AI question object
  const candidates: string[] = [];

  const addCandidate = (val: any) => {
    if (val == null) return;
    if (typeof val === 'number') {
      candidates.push(String(val));
    } else if (typeof val === 'string' && val.trim()) {
      candidates.push(val.trim());
    }
  };

  addCandidate(q.imageRef);
  addCandidate(q.image_ref);
  addCandidate(q.image);
  addCandidate(q.diagramRef);
  addCandidate(q.imageUrl);
  addCandidate(q.image_name);
  addCandidate(q.imageName);
  addCandidate(q.figure);

  // 3. For every candidate reference returned by AI, attempt matching against imagesList
  for (const raw of candidates) {
    const cleanRef = raw.replace(/[\[\]]/g, '').trim();
    const refBasename = getBasename(cleanRef).toLowerCase();
    const refBaseNoExt = stripExt(refBasename).toLowerCase();

    // A) Direct matching against image URLs / filenames
    for (const img of imagesList) {
      const imgDataUrl = img.dataUrl || '';
      const imgName = (img.name || '').toLowerCase();
      const imgBasename = getBasename(imgDataUrl).toLowerCase();
      const imgBaseNoExt = stripExt(imgBasename).toLowerCase();

      // Exact filename match (e.g. "image_0.png" === "image_0.png" or "Docling Diagram: image_0.png")
      if (refBasename && (imgBasename === refBasename || imgName.includes(refBasename))) {
        return imgDataUrl.startsWith('/api/files/') ? `${cleanBase}${imgDataUrl}` : imgDataUrl;
      }

      // Base name match without extension (e.g. "image_0" === "image_0")
      if (refBaseNoExt && (imgBaseNoExt === refBaseNoExt || imgName.includes(refBaseNoExt))) {
        return imgDataUrl.startsWith('/api/files/') ? `${cleanBase}${imgDataUrl}` : imgDataUrl;
      }

      // Exact full URL or path match
      if (cleanRef.toLowerCase() === imgDataUrl.toLowerCase() || imgDataUrl.toLowerCase().endsWith(cleanRef.toLowerCase())) {
        return imgDataUrl.startsWith('/api/files/') ? `${cleanBase}${imgDataUrl}` : imgDataUrl;
      }
    }

    // B) Tag matching: IMAGE_1, IMAGE_2, IMAGE_0, etc.
    const tagMatch = cleanRef.match(/IMAGE_?(\d+)/i) || cleanRef.match(/FIGURE_?(\d+)/i) || cleanRef.match(/FIG_?(\d+)/i) || cleanRef.match(/^(\d+)$/);
    if (tagMatch) {
      const num = parseInt(tagMatch[1], 10);
      // Try 1-based index (IMAGE_1 -> index 0)
      if (num >= 1 && imagesList[num - 1]?.dataUrl) {
        const u = imagesList[num - 1].dataUrl;
        return u.startsWith('/api/files/') ? `${cleanBase}${u}` : u;
      }
      // Try 0-based index (IMAGE_0 -> index 0)
      if (num === 0 && imagesList[0]?.dataUrl) {
        const u = imagesList[0].dataUrl;
        return u.startsWith('/api/files/') ? `${cleanBase}${u}` : u;
      }
    }

    // C) Direct /api/files/ or HTTP URL in candidate
    if (cleanRef.startsWith('/api/files/')) {
      return `${cleanBase}${cleanRef}`;
    }
    if (cleanRef.startsWith('http://') || cleanRef.startsWith('https://') || cleanRef.startsWith('data:image/')) {
      return cleanRef;
    }
  }

  // 4. Fallback: Search question text, title, and explanation for image filenames or tags
  const combinedText = `${q.question || q.questionText || ''} ${q.explanation || ''} ${q.solution || ''}`;

  // Search for direct image filenames like image_0.png, figure_1.png in text
  for (const img of imagesList) {
    const imgBasename = getBasename(img.dataUrl).toLowerCase();
    if (imgBasename && combinedText.toLowerCase().includes(imgBasename)) {
      return img.dataUrl.startsWith('/api/files/') ? `${cleanBase}${img.dataUrl}` : img.dataUrl;
    }
  }

  // Search for [IMAGE_N] or IMAGE_N in text
  const textMatch = combinedText.match(/\[IMAGE_?(\d+)\]/i) || combinedText.match(/\bIMAGE_(\d+)\b/i) || combinedText.match(/!\[.*?\]\((.*?)\)/);
  if (textMatch) {
    if (textMatch[1] && /^\d+$/.test(textMatch[1])) {
      const idx = parseInt(textMatch[1], 10) - 1;
      if (idx >= 0 && imagesList[idx]?.dataUrl) {
        const u = imagesList[idx].dataUrl;
        return u.startsWith('/api/files/') ? `${cleanBase}${u}` : u;
      }
    } else if (textMatch[1]) {
      const matchedPath = textMatch[1].trim();
      const matchedBase = getBasename(matchedPath).toLowerCase();
      const found = imagesList.find(img => getBasename(img.dataUrl).toLowerCase() === matchedBase);
      if (found?.dataUrl) {
        return found.dataUrl.startsWith('/api/files/') ? `${cleanBase}${found.dataUrl}` : found.dataUrl;
      }
    }
  }

  return undefined;
}

export default function PdfExtractorPage() {
  const { toast } = useToast();
  const token = useAuthStore((s) => s.token);

  // Question Types Data
  const { data: dbQuestionTypes } = useListQuestionTypes();
  const availableQuestionTypesList = React.useMemo(() => {
    if (dbQuestionTypes?.data && dbQuestionTypes.data.length > 0) {
      return dbQuestionTypes.data.map((qt: any) => ({
        id: String(qt.id),
        name: qt.name,
        slug: qt.slug || qt.name.toLowerCase().replace(/\s+/g, '-'),
        icon: DEFAULT_QUESTION_TYPES.find(d => d.slug === qt.slug)?.icon || '📝',
      }));
    }
    return DEFAULT_QUESTION_TYPES;
  }, [dbQuestionTypes]);

  // Hierarchy Data
  const { data: boards } = useListBoards({ limit: 500 });
  const [selectedBoardId, setSelectedBoardId] = useState<string>('');
  const { data: standards } = useListStandards(
    selectedBoardId ? { boardId: parseInt(selectedBoardId), limit: 500 } : { limit: 500 }
  );
  const [selectedStandardId, setSelectedStandardId] = useState<string>('');
  const { data: subjects, refetch: refetchSubjects } = useListSubjects(
    selectedStandardId ? { standardId: parseInt(selectedStandardId), limit: 500 } : { limit: 500 }
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [hierarchySubjects, setHierarchySubjects] = useState<Array<{ id: number; name: string }>>([]);
  const [hierarchyChapters, setHierarchyChapters] = useState<Array<{ id: number; name: string; orderIndex: number; subjectId: number; subjectName: string }>>([]);
  const [hierarchyTopics, setHierarchyTopics] = useState<Array<{ id: number; name: string; chapterId: number; chapterName: string; subjectId: number; subjectName: string }>>([]);
  const [isLoadingSubjectTopics, setIsLoadingSubjectTopics] = useState(false);
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>('all');
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<string>('all');

  const refreshHierarchy = React.useCallback(async () => {
    if (!selectedStandardId || !token) {
      setHierarchySubjects([]);
      setHierarchyChapters([]);
      setHierarchyTopics([]);
      return;
    }
    setIsLoadingSubjectTopics(true);
    try {
      const res = await fetch(`/api/ai/subject-topics?standardId=${encodeURIComponent(selectedStandardId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = res.ok ? await res.json() : { subjects: [], chapters: [], topics: [] };
      setHierarchySubjects(Array.isArray(data?.subjects) ? data.subjects : []);
      setHierarchyChapters(Array.isArray(data?.chapters) ? data.chapters : []);
      setHierarchyTopics(Array.isArray(data?.topics) ? data.topics : []);
    } catch {
      setHierarchySubjects([]);
      setHierarchyChapters([]);
      setHierarchyTopics([]);
    } finally {
      setIsLoadingSubjectTopics(false);
    }
  }, [selectedStandardId, token]);

  useEffect(() => {
    void refreshHierarchy();
  }, [refreshHierarchy]);

  const chaptersForSelectedSubject = React.useMemo(() => {
    if (!selectedSubjectId) return [];
    return hierarchyChapters.filter((c) => String(c.subjectId) === selectedSubjectId);
  }, [hierarchyChapters, selectedSubjectId]);

  const subjectTopics = React.useMemo(() => {
    return hierarchyTopics.filter((t) => {
      if (selectedSubjectId && String(t.subjectId) !== selectedSubjectId) return false;
      if (selectedChapterId && String(t.chapterId) !== selectedChapterId) return false;
      return true;
    });
  }, [hierarchyTopics, selectedSubjectId, selectedChapterId]);

  // AI Providers Data
  const { data: providers } = useListAiProviders();
  const [providerId, setProviderId] = useState<string>('');
  const [model, setModel] = useState<string>('');

  // State: Step 1 PDF Upload & Server Job State
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [serverFileMeta, setServerFileMeta] = useState<{
    jobId: string;
    fileName: string;
    fileSize: number;
    pageCount: number;
    status: string;
  } | null>(null);
  const [isExtractingText, setIsExtractingText] = useState(false);
  const [processingStatusText, setProcessingStatusText] = useState('');
  const [extractionProgress, setExtractionProgress] = useState(0);
  const [extractedText, setExtractedText] = useState('');
  const [pageCount, setPageCount] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const healthCheckRequestId = useRef(0);

  // State: Pix2Text API Endpoint & OCR Engine Integration
  const [ocrEngine, setOcrEngine] = useState<'auto' | 'ai_vision' | 'pix2text' | 'direct_pdf'>('auto');
  const [doclingApiUrl, setDoclingApiUrl] = useState<string>(() => {
    const storedApiUrl = localStorage.getItem('pix2text_api_url');
    if (storedApiUrl === LEGACY_PDF_ENGINE_API_BASE) {
      localStorage.setItem('pix2text_api_url', DEFAULT_PDF_ENGINE_API_BASE);
      return DEFAULT_PDF_ENGINE_API_BASE;
    }
    return storedApiUrl || DEFAULT_PDF_ENGINE_API_BASE;
  });
  const [doclingServerStatus, setDoclingServerStatus] = useState<'unknown' | 'checking' | 'online' | 'offline'>('unknown');
  const [doclingHealthError, setDoclingHealthError] = useState('');
  const [doclingEngineInfo, setDoclingEngineInfo] = useState<{ engine?: string; doclingAvailable?: boolean; maxConcurrentJobs?: number } | null>(null);
  const [lastExtractionSource, setLastExtractionSource] = useState<'pix2text' | null>(null);

  // Check Pix2Text server health on load and when endpoint URL changes
  const checkDoclingHealth = async (urlToCheck?: string) => {
    const requestId = ++healthCheckRequestId.current;
    const targetUrl = (urlToCheck || doclingApiUrl).trim().replace(/\/+$/, '');
    setDoclingServerStatus('checking');
    setDoclingHealthError('');
    try {
      const res = await fetchPdfEngineApi(`${targetUrl}/api/health`, { method: 'GET' });
      if (!res.ok) {
        throw new Error(`Pix2Text health check returned HTTP ${res.status}.`);
      }

      const data = await res.json();
      if (requestId !== healthCheckRequestId.current) return;
      if (data.status !== 'ok') {
        throw new Error('Pix2Text health check returned an unexpected response.');
      }

      setDoclingEngineInfo(data);
      setDoclingServerStatus('online');
    } catch (error) {
      if (requestId !== healthCheckRequestId.current) return;
      setDoclingEngineInfo(null);
      setDoclingServerStatus('offline');
      setDoclingHealthError(error instanceof Error ? error.message : 'Pix2Text health check failed.');
    }
  };

  useEffect(() => {
    checkDoclingHealth();
  }, [doclingApiUrl]);

  // State: Diagrams & Images (Extracted automatically by Docling AI)
  const [extractedImages, setExtractedImages] = useState<ExtractedPdfImage[]>([]);
  const [imagePreviewModal, setImagePreviewModal] = useState<ExtractedPdfImage | null>(null);
  const [targetQuestionForImage, setTargetQuestionForImage] = useState<string | null>(null);
  const [isAttachPickerOpen, setIsAttachPickerOpen] = useState(false);

  // State: Step 2 Extraction Settings, Question Types & Multi-Language
  const [mode, setMode] = useState<'full' | 'curriculum' | 'questions'>('full');
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(['en']);
  const [selectedQuestionTypes, setSelectedQuestionTypes] = useState<string[]>([]);
  const [customPrompt, setCustomPrompt] = useState('');
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiProgressText, setAiProgressText] = useState('');
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [isJsonDialogOpen, setIsJsonDialogOpen] = useState(false);
  const [rawJsonInput, setRawJsonInput] = useState('');
  const pdfAbortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const activeExtractionJobIdRef = useRef<string | null>(null);
  const liveExtractedCountRef = useRef<number>(0);
  const drivingServerJobRef = useRef<string | null>(null);

  const applyServerJobSnapshot = (
    payload: {
      job?: any;
      extractedText?: string;
      chapters?: ExtractedChapter[];
      topics?: ExtractedTopic[];
      questions?: ExtractedQuestion[];
    } | null | undefined,
    opts?: { restoreConfig?: boolean; switchTab?: boolean }
  ) => {
    const job = payload?.job;
    if (!job) return;

    activeExtractionJobIdRef.current = job.id;
    if (typeof job.agentLogs === 'string') {
      setLiveAgentLogs(job.agentLogs);
    }
    setServerFileMeta({
      jobId: job.id,
      fileName: job.fileName || 'Uploaded PDF',
      fileSize: Number(job.fileSize) || 0,
      pageCount: Number(job.pageCount) || 0,
      status: job.status,
    });
    if (job.pageCount) setPageCount(Number(job.pageCount));
    if (Array.isArray(job.extractedImages) && job.extractedImages.length > 0) {
      setExtractedImages(job.extractedImages);
    }
    if (typeof payload?.extractedText === 'string' && payload.extractedText.trim().length > 0) {
      setExtractedText(payload.extractedText);
      setLastExtractionSource('pix2text');
    }

    if (opts?.restoreConfig && job.aiConfig) {
      const cfg = job.aiConfig;
      if (cfg.boardId) setSelectedBoardId(String(cfg.boardId));
      if (cfg.standardId) setSelectedStandardId(String(cfg.standardId));
      if (cfg.subjectId) setSelectedSubjectId(String(cfg.subjectId));
      if (cfg.chapterId) setSelectedChapterId(String(cfg.chapterId));
      if (cfg.mode) setMode(cfg.mode);
      if (cfg.providerId) setProviderId(String(cfg.providerId));
      if (cfg.model) setModel(String(cfg.model));
      if (typeof cfg.customPrompt === 'string') setCustomPrompt(cfg.customPrompt);
      if (Array.isArray(cfg.questionTypes)) setSelectedQuestionTypes(cfg.questionTypes);
      if (Array.isArray(cfg.languages) && cfg.languages.length > 0) setSelectedLanguages(cfg.languages);
    }

    const chaps = payload?.chapters || job.chapters;
    const tops = payload?.topics || job.topics;
    const qs = payload?.questions;

    if (Array.isArray(chaps) || Array.isArray(tops) || Array.isArray(qs)) {
      const restoredChapters = (chaps || []).map((c: any, index: number) => ({
        ...c,
        id: c.id || `chapter_srv_${index}`,
        selected: c.selected ?? true,
      }));
      const restoredTopics = (tops || []).map((t: any, index: number) => ({
        ...t,
        id: t.id || `topic_srv_${index}`,
        selected: t.selected ?? true,
      }));
      const imgs = Array.isArray(job.extractedImages) ? job.extractedImages : [];
      const restoredQuestions: ExtractedQuestion[] = (qs || []).map((q: any, index: number) => ({
        ...q,
        id: q.id || `q_srv_${index}`,
        selected: q.selected ?? true,
        imageUrl: resolveQuestionDiagramImage(q, imgs, job.doclingApiUrl || doclingApiUrl) || q.imageUrl,
        translations: q.translations && typeof q.translations === 'object' ? q.translations : {},
      }));

      if (restoredChapters.length > 0 || qs !== undefined) {
        liveExtractedCountRef.current = restoredQuestions.length;
        setChapters(restoredChapters);
        setTopics(restoredTopics);
        if (qs !== undefined) setQuestions(restoredQuestions);
        if (opts?.switchTab && (restoredQuestions.length > 0 || restoredChapters.length > 0)) {
          setActiveReviewTab(restoredQuestions.length > 0 && restoredChapters.length === 0 ? 'questions' : 'chapters');
        }
      }
    }
  };

  const fetchServerJobResults = async (jobId: string, signal?: AbortSignal, opts?: { skipText?: boolean }) => {
    const qs = opts?.skipText ? 'includeResults=1&skipText=1' : 'includeResults=1';
    const res = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}?${qs}`, {
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return res.json();
  };

  /**
   * Drives a server-stored PDF job forward cleanly in bounded <35s server steps.
   * Safe across page reloads (reconnects automatically) and has NO 1-hour timeout ceiling.
   */
  const driveServerPdfJob = async (jobId: string, signal: AbortSignal, initialJob?: any) => {
    if (drivingServerJobRef.current === jobId) return initialJob || null;
    drivingServerJobRef.current = jobId;

    let prevOcrBatches = Number(initialJob?.completedOcrBatches ?? -1);
    let prevQuestionsCount = Number(initialJob?.questionsCount ?? -1);
    let prevPhase = String(initialJob?.phase ?? '');

    const syncUiFlags = (j: any) => {
      const pct = Math.round(Number(j.progress) || 0);
      if (typeof j.agentLogs === 'string') {
        setLiveAgentLogs(j.agentLogs);
      }
      setServerFileMeta({
        jobId: j.id,
        fileName: j.fileName || 'Uploaded PDF',
        fileSize: Number(j.fileSize) || 0,
        pageCount: Number(j.pageCount) || 0,
        status: j.status,
      });
      if (j.status === 'ocr_processing') {
        setIsExtractingText(true);
        setProcessingStatusText(j.statusText || 'Running Pix2Text OCR on server...');
        setExtractionProgress(pct);
        if (j.autoStartAi) {
          setIsAiProcessing(true);
          setAiProgressText(j.statusText || 'OCR running on server (AI queued)...');
        }
      } else if (j.status === 'ocr_ready') {
        setIsExtractingText(false);
        setExtractionProgress(100);
        setProcessingStatusText('');
        if (!j.autoStartAi) {
          setIsAiProcessing(false);
          setAiProgressText('');
        }
      } else if (j.status === 'ai_processing') {
        setIsExtractingText(false);
        setProcessingStatusText('');
        setIsAiProcessing(true);
        setAiProgressText(j.statusText || 'AI extraction running on server...');
      }
    };

    try {
      while (!signal.aborted) {
        let stepRes: Response;
        try {
          stepRes = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/step`, {
            method: 'POST',
            signal,
            headers: { Authorization: `Bearer ${token}` },
          });
        } catch (netErr: any) {
          if (signal.aborted || netErr?.name === 'AbortError') return null;
          setProcessingStatusText('Reconnecting to server job...');
          setAiProgressText('Reconnecting to server extraction job...');
          await new Promise((r) => window.setTimeout(r, 2000));
          continue;
        }

        if (stepRes.status === 404) {
          try { localStorage.removeItem(ACTIVE_PDF_EXTRACTION_JOB_KEY); } catch { }
          throw new Error('Server PDF job no longer exists.');
        }

        if (stepRes.status >= 500) {
          setAiProgressText('Temporary server busy — retrying step...');
          await new Promise((r) => window.setTimeout(r, 2000));
          continue;
        }

        const stepData = await stepRes.json().catch(() => null);
        if (!stepRes.ok || !stepData?.job) {
          throw new Error(stepData?.error || `Server step returned HTTP ${stepRes.status}`);
        }

        const job = stepData.job;
        syncUiFlags(job);

        const ocrProgressed = Number(job.completedOcrBatches) > prevOcrBatches || (job.status === 'ocr_ready' && prevPhase !== 'done_ocr');
        const completedSegs = Number(job.completedSegments) || 0;
        const shouldSyncMidAi =
          job.status === 'completed' ||
          job.status === 'ocr_ready' ||
          job.phase !== prevPhase ||
          (Number(job.questionsCount) > prevQuestionsCount && (completedSegs <= 3 || completedSegs % 5 === 0));

        if (ocrProgressed || shouldSyncMidAi) {
          prevOcrBatches = Number(job.completedOcrBatches) || 0;
          prevQuestionsCount = Number(job.questionsCount) || 0;
          prevPhase = job.status === 'ocr_ready' ? 'done_ocr' : String(job.phase || '');

          const full = await fetchServerJobResults(jobId, signal, {
            skipText: job.status === 'ai_processing',
          }).catch(() => null);
          if (full) {
            applyServerJobSnapshot(full, {
              switchTab: job.status === 'completed',
            });
          }
        }

        if (job.status === 'ocr_ready' && !job.autoStartAi) {
          toast({
            title: '✨ Server OCR Complete',
            description: `Extracted Markdown & ${job.extractedImages?.length || 0} diagram(s) on the server across ${job.pageCount || ''} pages.`,
          });
          return job;
        }

        if (job.status === 'completed') {
          toast({
            title: 'Extraction Complete! 🎉',
            description: `Extracted ${job.chapters?.length || 0} Chapters, ${job.topics?.length || 0} Topics, and ${job.questionsCount || 0} Questions on the server.`,
          });
          return job;
        }

        if (job.status === 'failed') {
          throw new Error(job.error || job.statusText || 'Server PDF job failed.');
        }

        if (job.status === 'cancelled') {
          return job;
        }

        if (stepData.busy) {
          await new Promise((r) => window.setTimeout(r, 1500));
        } else {
          await new Promise((r) => window.setTimeout(r, 200));
        }
      }
      return null;
    } finally {
      if (drivingServerJobRef.current === jobId) {
        drivingServerJobRef.current = null;
      }
    }
  };

  // Automatic page-reload recovery: fetch latest active/completed server PDF job on load
  useEffect(() => {
    if (!token) return;

    const controller = new AbortController();

    void (async () => {
      try {
        let res = await fetch('/api/ai/pdf-jobs/active?includeResults=1', {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${token}` },
        });
        let data = res.ok ? await res.json().catch(() => null) : null;

        if (!data?.job) {
          let storedJobId: string | null = null;
          try { storedJobId = localStorage.getItem(ACTIVE_PDF_EXTRACTION_JOB_KEY); } catch { }
          if (storedJobId) {
            res = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(storedJobId)}?includeResults=1`, {
              signal: controller.signal,
              headers: { Authorization: `Bearer ${token}` },
            });
            data = res.ok ? await res.json().catch(() => null) : null;
          }
        }

        const job = data?.job;
        if (!job || controller.signal.aborted) return;

        try { localStorage.setItem(ACTIVE_PDF_EXTRACTION_JOB_KEY, job.id); } catch { }
        applyServerJobSnapshot(data, { restoreConfig: true, switchTab: job.status === 'completed' });

        if (job.status === 'ocr_processing' || job.status === 'ai_processing') {
          if (job.status === 'ocr_processing') {
            pdfAbortRef.current = controller;
            setIsExtractingText(true);
            setProcessingStatusText(job.statusText || 'Resuming server OCR...');
            setExtractionProgress(Math.round(Number(job.progress) || 10));
          }
          if (job.status === 'ai_processing' || job.autoStartAi) {
            aiAbortRef.current = controller;
            setIsAiProcessing(true);
            setAiProgressText(job.statusText || 'Resuming server AI extraction...');
          }
          await driveServerPdfJob(job.id, controller.signal, job);
        } else if (job.status === 'failed' && job.error) {
          setExtractionError(job.error);
        }
      } catch (err: any) {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setExtractionError(err?.message || 'Could not resume server PDF job.');
        }
      } finally {
        if (pdfAbortRef.current === controller) {
          pdfAbortRef.current = null;
          setIsExtractingText(false);
          setProcessingStatusText('');
        }
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setIsAiProcessing(false);
          setAiProgressText('');
        }
      }
    })();

    return () => {
      // Abort ONLY the client polling loop on unmount/refresh — NEVER cancel the server job!
      controller.abort();
    };
  }, [token]);

  // State: Step 3 Extracted Review Items & Language Switcher
  const [chapters, setChapters] = useState<ExtractedChapter[]>([]);
  const [topics, setTopics] = useState<ExtractedTopic[]>([]);
  const [questions, setQuestions] = useState<ExtractedQuestion[]>([]);
  const [activeReviewTab, setActiveReviewTab] = useState<'chapters' | 'questions' | 'images' | 'rawText' | 'jobs'>('chapters');
  const [activeViewLang, setActiveViewLang] = useState<string>('en');
  const [isDualView, setIsDualView] = useState(false);
  const [isTranslatingQuestions, setIsTranslatingQuestions] = useState(false);
  const [translateTargetLang, setTranslateTargetLang] = useState<string>('gu');
  const [isSolvingQuestions, setIsSolvingQuestions] = useState(false);

  // State: Server PDF Tasks & Jobs List (mirrors Generation Jobs tab)
  const [serverJobsList, setServerJobsList] = useState<any[]>([]);
  const [isLoadingJobsList, setIsLoadingJobsList] = useState(false);
  const [savingJobId, setSavingJobId] = useState<string | null>(null);
  const [isSavingAllJobs, setIsSavingAllJobs] = useState(false);
  const [liveAgentLogs, setLiveAgentLogs] = useState<string>('');
  const [showInlineLogs, setShowInlineLogs] = useState<boolean>(false);
  const [jobDetailsModal, setJobDetailsModal] = useState<{ job: any; questions: ExtractedQuestion[]; loading: boolean } | null>(null);
  const jobDetailsLogRef = useRef<HTMLPreElement | null>(null);
  const inlineLogRef = useRef<HTMLPreElement | null>(null);

  const fetchServerJobsList = React.useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/ai/pdf-jobs?limit=50', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.data)) {
        setServerJobsList(data.data);
      }
    } catch { }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    setIsLoadingJobsList(true);
    void fetchServerJobsList().finally(() => setIsLoadingJobsList(false));
  }, [token, fetchServerJobsList]);

  useEffect(() => {
    if (!token) return;
    const hasRunning = serverJobsList.some((j) =>
      ['uploading', 'ocr_processing', 'ai_processing'].includes(j.status)
    );
    if (!hasRunning && activeReviewTab !== 'jobs' && !isAiProcessing && !isExtractingText) return;
    const timer = window.setInterval(() => {
      void fetchServerJobsList();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [token, serverJobsList, activeReviewTab, isAiProcessing, isExtractingText, fetchServerJobsList]);

  // Poll open Job Details modal every 2s while job is running (just like Jobs tab)
  const modalJobId = jobDetailsModal?.job?.id as string | undefined;
  const modalJobStatus = jobDetailsModal?.job?.status as string | undefined;
  useEffect(() => {
    if (!token || !modalJobId) return;
    const isModalRunning = ['uploading', 'ocr_processing', 'ai_processing'].includes(modalJobStatus || '');
    if (!isModalRunning) return;
    const timer = window.setInterval(() => {
      void fetchServerJobResults(modalJobId)
        .then((data) => {
          if (!data?.job) return;
          setJobDetailsModal((prev) =>
            prev && prev.job?.id === modalJobId
              ? {
                job: data.job,
                questions: Array.isArray(data.questions) ? data.questions : prev.questions,
                loading: false,
              }
              : prev
          );
        })
        .catch(() => { });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [token, modalJobId, modalJobStatus]);

  useEffect(() => {
    if (jobDetailsLogRef.current) {
      jobDetailsLogRef.current.scrollTop = jobDetailsLogRef.current.scrollHeight;
    }
  }, [jobDetailsModal?.job?.agentLogs]);

  useEffect(() => {
    if (inlineLogRef.current && showInlineLogs) {
      inlineLogRef.current.scrollTop = inlineLogRef.current.scrollHeight;
    }
  }, [liveAgentLogs, showInlineLogs]);

  const handleOpenServerJob = async (jobId: string) => {
    if (!token) return;
    try {
      const data = await fetchServerJobResults(jobId);
      if (!data?.job) {
        toast({ variant: 'destructive', title: 'Job Not Found', description: 'Could not load this PDF job from server.' });
        return;
      }
      const job = data.job;
      try { localStorage.setItem(ACTIVE_PDF_EXTRACTION_JOB_KEY, job.id); } catch { }
      setSaveSuccess(null);
      setExtractionError(job.status === 'failed' ? (job.error || 'PDF job failed.') : null);
      applyServerJobSnapshot(data, { restoreConfig: true, switchTab: true });

      if (job.status === 'ocr_processing' || job.status === 'ai_processing') {
        pdfAbortRef.current?.abort();
        aiAbortRef.current?.abort();
        const controller = new AbortController();
        if (job.status === 'ocr_processing') {
          pdfAbortRef.current = controller;
          setIsExtractingText(true);
          setProcessingStatusText(job.statusText || 'Resuming server OCR...');
          setExtractionProgress(Math.round(Number(job.progress) || 10));
        }
        if (job.status === 'ai_processing' || job.autoStartAi) {
          aiAbortRef.current = controller;
          setIsAiProcessing(true);
          setAiProgressText(job.statusText || 'Resuming server AI extraction...');
        }
        void driveServerPdfJob(job.id, controller.signal, job).finally(() => {
          void fetchServerJobsList();
          if (pdfAbortRef.current === controller) {
            pdfAbortRef.current = null;
            setIsExtractingText(false);
            setProcessingStatusText('');
          }
          if (aiAbortRef.current === controller) {
            aiAbortRef.current = null;
            setIsAiProcessing(false);
            setAiProgressText('');
          }
        });
      } else {
        toast({
          title: 'Loaded Server Job',
          description: `Loaded "${job.fileName}" (${data.questions?.length || 0} questions) into Review.`,
        });
      }
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed to Open Job', description: err.message || 'Error loading job' });
    }
  };

  const handleOpenJobDetails = async (job: any) => {
    setJobDetailsModal({ job, questions: [], loading: true });
    try {
      const data = await fetchServerJobResults(job.id);
      setJobDetailsModal({
        job: data?.job || job,
        questions: Array.isArray(data?.questions) ? data.questions : [],
        loading: false,
      });
    } catch {
      setJobDetailsModal({ job, questions: [], loading: false });
    }
  };

  const saveServerJobPayloadToDb = async (jobId: string): Promise<{ savedQuestions: number; pendingApproval?: boolean }> => {
    const data = await fetchServerJobResults(jobId);
    if (!data?.job) throw new Error('Could not load job data from server.');
    const job = data.job;
    const chaps = Array.isArray(data.chapters) ? data.chapters : [];
    const tops = Array.isArray(data.topics) ? data.topics : [];
    const qs = Array.isArray(data.questions) ? data.questions : [];
    if (chaps.length === 0 && tops.length === 0 && qs.length === 0) {
      throw new Error('This job has no extracted chapters, topics, or questions to save.');
    }

    const effBoardId = job.aiConfig?.boardId || (selectedBoardId ? parseInt(selectedBoardId) : undefined);
    const effStandardId = job.aiConfig?.standardId || (selectedStandardId ? parseInt(selectedStandardId) : undefined);
    if (!effBoardId || !effStandardId) {
      throw new Error('Please select Board and Standard before saving this job.');
    }

    const SAVE_BATCH_SIZE = 100;
    const questionBatches: any[][] = [];
    if (qs.length === 0) {
      questionBatches.push([]);
    } else {
      for (let i = 0; i < qs.length; i += SAVE_BATCH_SIZE) {
        questionBatches.push(qs.slice(i, i + SAVE_BATCH_SIZE));
      }
    }

    let totalSavedSubjects = 0;
    let totalSavedChapters = 0;
    let totalSavedTopics = 0;
    let totalSavedQuestions = 0;

    for (let bIdx = 0; bIdx < questionBatches.length; bIdx++) {
      const res = await fetch('/api/ai/import-extracted', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          boardId: effBoardId,
          standardId: effStandardId,
          subjectId: job.aiConfig?.subjectId || (selectedSubjectId ? parseInt(selectedSubjectId) : undefined),
          chapters: bIdx === 0 ? chaps : [],
          topics: bIdx === 0 ? tops : [],
          questions: questionBatches[bIdx]!,
          providerId: job.aiConfig?.providerId || (providerId ? parseInt(providerId) : undefined),
          modelUsed: job.aiConfig?.model || model,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || 'Failed saving job batch to database.');
      }
      const resData = await res.json();
      if (resData.pendingApproval) {
        return { savedQuestions: qs.length, pendingApproval: true };
      }
      totalSavedSubjects += resData.savedSubjects || 0;
      totalSavedChapters += resData.savedChapters || 0;
      totalSavedTopics += resData.savedTopics || 0;
      totalSavedQuestions += resData.savedQuestions || 0;
    }

    await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/mark-saved`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        subjects: totalSavedSubjects,
        chapters: totalSavedChapters,
        topics: totalSavedTopics,
        questions: totalSavedQuestions,
      }),
    }).catch(() => { });

    return { savedQuestions: totalSavedQuestions };
  };

  const handleSaveSingleJobFromList = async (jobId: string) => {
    setSavingJobId(jobId);
    try {
      const result = await saveServerJobPayloadToDb(jobId);
      await fetchServerJobsList();
      void refreshHierarchy();
      void refetchSubjects();
      toast({
        title: result.pendingApproval ? 'Submitted for Approval!' : 'Job Saved to Question Bank!',
        description: `Saved ${result.savedQuestions} question(s) from this PDF job.`,
      });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Save Failed', description: err.message || 'Could not save job.' });
    } finally {
      setSavingJobId(null);
    }
  };

  const handleSaveAllCompletedJobs = async () => {
    const unsavedJobs = serverJobsList.filter(
      (j) =>
        !j.savedToDbAt &&
        (j.questionsCount || 0) > 0 &&
        ['completed', 'cancelled', 'failed', 'ocr_ready'].includes(j.status)
    );
    if (unsavedJobs.length === 0) {
      toast({ title: 'Nothing to Save', description: 'All completed PDF jobs have already been saved.' });
      return;
    }

    setIsSavingAllJobs(true);
    let jobsSavedCount = 0;
    let totalQsSaved = 0;
    try {
      for (const j of unsavedJobs) {
        setSavingJobId(j.id);
        try {
          const r = await saveServerJobPayloadToDb(j.id);
          jobsSavedCount++;
          totalQsSaved += r.savedQuestions;
        } catch (err: any) {
          toast({
            variant: 'destructive',
            title: `Failed saving "${j.fileName}"`,
            description: err.message || 'Skipped this job.',
          });
        }
      }
      await fetchServerJobsList();
      void refreshHierarchy();
      void refetchSubjects();
      toast({
        title: 'Bulk Job Save Complete! 🎉',
        description: `Saved ${totalQsSaved} questions across ${jobsSavedCount}/${unsavedJobs.length} PDF job(s) into your database.`,
      });
    } finally {
      setSavingJobId(null);
      setIsSavingAllJobs(false);
    }
  };

  const [clearingAiJobId, setClearingAiJobId] = useState<string | null>(null);
  const handleDeleteJobFromList = async (jobId: string) => {
    if (!confirm('Delete this PDF extraction job and its stored outputs from the server?')) return;
    if (serverFileMeta?.jobId === jobId) {
      await handleClearServerJob();
    } else if (token) {
      await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => { });
    }
    await fetchServerJobsList();
  };

  const handleClearAiResponse = async (targetJobId?: string) => {
    const jobId = targetJobId || activeExtractionJobIdRef.current || serverFileMeta?.jobId;
    if (!jobId) {
      // No server job id yet — just clear local AI review output while keeping extractedText/images
      setChapters([]);
      setTopics([]);
      setQuestions([]);
      liveExtractedCountRef.current = 0;
      setSaveSuccess(null);
      setExtractionError(null);
      toast({
        title: 'AI Response Cleared',
        description: 'Cleared previous AI output — your extracted PDF text & diagrams are preserved.',
      });
      return;
    }
    if (!token) return;

    setClearingAiJobId(jobId);
    try {
      const res = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/clear-ai`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to clear AI response.');
      }

      const activeId = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
      if (activeId === jobId) {
        setChapters([]);
        setTopics([]);
        setQuestions([]);
        liveExtractedCountRef.current = 0;
        setSaveSuccess(null);
        setExtractionError(null);
        setAiProgressText('');
        if (data?.job) {
          setLiveAgentLogs(data.job.agentLogs || '');
          setServerFileMeta((prev) =>
            prev
              ? { ...prev, status: data.job.status }
              : {
                jobId,
                fileName: data.job.fileName || 'Uploaded PDF',
                fileSize: Number(data.job.fileSize) || 0,
                pageCount: Number(data.job.pageCount) || 0,
                status: data.job.status,
              }
          );
        }
      }

      if (jobDetailsModal?.job?.id === jobId) {
        setJobDetailsModal((prev) =>
          prev ? { ...prev, job: data?.job || prev.job, questions: [], loading: false } : null
        );
      }

      await fetchServerJobsList();
      toast({
        title: 'AI Response Cleared',
        description: 'Previous AI questions/topics cleared. OCR text & diagrams are still saved — ready to re-run AI!',
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Could Not Clear AI Response',
        description: err.message || 'Error clearing AI response.',
      });
    } finally {
      setClearingAiJobId(null);
    }
  };

  const handleStopJobFromList = async (jobId: string) => {
    if (serverFileMeta?.jobId === jobId) {
      await handleStopAiExtraction();
    } else if (token) {
      await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => { });
    }
    await fetchServerJobsList();
  };

  // Helper to reliably check if an option is the correct answer
  const isOptionCorrect = (correctAnswer?: string, opt?: { id: string; text: string }) => {
    if (!correctAnswer || !opt) return false;
    const ans = String(correctAnswer).trim().toLowerCase();
    const optId = String(opt.id || '').trim().toLowerCase();
    const optText = String(opt.text || '').trim().toLowerCase();
    if (ans === optId || (optText && ans === optText)) return true;
    if (
      ans.startsWith(optId + '.') ||
      ans.startsWith(optId + ')') ||
      ans.startsWith(optId + ':') ||
      ans.startsWith(optId + ' ') ||
      ans.startsWith('option ' + optId)
    ) {
      return true;
    }
    if (optText.length > 0 && (ans === optText || ans.endsWith(optText) || ans.includes(optText))) {
      return true;
    }
    return false;
  };

  // State: Similar Question Generation
  const [generatingForId, setGeneratingForId] = useState<string | null>(null);
  const [isGeneratingBulkSimilar, setIsGeneratingBulkSimilar] = useState(false);

  // State: Step 4 Saving
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<{
    savedChapters: number;
    savedTopics: number;
    savedQuestions: number;
  } | null>(null);

  const toggleLanguageSelection = (code: string) => {
    setSelectedLanguages((prev) => {
      if (code === 'en') {
        if (prev.includes('en') && prev.length === 1) return prev;
        return prev.includes('en') ? prev.filter((c) => c !== 'en') : ['en', ...prev];
      }
      if (prev.includes(code)) {
        return prev.filter((c) => c !== code);
      } else {
        return [...prev, code];
      }
    });
  };

  const toggleQuestionType = (slug: string) => {
    setSelectedQuestionTypes((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleImportDirectJson = (rawInput: string) => {
    try {
      if (!rawInput.trim()) {
        toast({ variant: 'destructive', title: 'Empty JSON', description: 'Please paste valid JSON first.' });
        return;
      }
      let clean = rawInput.trim();
      clean = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();

      const data: any = parsePastedJson(clean);

      let rawChapters: any[] = [];
      let rawTopics: any[] = [];
      let rawQuestions: any[] = [];

      if (Array.isArray(data)) {
        if (data.length > 0 && (data[0].question || data[0].questionText || data[0].options)) {
          rawQuestions = data;
        } else {
          rawChapters = data;
        }
      } else if (typeof data === 'object' && data !== null) {
        rawChapters = data.chapters || data.Chapters || [];
        rawTopics = data.topics || data.Topics || [];
        rawQuestions = data.questions || data.Questions || [];
      }

      const chaps = rawChapters.map((c: any, i: number) => ({
        name: typeof c === 'string' ? c.trim() : String(c.name || `Chapter ${i + 1}`).trim(),
        description: typeof c === 'string' ? '' : String(c.description || '').trim(),
        orderIndex: typeof c.orderIndex === 'number' ? c.orderIndex : i + 1,
        subjectName: typeof c === 'string' ? undefined : (c.subjectName ? String(c.subjectName).trim() : undefined),
        id: `c_${i}_${Date.now()}`,
        selected: true,
      }));

      const tops = rawTopics.map((t: any, i: number) => ({
        name: typeof t === 'string' ? t.trim() : String(t.name || `Topic ${i + 1}`).trim(),
        description: typeof t === 'string' ? '' : String(t.description || '').trim(),
        chapterName: String(t.chapterName || chaps[0]?.name || '').trim(),
        subjectName: t.subjectName ? String(t.subjectName).trim() : undefined,
        id: `t_${i}_${Date.now()}`,
        selected: true,
      }));

      const qs = rawQuestions.map((q: any, i: number) => {
        let options = q.options;
        const questionType = typeof q.questionType === 'string'
          ? q.questionType.replace(/\\_/g, '_')
          : q.questionType;
        if (Array.isArray(options)) {
          options = options.map((opt: any, idx: number) => {
            if (typeof opt === 'string') {
              return { id: String.fromCharCode(65 + idx), text: opt };
            }
            return {
              id: String(opt.id || String.fromCharCode(65 + idx)),
              text: String(opt.text || opt.value || ''),
            };
          });
        }
        const resolvedImage = resolveQuestionDiagramImage(q, extractedImages, doclingApiUrl);
        let subName = String(q.subjectName || '').trim();
        let chapName = String(q.chapterName || chaps[0]?.name || '').trim();
        let topName = String(q.topicName || tops[0]?.name || '').trim();
        if (subjectTopics.length > 0) {
          const matched = subjectTopics.find(
            (t) =>
              t.name.toLowerCase() === topName.toLowerCase() &&
              (!subName || t.subjectName.toLowerCase() === subName.toLowerCase())
          ) || subjectTopics.find((t) => t.name.toLowerCase() === topName.toLowerCase());
          if (matched) {
            subName = matched.subjectName;
            topName = matched.name;
            chapName = matched.chapterName;
          } else {
            topName = 'Mix';
            const matchedChap = hierarchyChapters.find(
              (c) =>
                c.name.toLowerCase() === chapName.toLowerCase() &&
                (!subName || c.subjectName.toLowerCase() === subName.toLowerCase())
            );
            if (matchedChap) {
              chapName = matchedChap.name;
              subName = matchedChap.subjectName;
            } else {
              chapName = 'Mix';
              const matchedSub = hierarchySubjects.find((s) => s.name.toLowerCase() === subName.toLowerCase());
              subName = matchedSub ? matchedSub.name : (selectedSubjectId ? (subjectsList.find((s: any) => s.id?.toString() === selectedSubjectId)?.name || 'Mix') : 'Mix');
            }
          }
        }
        return {
          question: String(q.question || q.questionText || '').trim(),
          questionType: questionType || (options && options.length > 0 ? 'single_choice' : 'subjective'),
          difficulty: q.difficulty || 'medium',
          correctAnswer: q.correctAnswer != null ? String(q.correctAnswer).trim() : undefined,
          options: options || null,
          explanation: q.explanation != null ? String(q.explanation).trim() : '',
          marks: typeof q.marks === 'number' ? q.marks : 4,
          subjectName: subName || undefined,
          chapterName: chapName,
          topicName: topName,
          imageUrl: resolvedImage || (typeof q.imageUrl === 'string' && q.imageUrl.trim() ? q.imageUrl.trim() : undefined),
          imageRef: q.imageRef || q.image_ref || undefined,
          id: `q_${i}_${Date.now()}`,
          selected: true,
        };
      });

      setChapters(chaps);
      setTopics(tops);
      setQuestions(qs);
      setSelectedSubjectFilter('all');
      setSelectedTopicFilter('all');
      setSaveSuccess(null);
      setExtractionError(null);
      setIsJsonDialogOpen(false);
      setRawJsonInput('');

      if (qs.length > 0 && chaps.length === 0) {
        setActiveReviewTab('questions');
      } else {
        setActiveReviewTab('chapters');
      }

      toast({
        title: 'JSON Loaded Successfully!',
        description: `Loaded ${chaps.length} Chapters, ${tops.length} Topics, and ${qs.length} Questions into Review.`,
      });
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: 'JSON Parse Error',
        description: e.message || 'Could not parse the pasted JSON.',
      });
    }
  };

  const boardsList: any[] = Array.isArray(boards) ? boards : (boards as any)?.data || [];
  const standardsList: any[] = Array.isArray(standards) ? standards : (standards as any)?.data || [];
  const subjectsList: any[] = Array.isArray(subjects) ? subjects : (subjects as any)?.data || [];
  const providersList: any[] = Array.isArray(providers) ? providers : (providers as any)?.data || [];

  // Auto-select active provider
  useEffect(() => {
    if (providersList && providersList.length > 0 && !providerId) {
      const active = providersList.find((p: any) => p.isActive) || providersList[0];
      if (active) {
        setProviderId(active.id.toString());
        setModel(active.defaultModel || active.availableModels?.[0] || '');
      }
    }
  }, [providersList, providerId]);

  const selectedProvider = providersList?.find((p: any) => p.id === Number(parseInt(providerId)));

  const handleClearServerJob = async () => {
    const jobId = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
    pdfAbortRef.current?.abort();
    aiAbortRef.current?.abort();
    pdfAbortRef.current = null;
    aiAbortRef.current = null;
    activeExtractionJobIdRef.current = null;
    drivingServerJobRef.current = null;
    try { localStorage.removeItem(ACTIVE_PDF_EXTRACTION_JOB_KEY); } catch { }
    setServerFileMeta(null);
    setPdfFile(null);
    setExtractedText('');
    setExtractedImages([]);
    setPageCount(0);
    setChapters([]);
    setTopics([]);
    setQuestions([]);
    setSaveSuccess(null);
    setExtractionError(null);
    setIsExtractingText(false);
    setIsAiProcessing(false);
    setProcessingStatusText('');
    setAiProgressText('');

    if (jobId && token) {
      await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => { });
    }
  };

  const handleStopPdfParsing = async () => {
    const jobId = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
    pdfAbortRef.current?.abort();
    pdfAbortRef.current = null;
    setIsExtractingText(false);
    setProcessingStatusText('');
    if (jobId && token) {
      await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => { });
    }
    toast({
      title: 'PDF Processing Stopped',
      description: 'Stopped server PDF OCR processing.',
    });
  };

  // Helper to safely read all bytes from a File into an independent Uint8Array (never detached by input reset)
  const readFileBytesSafely = async (file: File): Promise<Uint8Array> => {
    try {
      const buf = await file.arrayBuffer();
      if (buf && buf.byteLength > 0) {
        return new Uint8Array(buf);
      }
    } catch {
      // Fallback to FileReader below
    }
    if (file.size > 0) {
      const readerBuf = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as ArrayBuffer) || new ArrayBuffer(0));
        reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
        reader.readAsArrayBuffer(file);
      }).catch(() => new ArrayBuffer(0));
      if (readerBuf.byteLength > 0) {
        return new Uint8Array(readerBuf);
      }
    }
    return new Uint8Array(0);
  };

  // First uploads PDF to the web app server, then runs Pix2Text OCR on the server (survives page refresh!)
  const processUploadedPdfFile = async (file: File) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      toast({ variant: 'destructive', title: 'Invalid File', description: 'Please upload a valid PDF document.' });
      return;
    }
    if (file.size === 0) {
      const msg = `Selected PDF "${file.name}" is empty (0 bytes). Please select a valid PDF file from local disk.`;
      setExtractionError(msg);
      toast({ variant: 'destructive', title: 'Empty PDF', description: msg });
      return;
    }

    const LARGE_PDF_BYTES = 45 * 1024 * 1024;
    let sourceBytes = new Uint8Array(0);
    if (file.size <= LARGE_PDF_BYTES) {
      sourceBytes = await readFileBytesSafely(file);
      if (sourceBytes.byteLength === 0) {
        const msg = `Could not read bytes from "${file.name}" (reported size: ${file.size} bytes, read: 0 bytes). If this file is stored in OneDrive/Google Drive or you clicked Re-parse after clearing, please click the upload box and select the PDF file again from local disk.`;
        console.error('Empty PDF read error:', msg);
        setExtractionError(msg);
        toast({ variant: 'destructive', title: 'Empty or Unreadable PDF', description: msg });
        return;
      }
    }

    // Clone smaller PDFs into RAM so Re-parse PDF survives <input> reset; stream >45MB PDFs via ObjectURL to avoid OOM
    const stableFile =
      sourceBytes.byteLength > 0
        ? new File([sourceBytes], file.name, { type: 'application/pdf' })
        : file;
    const objectUrl = URL.createObjectURL(stableFile);

    pdfAbortRef.current?.abort();
    aiAbortRef.current?.abort();
    drivingServerJobRef.current = null;
    const controller = new AbortController();
    pdfAbortRef.current = controller;

    setPdfFile(stableFile);
    setIsExtractingText(true);
    setExtractionProgress(3);
    setExtractedText('');
    setExtractedImages([]);
    setChapters([]);
    setTopics([]);
    setQuestions([]);
    setSaveSuccess(null);
    setExtractionError(null);
    setProcessingStatusText('Inspecting PDF & creating server job...');

    try {
      const PAGES_PER_OCR_BATCH = ocrEngine === 'direct_pdf' ? 1 : 2;
      const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
      let totalPages = 0;
      let sourcePdf: any = null;
      let useRasterPdfFallback = false;

      if (sourceBytes.byteLength > 0) {
        try {
          const { PDFDocument } = await import('pdf-lib');
          sourcePdf = await PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
          totalPages = sourcePdf.getPageCount();
        } catch (pdfSplitErr) {
          console.warn('pdf-lib could not parse PDF directly, using PDF.js page stream:', pdfSplitErr);
          sourcePdf = null;
          useRasterPdfFallback = true;
        }
      } else {
        // Large PDF (>45MB): stream via PDF.js ObjectURL instead of loading 200+ MB into pdf-lib AST
        useRasterPdfFallback = true;
      }

      // Initialize PDF.js whenever we need page JPEGs (direct_pdf) OR when pdf-lib failed/skipped (large or non-standard PDF)
      let pdfJsDoc: any = null;
      if (ocrEngine === 'direct_pdf' || useRasterPdfFallback || totalPages === 0) {
        try {
          const pdfjsLib = await import('pdfjs-dist');
          if (!(globalThis as any).pdfjsWorker) {
            try {
              // @ts-ignore pdfjs-dist worker module has no separate .d.ts
              (globalThis as any).pdfjsWorker = await import('pdfjs-dist/build/pdf.worker.min.mjs');
            } catch {
              pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(
                new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
                { type: 'module' }
              );
            }
          }
          pdfJsDoc = await pdfjsLib.getDocument(
            sourceBytes.byteLength > 0 ? { data: sourceBytes.slice() } : { url: objectUrl }
          ).promise;
          if (!totalPages && pdfJsDoc?.numPages) {
            totalPages = pdfJsDoc.numPages;
          }
        } catch (pdfJsErr) {
          console.warn('Could not initialize pdfjs-dist page renderer:', pdfJsErr);
          if (useRasterPdfFallback && sourceBytes.byteLength === 0) {
            throw new Error(`Could not open large PDF "${file.name}" in browser PDF viewer. Please verify the file is a valid PDF.`);
          }
        }
      }

      const safePageCount = Math.max(1, totalPages || 1);
      const totalBatchCount = Math.max(1, Math.ceil(safePageCount / PAGES_PER_OCR_BATCH));

      const isLocalOcr = LOCAL_OCR_HOST_RE.test(doclingApiUrl || '');

      const effectiveOcrProviderId = providerId || (providersList.find((p: any) => p.isActive) || providersList[0])?.id?.toString();
      const activeOcrProv = providersList.find((p: any) => p.id?.toString() === effectiveOcrProviderId);
      const effectiveOcrModel = model || activeOcrProv?.defaultModel || activeOcrProv?.availableModels?.[0] || undefined;

      // 1. Create persistent server job immediately
      const createRes = await fetch('/api/ai/pdf-jobs', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          fileSize: file.size,
          pageCount: safePageCount,
          totalOcrBatches: totalBatchCount,
          doclingApiUrl,
          ocrEngine,
          ocrProviderId: effectiveOcrProviderId ? parseInt(effectiveOcrProviderId) : undefined,
          ocrModel: effectiveOcrModel,
        }),
      });
      if (!createRes.ok) {
        const err = await createRes.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to initialize server PDF upload.');
      }
      const created = await createRes.json();
      const jobId: string = created.jobId;
      activeExtractionJobIdRef.current = jobId;
      setServerFileMeta({
        jobId,
        fileName: file.name,
        fileSize: file.size,
        pageCount: safePageCount,
        status: 'uploading',
      });
      try { localStorage.setItem(ACTIVE_PDF_EXTRACTION_JOB_KEY, jobId); } catch { }

      if (isLocalOcr && ocrEngine !== 'ai_vision' && ocrEngine !== 'direct_pdf') {
        // Localhost Pix2Text cannot be reached from cloud server: run OCR in browser, then persist text to server job
        const doclingResult = await processPdfWithPix2Text(stableFile, doclingApiUrl, (status, _elapsedMs, progress) => {
          setProcessingStatusText(status);
          if (progress != null) setExtractionProgress(progress);
        }, controller.signal);

        const md = doclingResult.markdown || '';
        if (!md.trim()) throw new Error('Docling returned empty Markdown content from the PDF.');

        const estimatedPages = doclingResult.pageCount || safePageCount || Math.max(1, Math.ceil(md.split(/\s+/).length / 400));
        const targetImages = doclingResult.imageUrls.length > 0
          ? doclingResult.imageUrls
          : doclingResult.files.filter((f) => /\.(png|jpe?g|webp|gif|svg)/i.test(f));
        const doclingImages: ExtractedPdfImage[] = targetImages.map((fileUrl, idx) => {
          const imageUrl = fileUrl.startsWith('/api/files/')
            ? `${doclingApiUrl.replace(/\/+$/, '')}${fileUrl}`
            : fileUrl;
          const filename = imageUrl.split('/').pop() || `figure_${idx + 1}.png`;
          return {
            id: `docling_fig_${idx}_${Date.now()}`,
            pageNumber: 1,
            dataUrl: imageUrl,
            width: 800,
            height: 600,
            name: `Docling Diagram: ${filename}`,
          };
        });

        await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/save-ocr`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            extractedText: md,
            extractedImages: doclingImages,
            pageCount: estimatedPages,
          }),
        });

        setExtractedText(md);
        setLastExtractionSource('pix2text');
        setPageCount(estimatedPages);
        setExtractedImages(doclingImages);
        setServerFileMeta({
          jobId,
          fileName: file.name,
          fileSize: file.size,
          pageCount: estimatedPages,
          status: 'ocr_ready',
        });

        toast({
          title: '✨ PDF Stored on Server',
          description: `OCR text & ${doclingImages.length} diagram(s) saved to server. Page refreshes will not lose progress.`,
        });
        return;
      }

      const renderPageToJpegWithSize = async (pageNum: number): Promise<{ b64: string; w: number; h: number } | undefined> => {
        if (!pdfJsDoc) return undefined;
        try {
          const page = await pdfJsDoc.getPage(pageNum);
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(2.6, Math.max(1.5, 2100 / Math.max(1, baseViewport.width)));
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext('2d');
          if (!ctx) return undefined;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;
          // Keep base64 safely under Firestore's 1 MiB document limit while maximizing sharpness
          let b64: string | undefined;
          for (const q of [0.86, 0.74, 0.62, 0.5]) {
            const candidate = canvas.toDataURL('image/jpeg', q).split(',')[1];
            if (candidate) {
              b64 = candidate;
              if (candidate.length <= 850_000) break;
            }
          }
          canvas.width = 0;
          canvas.height = 0;
          if (!b64) return undefined;
          return { b64, w: baseViewport.width || 595, h: baseViewport.height || 842 };
        } catch {
          return undefined;
        }
      };

      const { PDFDocument } = sourcePdf ? await import('pdf-lib') : ({ PDFDocument: null } as any);
      const jsPdfMod = useRasterPdfFallback || !sourcePdf ? await import('jspdf') : null;

      // 2. Build & upload one batch at a time (avoids holding large multi-page arrays in browser RAM)
      const MAX_B64_PART = 400_000;
      for (let bIdx = 0; bIdx < totalBatchCount; bIdx++) {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const startPage = bIdx * PAGES_PER_OCR_BATCH;
        const endPage = Math.min(safePageCount, startPage + PAGES_PER_OCR_BATCH);
        const batchFileName = `${baseName}_pages_${startPage + 1}_${endPage}.pdf`;

        setProcessingStatusText(
          `Preparing & uploading Page ${startPage + 1}${endPage > startPage + 1 ? `–${endPage}` : ''} (${bIdx + 1}/${totalBatchCount})...`
        );

        let batchBytes: Uint8Array | null = null;
        let pageImageBase64: string | undefined;

        if (sourcePdf && PDFDocument && !useRasterPdfFallback) {
          try {
            const subDoc = await PDFDocument.create();
            const indices = Array.from({ length: endPage - startPage }, (_, k) => startPage + k);
            const copiedPages = await subDoc.copyPages(sourcePdf, indices);
            copiedPages.forEach((p: any) => subDoc.addPage(p));
            const subBytes = await subDoc.save();
            const u8 = new Uint8Array(subBytes);
            if (u8.byteLength > 0) batchBytes = u8;
          } catch {
            // Fall through to PDF.js + jsPDF below
          }
        }

        if (!batchBytes || batchBytes.byteLength === 0) {
          if (pdfJsDoc && jsPdfMod) {
            const jsPDF = jsPdfMod.default;
            const rendered: Array<{ b64: string; w: number; h: number }> = [];
            for (let pNum = startPage + 1; pNum <= endPage; pNum++) {
              const r = await renderPageToJpegWithSize(pNum);
              if (r) rendered.push(r);
            }
            if (rendered.length > 0) {
              if (ocrEngine === 'direct_pdf') {
                pageImageBase64 = rendered[0]!.b64;
              }
              const first = rendered[0]!;
              const doc = new jsPDF({
                orientation: first.w > first.h ? 'landscape' : 'portrait',
                unit: 'pt',
                format: [first.w, first.h],
              });
              rendered.forEach((pg, idx) => {
                if (idx > 0) doc.addPage([pg.w, pg.h], pg.w > pg.h ? 'landscape' : 'portrait');
                doc.addImage(`data:image/jpeg;base64,${pg.b64}`, 'JPEG', 0, 0, pg.w, pg.h, undefined, 'FAST');
              });
              batchBytes = new Uint8Array(doc.output('arraybuffer'));
            }
          } else if (sourceBytes.byteLength > 0) {
            batchBytes = sourceBytes.slice();
          }
        } else if (ocrEngine === 'direct_pdf') {
          const renderedFirst = await renderPageToJpegWithSize(startPage + 1);
          pageImageBase64 = renderedFirst?.b64;
        }

        const fullB64 = batchBytes && batchBytes.byteLength > 0 ? uint8ToBase64(batchBytes) : '';
        if (!fullB64) {
          throw new Error(`PDF batch ${bIdx + 1} (${batchFileName}) produced 0 bytes. Please re-select the PDF file and try again.`);
        }
        const totalParts = Math.max(1, Math.ceil(fullB64.length / MAX_B64_PART));

        for (let pIdx = 0; pIdx < totalParts; pIdx++) {
          const sliceB64 = fullB64.slice(pIdx * MAX_B64_PART, (pIdx + 1) * MAX_B64_PART);
          const isFinalPartOfUpload = bIdx === totalBatchCount - 1 && pIdx === totalParts - 1;
          setProcessingStatusText(
            `Uploading PDF to server: Batch ${bIdx + 1}/${totalBatchCount} (Pages ${startPage + 1}–${endPage})...`
          );
          setExtractionProgress(Math.max(4, Math.min(25, Math.round(((bIdx + (pIdx + 1) / totalParts) / totalBatchCount) * 25))));

          let upRes: Response | null = null;
          let lastUpErr: any = null;
          for (let upAttempt = 0; upAttempt < 3; upAttempt++) {
            try {
              upRes = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId)}/upload-batch`, {
                method: 'POST',
                signal: controller.signal,
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  batchIdx: bIdx,
                  partIdx: pIdx,
                  totalParts,
                  pageStart: startPage + 1,
                  pageEnd: endPage,
                  fileName: batchFileName,
                  base64Data: sliceB64,
                  ...(pIdx === 0 && pageImageBase64 ? { pageImageBase64 } : {}),
                  isFinalPartOfUpload,
                  startServerOcr: true,
                }),
              });
              break;
            } catch (err: any) {
              if (err?.name === 'AbortError' || controller.signal.aborted) throw err;
              lastUpErr = err;
              if (upAttempt < 2) {
                setProcessingStatusText(`Network hiccup uploading batch ${bIdx + 1}/${totalBatchCount} — retrying...`);
                await new Promise((r) => setTimeout(r, 1200 * (upAttempt + 1)));
              }
            }
          }
          if (!upRes) {
            throw lastUpErr || new Error(`Failed uploading PDF batch ${bIdx + 1}`);
          }
          if (!upRes.ok) {
            const err = await upRes.json().catch(() => ({}));
            throw new Error(err.error || `Failed uploading PDF batch ${bIdx + 1}`);
          }
        }
      }

      if (safePageCount) setPageCount(safePageCount);

      if (ocrEngine === 'direct_pdf') {
        setServerFileMeta({
          jobId,
          fileName: file.name,
          fileSize: file.size,
          pageCount: safePageCount,
          status: 'ocr_ready',
        });
        toast({
          title: '⚡ PDF Uploaded (Direct PDF → AI Ready)',
          description: `Uploaded ${totalBatchCount} PDF batch(es) to server without OCR. Select Board/Standard and click Start AI Extraction!`,
        });
        void fetchServerJobsList();
        return;
      }

      setProcessingStatusText('Uploaded to server! Starting Pix2Text OCR on server...');

      // 3. Drive OCR on the server (resumes seamlessly if page is refreshed!)
      void fetchServerJobsList();
      await driveServerPdfJob(jobId, controller.signal);
      void fetchServerJobsList();
    } catch (doclingErr: any) {
      if (doclingErr?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      console.error('Server PDF processing error:', doclingErr);
      setExtractionError(doclingErr.message || 'Server PDF upload / processing failed.');
      toast({
        variant: 'destructive',
        title: 'PDF Processing Failed',
        description: doclingErr.message || 'Could not process PDF on server.',
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
      if (pdfAbortRef.current === controller) {
        pdfAbortRef.current = null;
      }
      setIsExtractingText(false);
      setProcessingStatusText('');
    }
  };

  // Handle PDF File Upload via input element
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 0 && file.size <= 45 * 1024 * 1024) {
      const rawBytes = await readFileBytesSafely(file);
      const cloned = rawBytes.byteLength > 0 ? new File([rawBytes], file.name, { type: file.type || 'application/pdf' }) : file;
      if (e.target) e.target.value = '';
      await processUploadedPdfFile(cloned);
    } else {
      await processUploadedPdfFile(file);
      if (e.target) e.target.value = '';
    }
  };

  // Handle Drag and Drop for PDF Upload
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await processUploadedPdfFile(file);
    }
  };

  // Helper to translate an array of questions into a target language with client-side chunking
  const translateQuestionsList = async (
    qs: ExtractedQuestion[],
    targetLang: string,
    effProviderId: string,
    effModel: string,
    signal?: AbortSignal
  ): Promise<ExtractedQuestion[]> => {
    if (!qs || qs.length === 0) return qs;

    const CLIENT_CHUNK = 3;
    let accumulated: ExtractedQuestion[] = [...qs];
    const indicesToTranslate = accumulated
      .map((q, idx) => {
        if (q.translations?.[targetLang]?.question) return -1;
        if (q.detectedLanguage && q.detectedLanguage.toLowerCase() === targetLang.toLowerCase()) return -1;
        return idx;
      })
      .filter((idx) => idx >= 0);

    for (let i = 0; i < indicesToTranslate.length; i += CLIENT_CHUNK) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const batchIndices = indicesToTranslate.slice(i, i + CLIENT_CHUNK);
      const slice = batchIndices.map((idx) => accumulated[idx]!);
      try {
        const res = await fetch('/api/ai/batch-translate-questions', {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            questions: slice,
            targetLanguage: targetLang,
            providerId: effProviderId || undefined,
            model: effModel,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          if (data.questions && Array.isArray(data.questions)) {
            data.questions.forEach((updatedQ: ExtractedQuestion, offset: number) => {
              const origIdx = batchIndices[offset];
              if (origIdx !== undefined) {
                accumulated[origIdx] = updatedQ;
              }
            });
          }
        }
      } catch (chunkErr: any) {
        if (chunkErr?.name === 'AbortError' || signal?.aborted) throw chunkErr;
        console.warn(`Chunk [${i}..${i + CLIENT_CHUNK}] translation error for ${targetLang}:`, chunkErr);
      }
    }

    return accumulated;
  };

  // Manual on-demand translation of all review questions
  const handleTranslateAllQuestions = async (targetLang: string) => {
    if (questions.length === 0) {
      toast({ variant: 'destructive', title: 'No Questions Found', description: 'Extract or generate questions first.' });
      return;
    }
    const effectiveProviderId = providerId || (providersList.find((p: any) => p.isActive) || providersList[0])?.id?.toString();
    const activeProv = providersList.find((p: any) => p.id?.toString() === effectiveProviderId);
    const effectiveModel = model || activeProv?.defaultModel || activeProv?.availableModels?.[0] || 'gemini-3.5-flash-lite';

    if (!effectiveProviderId) {
      toast({ variant: 'destructive', title: 'Provider Required', description: 'Please configure at least one AI Provider.' });
      return;
    }

    const lObj = AVAILABLE_LANGUAGES.find((al) => al.code === targetLang);
    const lName = lObj ? `${lObj.label} (${lObj.native})` : targetLang;

    setIsTranslatingQuestions(true);
    try {
      const updated = await translateQuestionsList(questions, targetLang, effectiveProviderId, effectiveModel);
      setQuestions(updated);
      if (!selectedLanguages.includes(targetLang)) {
        setSelectedLanguages((prev) => [...prev, targetLang]);
      }
      setActiveViewLang(targetLang);
      toast({
        title: `✨ Translation Complete!`,
        description: `Successfully translated questions into ${lName}.`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Translation Failed',
        description: err.message || 'Could not complete translation.',
      });
    } finally {
      setIsTranslatingQuestions(false);
    }
  };

  // Dedicated function to auto-solve all or specific questions to compute answers & step-by-step solutions
  const handleSolveMissingAnswers = async (targetQuestions?: ExtractedQuestion[]) => {
    const qsToSolve = targetQuestions || questions;
    if (qsToSolve.length === 0) {
      toast({ variant: 'destructive', title: 'No Questions Found', description: 'Extract or load questions first.' });
      return;
    }
    const effectiveProviderId = providerId || (providersList.find((p: any) => p.isActive) || providersList[0])?.id?.toString();
    const activeProv = providersList.find((p: any) => p.id?.toString() === effectiveProviderId);
    const effectiveModel = model || activeProv?.defaultModel || activeProv?.availableModels?.[0] || 'gemini-3.5-flash-lite';

    if (!effectiveProviderId) {
      toast({ variant: 'destructive', title: 'Provider Required', description: 'Please configure at least one AI Provider.' });
      return;
    }

    setIsSolvingQuestions(true);
    try {
      const CLIENT_CHUNK = 4;
      let accumulated = [...qsToSolve];

      for (let i = 0; i < qsToSolve.length; i += CLIENT_CHUNK) {
        const slice = accumulated.slice(i, i + CLIENT_CHUNK);
        try {
          const res = await fetch('/api/ai/solve-missing-answers', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              questions: slice,
              providerId: effectiveProviderId || undefined,
              model: effectiveModel,
            }),
          });

          if (res.ok) {
            const data = await res.json();
            if (data.questions && Array.isArray(data.questions)) {
              data.questions.forEach((solvedQ: ExtractedQuestion, idx: number) => {
                const originalQ = accumulated[i + idx];
                const resolvedImg = resolveQuestionDiagramImage(solvedQ, extractedImages, doclingApiUrl) || solvedQ.imageUrl || originalQ?.imageUrl;
                accumulated[i + idx] = {
                  ...solvedQ,
                  imageUrl: resolvedImg,
                };
              });
            }
          }
        } catch (chunkErr) {
          console.warn(`Chunk solve error:`, chunkErr);
        }
      }

      if (targetQuestions && targetQuestions.length === 1) {
        const solvedQ = accumulated[0];
        setQuestions((prev) => prev.map((q) => (q.id === solvedQ.id ? { ...q, ...solvedQ } : q)));
      } else {
        setQuestions(accumulated);
      }

      toast({
        title: '✨ Questions Solved!',
        description: `Successfully computed answers and solutions for ${accumulated.length} questions.`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Solving Failed',
        description: err.message || 'Could not auto-solve questions.',
      });
    } finally {
      setIsSolvingQuestions(false);
    }
  };

  const handleStopAiExtraction = async () => {
    const activeJobId = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    drivingServerJobRef.current = null;
    setIsAiProcessing(false);
    setAiProgressText('');

    let recoveredQuestions = liveExtractedCountRef.current;
    if (activeJobId && token) {
      try {
        const cancelRes = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(activeJobId)}/cancel`, {
          method: 'POST',
          keepalive: true,
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelRes.ok) {
          const cancelData = await cancelRes.json().catch(() => null);
          const partialQs = cancelData?.questions;
          if (Array.isArray(partialQs) && partialQs.length > 0) {
            applyServerJobSnapshot(
              { job: cancelData.job, questions: partialQs },
              { switchTab: true }
            );
            recoveredQuestions = partialQs.length;
          }
        }
      } catch { }
    }

    toast({
      title: 'Extraction Stopped',
      description:
        recoveredQuestions > 0
          ? `Stopped extraction and kept ${recoveredQuestions} questions already extracted.`
          : 'Stopped server extraction.',
    });
  };

  // Run Server-Backed AI Extraction (survives page refresh + zero 1-hour timeout limit)
  const handleRunAiExtraction = async () => {
    const existingServerJobId = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
    if (!extractedText.trim() && !existingServerJobId) {
      toast({ variant: 'destructive', title: 'No Content Found', description: 'Please upload a PDF first.' });
      return;
    }
    if (!selectedBoardId || !selectedStandardId) {
      toast({
        variant: 'destructive',
        title: 'Curriculum Required',
        description: 'Please select Board and Standard / Grade before starting AI extraction.',
      });
      setExtractionError('Board and Standard are compulsory. Subject and Chapter are optional.');
      return;
    }

    // Auto-resolve provider and model if not explicitly selected
    const effectiveProviderId = providerId || (providersList.find((p: any) => p.isActive) || providersList[0])?.id?.toString();
    const activeProv = providersList.find((p: any) => p.id?.toString() === effectiveProviderId);
    const effectiveModel = model || activeProv?.defaultModel || activeProv?.availableModels?.[0] || 'gemini-3.5-flash-lite';

    if (!effectiveProviderId) {
      toast({ variant: 'destructive', title: 'Provider Required', description: 'Please configure at least one AI Provider in settings.' });
      setExtractionError('No AI Provider available. Please go to AI Providers settings and add an active API key.');
      return;
    }

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAiProcessing(true);
    setChapters([]);
    setTopics([]);
    setQuestions([]);
    liveExtractedCountRef.current = 0;
    setSaveSuccess(null);
    setExtractionError(null);
    setAiProgressText('Starting AI extraction on server...');

    try {
      let jobId = existingServerJobId;
      // If user pasted raw text without uploading a PDF first, persist text on server first
      if (!jobId) {
        const createRes = await fetch('/api/ai/pdf-jobs', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fileName: pdfFile?.name || 'Pasted Content',
            fileSize: pdfFile?.size || extractedText.length,
            pageCount: pageCount || 1,
            totalOcrBatches: 1,
            doclingApiUrl,
          }),
        });
        if (!createRes.ok) {
          const err = await createRes.json().catch(() => ({}));
          throw new Error(err.error || 'Failed to create server job.');
        }
        const created = await createRes.json();
        jobId = created.jobId;
        activeExtractionJobIdRef.current = jobId!;
        try { localStorage.setItem(ACTIVE_PDF_EXTRACTION_JOB_KEY, jobId!); } catch { }

        await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId!)}/save-ocr`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            extractedText,
            extractedImages,
            pageCount: pageCount || 1,
          }),
        });
      }

      const startRes = await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(jobId!)}/start-ai`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          boardId: parseInt(selectedBoardId),
          standardId: parseInt(selectedStandardId),
          subjectId: selectedSubjectId ? parseInt(selectedSubjectId) : undefined,
          chapterId: selectedChapterId ? parseInt(selectedChapterId) : undefined,
          subjectTopics: subjectTopics.map((t) => ({ name: t.name, chapterName: t.chapterName, subjectName: t.subjectName })),
          mode,
          providerId: parseInt(effectiveProviderId),
          model: effectiveModel,
          customPrompt: customPrompt.trim() || undefined,
          questionTypes: selectedQuestionTypes.length > 0 ? selectedQuestionTypes : undefined,
          languages: selectedLanguages.length > 0 ? selectedLanguages : ['en'],
        }),
      });

      if (!startRes.ok) {
        const err = await startRes.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to start AI extraction on server.');
      }

      const startData = await startRes.json();
      if (startData?.job?.statusText) {
        setAiProgressText(startData.job.statusText);
      }

      // If OCR driver isn't already running the loop, drive this server job cleanly step by step
      void fetchServerJobsList();
      if (drivingServerJobRef.current !== jobId) {
        await driveServerPdfJob(jobId!, controller.signal, startData?.job);
      }
      void fetchServerJobsList();
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setExtractionError(err.message || 'Could not complete server AI extraction.');
      toast({
        variant: 'destructive',
        title: 'Extraction Error',
        description: err.message || 'Could not complete server AI extraction.',
      });
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setIsAiProcessing(false);
      setAiProgressText('');
    }
  };

  // Generate Similar Questions (Few-Shot) with Multi-Language Support
  const handleGenerateSimilarQuestions = async (targetQuestions: ExtractedQuestion[], count = 3, specificId?: string) => {
    if (targetQuestions.length === 0) {
      toast({ variant: 'destructive', title: 'No Question Selected', description: 'Please select an example question first.' });
      return;
    }
    // Auto-resolve provider and model if not explicitly selected
    const effectiveProviderId = providerId || (providersList.find((p: any) => p.isActive) || providersList[0])?.id?.toString();
    const activeProv = providersList.find((p: any) => p.id?.toString() === effectiveProviderId);
    const effectiveModel = model || activeProv?.defaultModel || activeProv?.availableModels?.[0] || 'gemini-3.5-flash-lite';

    if (!effectiveProviderId) {
      toast({ variant: 'destructive', title: 'Provider Required', description: 'Please configure at least one AI Provider in settings.' });
      return;
    }

    if (specificId) {
      setGeneratingForId(specificId);
    } else {
      setIsGeneratingBulkSimilar(true);
    }

    try {
      const res = await fetch('/api/ai/generate-similar-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          exampleQuestions: targetQuestions,
          count,
          providerId: parseInt(effectiveProviderId),
          model: effectiveModel,
          boardId: selectedBoardId ? parseInt(selectedBoardId) : undefined,
          standardId: selectedStandardId ? parseInt(selectedStandardId) : undefined,
          subjectId: selectedSubjectId ? parseInt(selectedSubjectId) : undefined,
          customInstructions: customPrompt.trim() || undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Generation failed' }));
        throw new Error(err.error || 'Failed to generate similar questions');
      }

      const data = await res.json();
      let newQuestions: ExtractedQuestion[] = (data.questions || []).map((q: any, i: number) => {
        let options = q.options;
        if (Array.isArray(options)) {
          options = options.map((opt: any, idx: number) => {
            if (typeof opt === 'string') {
              return { id: String.fromCharCode(65 + idx), text: opt };
            }
            return {
              id: String(opt.id || String.fromCharCode(65 + idx)),
              text: String(opt.text || opt.value || ''),
            };
          });
        }
        const qText = String(q.question || q.questionText || q.statement || q.problem || q.text || q.title || q.name || '').trim();
        return {
          ...q,
          question: qText,
          questionType: q.questionType || (options && options.length > 0 ? 'single_choice' : 'subjective'),
          difficulty: q.difficulty || 'medium',
          correctAnswer: q.correctAnswer != null ? String(q.correctAnswer).trim() : undefined,
          options: options || null,
          explanation: String(q.explanation || q.solution || q.answer || '').trim(),
          marks: typeof q.marks === 'number' ? q.marks : 4,
          id: `gen_q_${i}_${Date.now()}`,
          selected: true,
          isAiGeneratedVariant: true,
          translations: {},
        };
      });

      if (newQuestions.length === 0) {
        toast({ variant: 'destructive', title: 'No Questions Returned', description: 'AI did not produce new questions. Please try again.' });
        return;
      }

      // If multiple languages are active, translate newly generated questions as well
      const nonEngLangs = selectedLanguages.filter((l) => l !== 'en');
      if (nonEngLangs.length > 0) {
        for (const lCode of nonEngLangs) {
          newQuestions = await translateQuestionsList(newQuestions, lCode, effectiveProviderId, effectiveModel);
        }
      }

      // Prepend new questions
      setQuestions((prev) => [...newQuestions, ...prev]);
      setActiveReviewTab('questions');

      toast({
        title: `✨ Generated ${newQuestions.length} Similar Questions!`,
        description: `Added to the top of your Questions review list in ${selectedLanguages.length} language(s).`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Generation Failed',
        description: err.message || 'Could not generate similar questions.',
      });
    } finally {
      setGeneratingForId(null);
      setIsGeneratingBulkSimilar(false);
    }
  };

  // Auto-map diagrams from extracted images to all loaded questions
  const handleAutoMapDiagrams = () => {
    if (extractedImages.length === 0) {
      toast({
        variant: 'destructive',
        title: 'No Images Available',
        description: 'No diagrams were extracted from the PDF or Docling yet. Please upload a PDF or extract figures first.',
      });
      return;
    }

    let mappedCount = 0;
    setQuestions((prev) =>
      prev.map((q) => {
        const resolved = resolveQuestionDiagramImage(q, extractedImages, doclingApiUrl);
        if (resolved && resolved !== q.imageUrl) {
          mappedCount++;
          return { ...q, imageUrl: resolved };
        }
        return q;
      })
    );

    toast({
      title: '🖼️ Diagrams Mapped!',
      description: `Auto-linked diagrams to ${mappedCount} question(s) matching image references.`,
    });
  };

  // Bulk Save to Database
  const handleBulkSave = async (options?: { onlyChapters?: boolean; onlyQuestions?: boolean }) => {
    if (!selectedBoardId || !selectedStandardId) {
      toast({
        variant: 'destructive',
        title: 'Curriculum Required',
        description: 'Please select Board and Standard before saving to the database.',
      });
      return;
    }
    const selectedChapters = options?.onlyQuestions ? [] : chapters.filter((c) => c.selected);
    const selectedTopics = options?.onlyQuestions ? [] : topics.filter((t) => t.selected);
    const selectedQuestions = options?.onlyChapters ? [] : questions.filter((q) => q.selected);

    if (selectedChapters.length === 0 && selectedTopics.length === 0 && selectedQuestions.length === 0) {
      toast({ variant: 'destructive', title: 'Nothing Selected', description: 'Please select at least one item to save.' });
      return;
    }

    setIsSaving(true);

    try {
      const SAVE_BATCH_SIZE = 100;
      const questionBatches: ExtractedQuestion[][] = [];
      if (selectedQuestions.length === 0) {
        questionBatches.push([]);
      } else {
        for (let i = 0; i < selectedQuestions.length; i += SAVE_BATCH_SIZE) {
          questionBatches.push(selectedQuestions.slice(i, i + SAVE_BATCH_SIZE));
        }
      }

      let totalSavedSubjects = 0;
      let totalSavedChapters = 0;
      let totalSavedTopics = 0;
      let totalSavedQuestions = 0;
      let lastResponseData: any = null;

      for (let bIdx = 0; bIdx < questionBatches.length; bIdx++) {
        const qBatch = questionBatches[bIdx]!;
        const isFirst = bIdx === 0;
        const res = await fetch('/api/ai/import-extracted', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            boardId: selectedBoardId ? parseInt(selectedBoardId) : undefined,
            standardId: selectedStandardId ? parseInt(selectedStandardId) : undefined,
            subjectId: selectedSubjectId ? parseInt(selectedSubjectId) : undefined,
            chapters: isFirst ? selectedChapters : [],
            topics: isFirst ? selectedTopics : [],
            questions: qBatch,
            providerId: providerId ? parseInt(providerId) : undefined,
            modelUsed: model,
          }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `Import failed (HTTP ${res.status})` }));
          throw new Error(err.error || `Failed to save batch ${bIdx + 1}/${questionBatches.length} to database`);
        }

        const data = await res.json();
        lastResponseData = data;

        if (data.pendingApproval) {
          setSaveSuccess(data);
          toast({
            title: 'Submitted for Approval! ⏳',
            description: data.message || 'Your extracted questions have been submitted for Super Admin review and will go live once approved.',
          });
          return;
        }

        totalSavedSubjects += data.savedSubjects || 0;
        totalSavedChapters += data.savedChapters || 0;
        totalSavedTopics += data.savedTopics || 0;
        totalSavedQuestions += data.savedQuestions || 0;
      }

      setSaveSuccess({
        ...lastResponseData,
        savedSubjects: totalSavedSubjects,
        savedChapters: totalSavedChapters,
        savedTopics: totalSavedTopics,
        savedQuestions: totalSavedQuestions,
      });
      const activeJobIdToMark = activeExtractionJobIdRef.current || serverFileMeta?.jobId;
      if (activeJobIdToMark && token) {
        await fetch(`/api/ai/pdf-jobs/${encodeURIComponent(activeJobIdToMark)}/mark-saved`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            subjects: totalSavedSubjects,
            chapters: totalSavedChapters,
            topics: totalSavedTopics,
            questions: totalSavedQuestions,
          }),
        }).catch(() => { });
      }
      void fetchServerJobsList();
      void refreshHierarchy();
      void refetchSubjects();
      toast({
        title: 'Import Successful! 🎉',
        description: `Saved ${totalSavedSubjects ? `${totalSavedSubjects} Subjects, ` : ''}${totalSavedChapters} Chapters, ${totalSavedTopics} Topics, and ${totalSavedQuestions} Questions directly to the live database.`,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Save Failed',
        description: err.message || 'Could not import items to database.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Toggle selection helpers
  const toggleAllChapters = (val: boolean) => {
    setChapters((prev) => prev.map((c) => ({ ...c, selected: val })));
    setTopics((prev) => prev.map((t) => ({ ...t, selected: val })));
  };

  const toggleChapter = (chapName: string, val: boolean) => {
    setChapters((prev) => prev.map((c) => (c.name === chapName ? { ...c, selected: val } : c)));
    setTopics((prev) => prev.map((t) => (t.chapterName === chapName ? { ...t, selected: val } : t)));
  };

  const toggleTopic = (id: string) => {
    setTopics((prev) => prev.map((t) => (t.id === id ? { ...t, selected: !t.selected } : t)));
  };

  const toggleAllQuestions = (val: boolean) => {
    setQuestions((prev) => prev.map((q) => ({ ...q, selected: val })));
  };

  const toggleQuestion = (id: string) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, selected: !q.selected } : q)));
  };

  const deleteQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const wordCount = extractedText.split(/\s+/).filter(Boolean).length;
  const hasExtractedData = chapters.length > 0 || topics.length > 0 || questions.length > 0;
  const selectedQuestionsCount = questions.filter((q) => q.selected).length;
  const selectedChaptersCount = chapters.filter((c) => c.selected).length;
  const selectedTopicsCount = topics.filter((t) => t.selected).length;

  return (
    <div className="container mx-auto p-4 sm:p-6 space-y-6 max-w-7xl pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
            <FileUp className="h-7 w-7 text-primary" />
            PDF AI Curriculum & Question Extractor
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Convert any textbook, syllabus document, or test paper into structured Chapters, Topics, and Questions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <Button
            type="button"
            variant={activeReviewTab === 'jobs' ? 'default' : 'outline'}
            size="default"
            onClick={() => {
              setActiveReviewTab('jobs');
              void fetchServerJobsList();
            }}
            className="gap-1.5"
          >
            <Clock className="h-4 w-4" />
            Tasks & Jobs ({serverJobsList.length})
          </Button>
          {hasExtractedData && (
            <Button
              size="lg"
              onClick={() => handleBulkSave()}
              disabled={isSaving}
              className="w-full sm:w-auto shadow-md font-semibold bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {isSaving ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Adding to Database...</>
              ) : (
                <><Database className="mr-2 h-4 w-4" /> Add All to Database ({selectedChaptersCount + selectedTopicsCount + selectedQuestionsCount})</>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Save Success Banner */}
      {saveSuccess && (
        <Card className="bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500/50 shadow-sm animate-in fade-in-50">
          <CardContent className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <h3 className="font-semibold text-base text-emerald-900 dark:text-emerald-200">
                  Data Successfully Added to Database!
                </h3>
                <p className="text-sm text-emerald-700 dark:text-emerald-400 mt-0.5">
                  Saved <strong>{saveSuccess.savedChapters}</strong> chapters,{' '}
                  <strong>{saveSuccess.savedTopics}</strong> topics, and{' '}
                  <strong>{saveSuccess.savedQuestions}</strong> questions into your active database.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <Button variant="outline" size="sm" onClick={() => window.location.href = '/hierarchy'}>
                View in Hierarchy <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
              <Button variant="default" size="sm" onClick={() => window.location.href = '/questions'}>
                View Questions Bank <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main Grid: Left Config, Right Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Upload & AI Configuration */}
        <div className="lg:col-span-4 space-y-6">
          {/* 1. Document Input Source Card */}
          {/* 1. Document Input Source Card */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <span className="flex h-6 w-6 rounded-full bg-primary/10 text-primary items-center justify-center text-xs font-bold">1</span>
                  Upload PDF Document
                </CardTitle>
                <Badge variant="outline" className="text-[10px] font-mono">
                  PDF Engine
                </Badge>
              </div>
              <CardDescription>
                Upload any PDF file. It will be parsed via Docling AI engine into Markdown, formulas, and diagrams.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-3">
                {/* OCR Engine Selector (Auto detects Gujarati/Hindi & falls back to Gemini Vision) */}
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium text-muted-foreground">OCR Engine</Label>
                  <Select value={ocrEngine} onValueChange={(v: any) => setOcrEngine(v)}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">✨ Auto (Pix2Text + Gemini Vision for Gujarati/Hindi)</SelectItem>
                      <SelectItem value="direct_pdf">⚡ Direct PDF / JPG → AI (Skip OCR — Gemini, Groq, OpenAI)</SelectItem>
                      <SelectItem value="ai_vision">👁️ Gemini AI Vision (Best for Gujarati / Hindi / Scanned)</SelectItem>
                      <SelectItem value="pix2text">⚡ Pix2Text Only (English / Math PDFs)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Docling AI Server Status Bar */}
                <div className="flex items-center justify-between p-2 rounded-md bg-muted/40 border text-xs">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2 w-2">
                      {doclingServerStatus === 'online' && (
                        <>
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                        </>
                      )}
                      {doclingServerStatus === 'checking' && (
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500 animate-pulse"></span>
                      )}
                      {doclingServerStatus === 'offline' && (
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                      )}
                      {doclingServerStatus === 'unknown' && (
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-muted-foreground"></span>
                      )}
                    </span>
                    <span className="font-medium text-foreground">
                      Pix2Text Engine:
                    </span>
                    <Badge
                      variant="secondary"
                      className={`text-[10px] font-mono ${doclingServerStatus === 'online'
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
                        : doclingServerStatus === 'offline'
                          ? 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30'
                          : 'text-muted-foreground'
                        }`}
                    >
                      {doclingServerStatus === 'online' ? 'Online' : doclingServerStatus === 'checking' ? 'Connecting...' : 'Offline'}
                    </Badge>
                  </div>

                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-foreground">
                        <Settings2 className="h-3.5 w-3.5" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-80 space-y-3 p-3 text-xs" align="end">
                      <div className="font-semibold flex items-center justify-between">
                        <span>Pix2Text Server Settings</span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-6 text-[10px] px-2"
                          onClick={() => checkDoclingHealth()}
                        >
                          <RefreshCw className="h-2.5 w-2.5 mr-1" /> Test Ping
                        </Button>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">API Base Endpoint</Label>
                        <Input
                          value={doclingApiUrl}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDoclingApiUrl(val);
                            localStorage.setItem('pix2text_api_url', val);
                          }}
                          placeholder="https://..."
                          className="h-7 text-xs font-mono"
                        />
                      </div>
                      {doclingHealthError && (
                        <p role="alert" className="text-[10px] text-rose-600">
                          {doclingHealthError}
                        </p>
                      )}
                      <div className="flex justify-between items-center text-[10px] text-muted-foreground pt-1 border-t">
                        <span>Status: {doclingServerStatus}</span>
                        <Button
                          variant="link"
                          className="h-auto p-0 text-[10px]"
                          onClick={() => {
                            setDoclingApiUrl(DEFAULT_PDF_ENGINE_API_BASE);
                            localStorage.setItem('pix2text_api_url', DEFAULT_PDF_ENGINE_API_BASE);
                            checkDoclingHealth(DEFAULT_PDF_ENGINE_API_BASE);
                          }}
                        >
                          Reset Default
                        </Button>
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>

                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-all bg-muted/20 ${isDraggingOver
                    ? 'border-primary bg-primary/10 scale-[1.01]'
                    : 'hover:border-primary/50'
                    }`}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept="application/pdf"
                    className="hidden"
                  />
                  <UploadCloud className={`h-10 w-10 mx-auto mb-2 transition-transform ${isDraggingOver ? 'text-primary scale-110' : 'text-muted-foreground'}`} />
                  <p className="font-medium text-sm">
                    {pdfFile ? pdfFile.name : serverFileMeta ? serverFileMeta.fileName : 'Click or drop PDF document here'}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {pdfFile
                      ? `${(pdfFile.size / 1024 / 1024).toFixed(2)} MB`
                      : serverFileMeta
                        ? `${serverFileMeta.fileSize ? `${(serverFileMeta.fileSize / 1024 / 1024).toFixed(2)} MB • ` : ''}Stored on Server (Safe to refresh page)`
                        : 'Uploads to server first — runs on server & survives page refresh'}
                  </p>
                </div>

                {isExtractingText && (
                  <div className="space-y-2 p-3 bg-muted/40 rounded-lg border border-primary/20 animate-in fade-in">
                    <div className="flex justify-between items-center gap-2 text-xs font-medium">
                      <span className="flex items-center gap-1.5 truncate">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                        <span className="truncate">{processingStatusText || 'Extracting PDF on server...'}</span>
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono">{extractionProgress}%</span>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={handleStopPdfParsing}
                          className="h-6 px-2 text-[11px] gap-1"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" /> Stop
                        </Button>
                      </div>
                    </div>
                    <Progress value={extractionProgress} className="h-2" />
                  </div>
                )}
              </div>

              {/* Document Overview stats when content or server upload is loaded */}
              {(extractedText || serverFileMeta) && (
                <div className="space-y-2 pt-1 border-t">
                  <div className="flex items-center justify-between flex-wrap gap-1.5 text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-md">
                    <span className="font-medium text-foreground">
                      {pageCount || serverFileMeta?.pageCount || 1} Page{(pageCount || serverFileMeta?.pageCount || 1) === 1 ? '' : 's'}
                    </span>
                    {extractedText && <span>{wordCount.toLocaleString()} words</span>}
                    {serverFileMeta && (
                      <Badge variant="outline" className="text-[10px] font-mono text-blue-600 border-blue-500/30">
                        ☁️ On Server
                      </Badge>
                    )}
                    {lastExtractionSource === 'pix2text' && (
                      <Badge variant="outline" className="text-[10px] font-mono text-emerald-600 border-emerald-500/30">
                        ⚡ Pix2Text Engine
                      </Badge>
                    )}
                    {extractedImages.length > 0 && (
                      <Badge variant="outline" className="text-[10px] font-mono text-primary border-primary/30">
                        📷 {extractedImages.length} diagram{extractedImages.length === 1 ? '' : 's'}
                      </Badge>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 text-xs h-8 gap-1.5 text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        if (pdfFile) processUploadedPdfFile(pdfFile);
                      }}
                      disabled={isExtractingText || !pdfFile}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-primary" />
                      Re-parse PDF
                    </Button>
                    {(questions.length > 0 ||
                      chapters.length > 0 ||
                      topics.length > 0 ||
                      ['completed', 'failed', 'cancelled'].includes(serverFileMeta?.status || '')) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="text-xs h-8 gap-1 text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
                          onClick={() => void handleClearAiResponse()}
                          disabled={isAiProcessing || isExtractingText || clearingAiJobId !== null}
                          title="Clear AI extracted questions/topics/chapters while keeping OCR text & diagrams"
                        >
                          {clearingAiJobId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          Clear AI
                        </Button>
                      )}
                    {serverFileMeta && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-xs h-8 text-muted-foreground hover:text-destructive"
                        onClick={handleClearServerJob}
                      >
                        Clear Job
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 2. Target Hierarchy & AI Settings Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <span className="flex h-6 w-6 rounded-full bg-primary/10 text-primary items-center justify-center text-xs font-bold">2</span>
                Extraction & AI Setup
              </CardTitle>
              <CardDescription>
                Assign target curriculum and select AI engine for extraction.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Hierarchy Selectors (Board & Standard compulsory; Subject & Chapter optional) */}
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">
                      Board <span className="text-destructive">*</span>
                    </Label>
                    <Select
                      value={selectedBoardId}
                      onValueChange={(v) => {
                        setSelectedBoardId(v);
                        setSelectedStandardId('');
                        setSelectedSubjectId('');
                        setSelectedChapterId('');
                      }}
                    >
                      <SelectTrigger className={`h-9 text-xs ${!selectedBoardId ? 'border-amber-500/60' : ''}`}>
                        <SelectValue placeholder="Board (required)" />
                      </SelectTrigger>
                      <SelectContent>
                        {boardsList.map((b: any) => (
                          <SelectItem key={b.id} value={b.id.toString()}>{b.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">
                      Standard / Grade <span className="text-destructive">*</span>
                    </Label>
                    <Select
                      value={selectedStandardId}
                      onValueChange={(v) => {
                        setSelectedStandardId(v);
                        setSelectedSubjectId('');
                        setSelectedChapterId('');
                      }}
                      disabled={!selectedBoardId}
                    >
                      <SelectTrigger className={`h-9 text-xs ${selectedBoardId && !selectedStandardId ? 'border-amber-500/60' : ''}`}>
                        <SelectValue placeholder="Grade (required)" />
                      </SelectTrigger>
                      <SelectContent>
                        {standardsList.map((s: any) => (
                          <SelectItem key={s.id} value={s.id.toString()}>{s.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Subject (Optional)</Label>
                    <Select
                      value={selectedSubjectId || '__all__'}
                      onValueChange={(v) => {
                        setSelectedSubjectId(v === '__all__' ? '' : v);
                        setSelectedChapterId('');
                      }}
                      disabled={!selectedStandardId}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="All Subjects (Multi-Subject)" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__all__">All Subjects (Multi-Subject PDF)</SelectItem>
                        {subjectsList.map((sub: any) => (
                          <SelectItem key={sub.id} value={sub.id.toString()}>{sub.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Chapter (Optional)</Label>
                    <Select
                      value={selectedChapterId || '__all__'}
                      onValueChange={(v) => setSelectedChapterId(v === '__all__' ? '' : v)}
                      disabled={!selectedSubjectId}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="All Chapters" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__all__">All Chapters</SelectItem>
                        {chaptersForSelectedSubject.map((chap) => (
                          <SelectItem key={chap.id} value={chap.id.toString()}>{chap.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {(!selectedBoardId || !selectedStandardId) ? (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                    Please select Board and Standard to load curriculum hierarchy and enable AI extraction. Subject & Chapter are optional.
                  </p>
                ) : isLoadingSubjectTopics ? (
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading subjects, chapters & topics...
                  </p>
                ) : (
                  <div className="text-[11px] rounded-md bg-muted/50 border px-2.5 py-1.5 text-muted-foreground">
                    {!selectedSubjectId ? (
                      <span>
                        📚 Multi-Subject Mode: <strong className="text-foreground">{hierarchySubjects.length}</strong> subject(s), <strong className="text-foreground">{hierarchyChapters.length}</strong> chapter(s), <strong className="text-foreground">{subjectTopics.length}</strong> topic(s) will be sent to AI — separates Subject → Chapter → Topic (unmatched → <strong className="text-amber-600 dark:text-amber-400">Mix</strong>).
                      </span>
                    ) : !selectedChapterId ? (
                      <span>
                        📚 <strong className="text-foreground">{chaptersForSelectedSubject.length}</strong> chapter(s) & <strong className="text-foreground">{subjectTopics.length}</strong> topic(s) in this subject will be sent to AI — separates Chapter → Topic (unmatched → <strong className="text-amber-600 dark:text-amber-400">Mix</strong>).
                      </span>
                    ) : (
                      <span>
                        📚 <strong className="text-foreground">{subjectTopics.length}</strong> topic(s) in this chapter will be sent to AI — spreads across topics (unmatched → <strong className="text-amber-600 dark:text-amber-400">Mix</strong>).
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Extraction Mode */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Extraction Mode</Label>
                <Select value={mode} onValueChange={(v: any) => setMode(v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full">🌟 Full (Chapters + Topics + Questions)</SelectItem>
                    <SelectItem value="curriculum">📚 Syllabus Hierarchy (Chapters & Topics)</SelectItem>
                    <SelectItem value="questions">❓ Questions Bank Only</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Target Question Types Multi-Select Dropdown */}
              {mode !== 'curriculum' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                      <span>🎯</span> Target Question Types
                    </Label>
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {selectedQuestionTypes.length === 0 ? 'All Types' : `${selectedQuestionTypes.length} selected`}
                    </span>
                  </div>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        role="combobox"
                        className="w-full justify-between h-auto min-h-9 px-3 py-1.5 text-xs font-normal bg-background hover:bg-muted/40 border-input"
                      >
                        <div className="flex flex-wrap gap-1 items-center max-w-[88%] text-left">
                          {selectedQuestionTypes.length === 0 ? (
                            <span className="text-muted-foreground flex items-center gap-1.5">
                              <span>🎯</span> All Question Types (No Filter)
                            </span>
                          ) : (
                            selectedQuestionTypes.map((slug) => {
                              const item = availableQuestionTypesList.find((t) => t.slug === slug);
                              return (
                                <span
                                  key={slug}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[11px] font-medium border border-blue-500/20"
                                >
                                  <span>{item?.icon || '📝'}</span>
                                  <span>{item?.name || slug}</span>
                                </span>
                              );
                            })
                          )}
                        </div>
                        <ChevronDown className="h-4 w-4 shrink-0 opacity-50 ml-2" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[330px] p-2 space-y-2" align="start">
                      <div className="flex items-center justify-between px-1 pb-1.5 border-b">
                        <span className="text-xs font-semibold text-foreground">Filter Question Types</span>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setSelectedQuestionTypes(availableQuestionTypesList.map((t) => t.slug))}
                            className="text-primary hover:underline font-medium cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-muted-foreground">|</span>
                          <button
                            type="button"
                            onClick={() => setSelectedQuestionTypes([])}
                            className="text-muted-foreground hover:underline cursor-pointer"
                          >
                            Reset (All Types)
                          </button>
                        </div>
                      </div>
                      <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                        {availableQuestionTypesList.map((qType) => {
                          const isSelected = selectedQuestionTypes.includes(qType.slug);
                          return (
                            <div
                              key={qType.slug}
                              onClick={() => toggleQuestionType(qType.slug)}
                              className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs cursor-pointer select-none transition-colors ${isSelected
                                ? 'bg-primary/10 text-primary font-medium'
                                : 'hover:bg-muted text-foreground'
                                }`}
                            >
                              <div className="flex items-center gap-2">
                                <Checkbox
                                  checked={isSelected}
                                  onCheckedChange={() => toggleQuestionType(qType.slug)}
                                  className="pointer-events-none"
                                />
                                <span className="flex items-center gap-1.5">
                                  <span>{qType.icon || '📝'}</span>
                                  <span>{qType.name}</span>
                                </span>
                              </div>
                              {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                            </div>
                          );
                        })}
                      </div>
                    </PopoverContent>
                  </Popover>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {selectedQuestionTypes.length === 0
                      ? 'Extracts all question types. Click dropdown to select specific types.'
                      : `Only questions matching the ${selectedQuestionTypes.length} selected type(s) will be fetched.`}
                  </p>
                </div>
              )}

              {/* Target Languages Multi-Select Dropdown */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                    <span>🌐</span> Target Languages
                  </Label>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {selectedLanguages.length} selected
                  </span>
                </div>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      className="w-full justify-between h-auto min-h-9 px-3 py-1.5 text-xs font-normal bg-background hover:bg-muted/40 border-input"
                    >
                      <div className="flex flex-wrap gap-1 items-center max-w-[88%] text-left">
                        {selectedLanguages.map((code) => {
                          const lang = AVAILABLE_LANGUAGES.find((l) => l.code === code);
                          return (
                            <span
                              key={code}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[11px] font-medium border border-primary/20"
                            >
                              <span>{lang?.flag || '🌐'}</span>
                              <span>{lang?.label || code}</span>
                            </span>
                          );
                        })}
                      </div>
                      <ChevronDown className="h-4 w-4 shrink-0 opacity-50 ml-2" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[330px] p-2 space-y-2" align="start">
                    <div className="flex items-center justify-between px-1 pb-1.5 border-b">
                      <span className="text-xs font-semibold text-foreground">Select Languages</span>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setSelectedLanguages(AVAILABLE_LANGUAGES.map((l) => l.code))}
                          className="text-primary hover:underline font-medium cursor-pointer"
                        >
                          Select All
                        </button>
                        <span className="text-muted-foreground">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedLanguages(['en'])}
                          className="text-muted-foreground hover:underline cursor-pointer"
                        >
                          Reset (EN)
                        </button>
                      </div>
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                      {AVAILABLE_LANGUAGES.map((lang) => {
                        const isSelected = selectedLanguages.includes(lang.code);
                        return (
                          <div
                            key={lang.code}
                            onClick={() => toggleLanguageSelection(lang.code)}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs cursor-pointer select-none transition-colors ${isSelected
                              ? 'bg-primary/10 text-primary font-medium'
                              : 'hover:bg-muted text-foreground'
                              }`}
                          >
                            <div className="flex items-center gap-2">
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleLanguageSelection(lang.code)}
                                className="pointer-events-none"
                              />
                              <span className="flex items-center gap-1.5">
                                <span>{lang.flag}</span>
                                <span>{lang.label}</span>
                                <span className="text-muted-foreground text-[10px]">({lang.native})</span>
                              </span>
                            </div>
                            {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                          </div>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
                <p className="text-[11px] text-muted-foreground leading-snug">
                  AI will extract base questions, then translate and generate full questions into all selected languages.
                </p>
              </div>

              {/* AI Provider & Model */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">AI Provider</Label>
                  <Select
                    value={providerId}
                    onValueChange={(v) => {
                      setProviderId(v);
                      const p = providersList?.find((item: any) => item.id === Number(parseInt(v)));
                      setModel(p?.defaultModel || p?.availableModels?.[0] || '');
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Provider" />
                    </SelectTrigger>
                    <SelectContent>
                      {providersList.map((p: any) => (
                        <SelectItem key={p.id} value={p.id.toString()}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Model</Label>
                  <Select value={model} onValueChange={setModel} disabled={!providerId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Model" />
                    </SelectTrigger>
                    <SelectContent>
                      {selectedProvider?.availableModels?.map((m) => (
                        <SelectItem key={m} value={m}>{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Custom Instructions (Optional) */}
              <div className="space-y-1.5">
                <Label className="text-xs">Custom Instructions (Optional)</Label>
                <Textarea
                  placeholder="e.g. Focus on Chapter 3 only, or convert all multiple choice questions to standard format"
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  className="text-xs resize-none h-16"
                />
              </div>

              {extractionError && (
                <Alert variant="destructive" className="py-2.5">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle className="text-xs font-semibold">Extraction Failed</AlertTitle>
                  <AlertDescription className="text-xs mt-1">
                    {extractionError}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-col gap-2">
                <Button
                  onClick={handleRunAiExtraction}
                  disabled={(!extractedText && !serverFileMeta?.jobId) || !selectedBoardId || !selectedStandardId || isAiProcessing}
                  className="w-full"
                  size="lg"
                >
                  {isAiProcessing ? (
                    <div className="flex items-center gap-2 text-xs truncate max-w-full">
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span className="truncate">{aiProgressText || 'Extracting & Translating...'}</span>
                    </div>
                  ) : (
                    <><Sparkles className="mr-2 h-4 w-4" /> Start AI Extraction ({selectedLanguages.length} Lang{selectedLanguages.length > 1 ? 's' : ''})</>
                  )}
                </Button>

                {!isAiProcessing &&
                  (questions.length > 0 ||
                    chapters.length > 0 ||
                    topics.length > 0 ||
                    ['completed', 'failed', 'cancelled'].includes(serverFileMeta?.status || '')) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleClearAiResponse()}
                      disabled={clearingAiJobId !== null || isExtractingText}
                      className="w-full gap-1.5 text-xs text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
                    >
                      {clearingAiJobId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      Clear AI Response (Keep OCR Text)
                    </Button>
                  )}

                {isAiProcessing && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={handleStopAiExtraction}
                    className="w-full gap-1.5"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" /> Stop Sending / Cancel Extraction
                  </Button>
                )}

                <Dialog open={isJsonDialogOpen} onOpenChange={setIsJsonDialogOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" className="w-full text-xs text-muted-foreground hover:text-foreground">
                      <FileText className="mr-1.5 h-3.5 w-3.5" /> Paste / Import AI JSON Directly
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        <Sparkles className="h-5 w-5 text-primary" />
                        Import Raw AI JSON
                      </DialogTitle>
                      <DialogDescription>
                        Paste any JSON response from Gemini, ChatGPT, Claude, or your local AI model. All chapters, topics, and questions will be parsed and loaded into the Review tables.
                      </DialogDescription>
                    </DialogHeader>

                    <div className="py-2 flex-1 min-h-0">
                      <Textarea
                        placeholder={`Paste raw JSON here...\n{\n  "chapters": [...],\n  "topics": [...],\n  "questions": [...]\n}`}
                        value={rawJsonInput}
                        onChange={(e) => setRawJsonInput(e.target.value)}
                        className="font-mono text-xs h-72 resize-none"
                      />
                    </div>

                    <DialogFooter className="flex justify-between sm:justify-between items-center">
                      <Button variant="ghost" size="sm" onClick={() => setIsJsonDialogOpen(false)}>
                        Cancel
                      </Button>
                      <Button size="sm" onClick={() => handleImportDirectJson(rawJsonInput)} disabled={!rawJsonInput.trim()}>
                        <Check className="mr-1.5 h-4 w-4" /> Load into Review Table
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Review & Confirmation */}
        <div className="lg:col-span-8">
          <Card className="min-h-[600px] flex flex-col">
            <CardHeader className="pb-3 border-b">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <span className="flex h-6 w-6 rounded-full bg-primary/10 text-primary items-center justify-center text-xs font-bold">3</span>
                    Review Extracted Curriculum & Questions
                  </CardTitle>
                  <CardDescription>
                    Verify detected chapters, topics, and questions before committing to the database.
                  </CardDescription>
                </div>

                {hasExtractedData && (
                  <div className="flex gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {selectedChaptersCount} / {chapters.length} Chapters
                    </Badge>
                    <Badge variant="secondary" className="text-xs">
                      {selectedTopicsCount} / {topics.length} Topics
                    </Badge>
                    <Badge variant="secondary" className="text-xs">
                      {selectedQuestionsCount} / {questions.length} Questions
                    </Badge>
                  </div>
                )}
              </div>
            </CardHeader>

            <CardContent className="flex-1 p-4 sm:p-6 space-y-4">
              {isAiProcessing && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 overflow-hidden">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <Loader2 className="h-5 w-5 text-primary animate-spin shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground truncate">
                          {aiProgressText || 'Server extraction running...'}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Running on server — safe to refresh page or monitor AI responses live.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowInlineLogs((v) => !v)}
                        className="gap-1.5 h-8 text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {showInlineLogs ? 'Hide AI Logs' : 'Live AI Logs'}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={handleStopAiExtraction}
                        className="gap-1.5 h-8 text-xs"
                      >
                        <Square className="h-3 w-3 fill-current" /> Stop Extraction
                      </Button>
                    </div>
                  </div>
                  {showInlineLogs && (
                    <pre
                      ref={inlineLogRef}
                      className="bg-zinc-950 text-zinc-300 p-3.5 text-[11px] font-mono whitespace-pre-wrap leading-relaxed overflow-y-auto border-t border-zinc-800"
                      style={{ maxHeight: '240px' }}
                    >
                      {liveAgentLogs || 'Waiting for AI response logs...'}
                    </pre>
                  )}
                </div>
              )}

              <Tabs value={activeReviewTab} onValueChange={(v: any) => setActiveReviewTab(v)} className="w-full space-y-4">
                {/* Tabs Bar Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b">
                  <TabsList className="h-9 flex-wrap">
                    <TabsTrigger value="chapters" className="text-xs gap-1.5 px-3">
                      <Layers className="h-3.5 w-3.5" />
                      Chapters & Topics ({chapters.length})
                    </TabsTrigger>
                    <TabsTrigger value="questions" className="text-xs gap-1.5 px-3">
                      <LibraryBig className="h-3.5 w-3.5" />
                      Questions ({questions.length})
                    </TabsTrigger>
                    <TabsTrigger value="images" className="text-xs gap-1.5 px-3">
                      <ImageIcon className="h-3.5 w-3.5" />
                      Diagrams & Images ({extractedImages.length})
                    </TabsTrigger>
                    <TabsTrigger value="rawText" className="text-xs gap-1.5 px-3">
                      <FileText className="h-3.5 w-3.5" />
                      Extracted Markdown
                    </TabsTrigger>
                    <TabsTrigger value="jobs" className="text-xs gap-1.5 px-3">
                      <Clock className="h-3.5 w-3.5" />
                      Tasks & Jobs ({serverJobsList.length})
                    </TabsTrigger>
                  </TabsList>

                  {hasExtractedData && (
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>Selected:</span>
                      <Badge variant="secondary" className="font-mono text-xs">
                        {selectedChaptersCount} Ch • {selectedTopicsCount} Top • {selectedQuestionsCount} Qs
                      </Badge>
                    </div>
                  )}
                </div>

                {/* Tab 1: Chapters & Topics Tree */}
                <TabsContent value="chapters" className="space-y-4 focus-visible:outline-none">
                  {chapters.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">
                      No chapters detected. Try running extraction or switch to Questions tab.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Chapters Action Toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs py-1">
                        <div className="flex items-center gap-2">
                          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleAllChapters(true)}>Select All</Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleAllChapters(false)}>Deselect All</Button>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleBulkSave({ onlyChapters: true })}
                          disabled={isSaving || (selectedChaptersCount === 0 && selectedTopicsCount === 0)}
                          className="font-medium gap-1.5 text-xs h-8"
                        >
                          <Database className="h-3.5 w-3.5 text-primary" />
                          Add Chapters to DB ({selectedChaptersCount})
                        </Button>
                      </div>

                      <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1 sm:pr-2">
                        {chapters.map((chap, idx) => {
                          const chapTopics = topics.filter((t) => t.chapterName === chap.name);
                          return (
                            <Card key={chap.id || idx} className={`border transition-all ${chap.selected ? 'border-primary/40 bg-card shadow-xs' : 'opacity-60 bg-muted/30'}`}>
                              <CardHeader className="py-3 px-4 flex flex-row items-start justify-between space-y-0 gap-3">
                                <div className="flex items-start gap-3 flex-1 min-w-0">
                                  <Checkbox
                                    checked={chap.selected}
                                    onCheckedChange={(v) => toggleChapter(chap.name, !!v)}
                                    className="mt-1 shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="font-semibold text-sm flex items-center gap-2 flex-wrap">
                                      {chap.subjectName && (
                                        <Badge variant="secondary" className="text-[10px] font-medium">
                                          📘 {chap.subjectName}
                                        </Badge>
                                      )}
                                      <span className="text-xs text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">Ch.{chap.orderIndex || idx + 1}</span>
                                      <span className="break-words">{chap.name}</span>
                                    </div>
                                    {chap.description && (
                                      <p className="text-xs text-muted-foreground mt-0.5 break-words">{chap.description}</p>
                                    )}
                                  </div>
                                </div>
                                <Badge variant="outline" className="text-xs shrink-0">
                                  {chapTopics.length} Topics
                                </Badge>
                              </CardHeader>

                              {chapTopics.length > 0 && (
                                <CardContent className="py-2.5 px-4 border-t bg-muted/20">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                                    {chapTopics.map((top) => (
                                      <div
                                        key={top.id}
                                        onClick={() => toggleTopic(top.id!)}
                                        className={`flex items-center gap-2 p-2 rounded-md border text-xs cursor-pointer transition-colors ${top.selected ? 'bg-background border-primary/30 text-foreground shadow-xs' : 'bg-muted/40 text-muted-foreground'
                                          }`}
                                      >
                                        <Checkbox checked={top.selected} className="pointer-events-none shrink-0" />
                                        <span className="truncate flex-1">{top.name}</span>
                                      </div>
                                    ))}
                                  </div>
                                </CardContent>
                              )}
                            </Card>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </TabsContent>

                {/* Tab 2: Questions Review */}
                <TabsContent value="questions" className="space-y-4 focus-visible:outline-none">
                  {questions.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">
                      No questions detected in this document.
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      {/* Language Switcher Bar */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 p-3 rounded-xl bg-muted/30 border border-border/80">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-muted-foreground mr-1 flex items-center gap-1">
                            <span>🌐</span> View Language:
                          </span>
                          {AVAILABLE_LANGUAGES.filter((l) => l.code === 'en' || selectedLanguages.includes(l.code) || questions.some((q) => !!q.translations?.[l.code])).map((lang) => {
                            const isActive = activeViewLang === lang.code;
                            const translatedCount = lang.code === 'en'
                              ? questions.length
                              : questions.filter((q) => !!q.translations?.[lang.code]).length;

                            return (
                              <Button
                                key={lang.code}
                                type="button"
                                variant={isActive ? 'default' : 'outline'}
                                size="sm"
                                onClick={() => setActiveViewLang(lang.code)}
                                className={`h-7 px-2.5 text-xs gap-1.5 cursor-pointer ${isActive ? 'shadow-xs font-semibold' : 'text-muted-foreground hover:text-foreground bg-background'
                                  }`}
                              >
                                <span>{lang.flag}</span>
                                <span>{lang.label}</span>
                                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${isActive ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                                  {translatedCount}
                                </span>
                              </Button>
                            );
                          })}

                          {/* Dual View Toggle */}
                          <Button
                            type="button"
                            variant={isDualView ? 'secondary' : 'outline'}
                            size="sm"
                            onClick={() => setIsDualView(!isDualView)}
                            className={`h-7 px-2.5 text-xs gap-1.5 cursor-pointer ${isDualView ? 'bg-primary/15 border-primary/60 text-primary font-semibold' : 'border-dashed text-muted-foreground hover:text-foreground bg-background'
                              }`}
                            title="Compare English source alongside translated regional questions"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Dual-View Mode</span>
                            {isDualView && <Check className="h-3 w-3 ml-0.5" />}
                          </Button>
                        </div>

                        {/* Quick Manual Translate Dropdown */}
                        <div className="flex items-center gap-2 shrink-0">
                          <Select
                            value={translateTargetLang}
                            onValueChange={(val) => {
                              setTranslateTargetLang(val);
                              handleTranslateAllQuestions(val);
                            }}
                            disabled={isTranslatingQuestions || isAiProcessing}
                          >
                            <SelectTrigger className="h-7 text-xs w-[160px] bg-background">
                              <SelectValue placeholder="+ Translate to..." />
                            </SelectTrigger>
                            <SelectContent>
                              {AVAILABLE_LANGUAGES.map((l) => (
                                <SelectItem key={l.code} value={l.code}>
                                  {l.flag} {l.label} ({l.native})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          {isTranslatingQuestions && (
                            <span className="flex items-center gap-1 text-xs text-primary font-medium animate-pulse">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Translating...
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Question Action Buttons Toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs py-1">
                        <div className="flex items-center gap-1.5">
                          <Button variant="ghost" size="sm" className="h-7 text-xs px-2" onClick={() => toggleAllQuestions(true)}>Select All</Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs px-2" onClick={() => toggleAllQuestions(false)}>Deselect All</Button>
                          <span className="text-muted-foreground text-xs ml-1">({selectedQuestionsCount} of {questions.length} selected)</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {/* Auto-Solve Answers Button */}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleSolveMissingAnswers()}
                            disabled={isSolvingQuestions || isSaving || questions.length === 0}
                            className="h-8 gap-1.5 border-amber-500/50 hover:bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium text-xs"
                            title="Solve all questions to determine correct answers and generate step-by-step solutions"
                          >
                            {isSolvingQuestions ? (
                              <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Solving Answers...</>
                            ) : (
                              <><Sparkles className="h-3.5 w-3.5 text-amber-600" /> AI Solve Answers & Solutions</>
                            )}
                          </Button>

                          {/* Auto-Map Diagrams Button */}
                          {extractedImages.length > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={handleAutoMapDiagrams}
                              disabled={isSaving || questions.length === 0}
                              className="h-8 gap-1.5 border-blue-500/40 hover:bg-blue-500/10 text-blue-700 dark:text-blue-300 font-medium text-xs"
                              title="Auto-match [IMAGE_N] or imageRef tags to extracted Docling/PDF diagrams"
                            >
                              <ImageIcon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                              <span>Auto-Map Diagrams ({extractedImages.length})</span>
                            </Button>
                          )}

                          {/* Generate Similar Questions Button */}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const selectedQs = questions.filter((q) => q.selected);
                              handleGenerateSimilarQuestions(selectedQs.length > 0 ? selectedQs : questions.slice(0, 3), 5);
                            }}
                            disabled={isGeneratingBulkSimilar || isSaving}
                            className="h-8 gap-1.5 border-primary/40 hover:bg-primary/5 text-primary font-medium text-xs"
                          >
                            {isGeneratingBulkSimilar ? (
                              <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating...</>
                            ) : (
                              <><Wand2 className="h-3.5 w-3.5 text-primary" /> Generate 5 More Like Selected</>
                            )}
                          </Button>

                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleBulkSave({ onlyQuestions: true })}
                            disabled={isSaving || selectedQuestionsCount === 0}
                            className="h-8 font-medium gap-1.5 text-xs"
                          >
                            <Database className="h-3.5 w-3.5 text-primary" />
                            Add to DB ({selectedQuestionsCount})
                          </Button>
                        </div>
                      </div>

                      {/* Subject & Topic Spread / Mix Filter Bar */}
                      {(() => {
                        const subAgg = new Map<string, { label: string; count: number }>();
                        for (const q of questions) {
                          if (q.subjectName) {
                            const rawLabel = q.subjectName.trim() || 'Mix';
                            const sLower = rawLabel.toLowerCase();
                            const prev = subAgg.get(sLower);
                            if (!prev) {
                              subAgg.set(sLower, { label: rawLabel, count: 1 });
                            } else {
                              // Prefer Title Case label over ALL-CAPS duplicate labels
                              const preferNew =
                                prev.label === prev.label.toUpperCase() && rawLabel !== rawLabel.toUpperCase();
                              subAgg.set(sLower, {
                                label: preferNew ? rawLabel : prev.label,
                                count: prev.count + 1,
                              });
                            }
                          }
                        }
                        const subEntries = Array.from(subAgg.values())
                          .map((v): [string, number] => [v.label, v.count])
                          .sort((a, b) => {
                            if (a[0].toLowerCase() === 'mix') return 1;
                            if (b[0].toLowerCase() === 'mix') return -1;
                            return b[1] - a[1] || a[0].localeCompare(b[0]);
                          });

                        const filteredBySub = selectedSubjectFilter === 'all'
                          ? questions
                          : questions.filter(
                            (q) => ((q.subjectName || 'Mix').trim() || 'Mix').toLowerCase() === selectedSubjectFilter.toLowerCase()
                          );

                        const topicAgg = new Map<string, { label: string; count: number }>();
                        for (const q of filteredBySub) {
                          const rawTop = (q.topicName || 'Mix').trim() || 'Mix';
                          const tLower = rawTop.toLowerCase();
                          const prev = topicAgg.get(tLower);
                          if (!prev) {
                            topicAgg.set(tLower, { label: rawTop, count: 1 });
                          } else {
                            topicAgg.set(tLower, { label: prev.label, count: prev.count + 1 });
                          }
                        }
                        const entries = Array.from(topicAgg.values())
                          .map((v): [string, number] => [v.label, v.count])
                          .sort((a, b) => {
                            if (a[0].toLowerCase() === 'mix') return 1;
                            if (b[0].toLowerCase() === 'mix') return -1;
                            return b[1] - a[1] || a[0].localeCompare(b[0]);
                          });
                        if (entries.length === 0 && subEntries.length === 0) return null;
                        return (
                          <div className="space-y-1.5 p-2.5 rounded-lg bg-muted/20 border text-xs">
                            {subEntries.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-semibold text-muted-foreground mr-1">Subjects:</span>
                                <button
                                  type="button"
                                  onClick={() => { setSelectedSubjectFilter('all'); setSelectedTopicFilter('all'); }}
                                  className={`px-2 py-0.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${selectedSubjectFilter === 'all'
                                    ? 'bg-primary text-primary-foreground border-primary'
                                    : 'bg-background text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                  All ({questions.length})
                                </button>
                                {subEntries.map(([sName, cnt]) => {
                                  const isMix = sName.toLowerCase() === 'mix';
                                  const active = selectedSubjectFilter === sName;
                                  return (
                                    <button
                                      key={sName}
                                      type="button"
                                      onClick={() => {
                                        setSelectedSubjectFilter(active ? 'all' : sName);
                                        setSelectedTopicFilter('all');
                                      }}
                                      className={`px-2 py-0.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${active
                                        ? isMix
                                          ? 'bg-amber-600 text-white border-amber-600'
                                          : 'bg-primary text-primary-foreground border-primary'
                                        : isMix
                                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/40 hover:bg-amber-500/20'
                                          : 'bg-background text-foreground hover:bg-muted'
                                        }`}
                                    >
                                      {isMix ? '🔀 Mix' : `📘 ${sName}`} ({cnt})
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            {entries.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-semibold text-muted-foreground mr-1">Topic Spread:</span>
                                <button
                                  type="button"
                                  onClick={() => setSelectedTopicFilter('all')}
                                  className={`px-2 py-0.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${selectedTopicFilter === 'all'
                                    ? 'bg-primary text-primary-foreground border-primary'
                                    : 'bg-background text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                  All ({filteredBySub.length})
                                </button>
                                {entries.map(([tName, cnt]) => {
                                  const isMix = tName.toLowerCase() === 'mix';
                                  const active = selectedTopicFilter === tName;
                                  return (
                                    <button
                                      key={tName}
                                      type="button"
                                      onClick={() => setSelectedTopicFilter(active ? 'all' : tName)}
                                      className={`px-2 py-0.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${active
                                        ? isMix
                                          ? 'bg-amber-600 text-white border-amber-600'
                                          : 'bg-primary text-primary-foreground border-primary'
                                        : isMix
                                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/40 hover:bg-amber-500/20'
                                          : 'bg-background text-foreground hover:bg-muted'
                                        }`}
                                    >
                                      {isMix ? '🔀 Mix' : tName} ({cnt})
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Questions Cards List */}
                      <div className="space-y-3.5 max-h-[620px] overflow-y-auto pr-1 sm:pr-2">
                        {questions
                          .filter((q) => {
                            if (
                              selectedSubjectFilter !== 'all' &&
                              ((q.subjectName || 'Mix').trim() || 'Mix').toLowerCase() !== selectedSubjectFilter.toLowerCase()
                            ) {
                              return false;
                            }
                            if (
                              selectedTopicFilter !== 'all' &&
                              ((q.topicName || 'Mix').trim() || 'Mix').toLowerCase() !== selectedTopicFilter.toLowerCase()
                            ) {
                              return false;
                            }
                            return true;
                          })
                          .map((q, idx) => {
                            const qSourceLang = (q.detectedLanguage || 'en').toLowerCase();
                            const trans = activeViewLang !== qSourceLang ? q.translations?.[activeViewLang] : null;
                            const displayQText = trans?.question || q.question;
                            const displayOptions = trans?.options || q.options;
                            const displayExplanation = trans?.explanation || q.explanation;
                            const effectiveAnswer = trans?.correctAnswer || q.correctAnswer;
                            const translatedLangKeys = Object.keys(q.translations || {});

                            return (
                              <Card
                                key={q.id || idx}
                                className={`border transition-all ${q.selected ? 'border-primary/40 shadow-xs' : 'opacity-60 bg-muted/20'
                                  } ${q.isAiGeneratedVariant ? 'bg-primary/5 border-primary/50' : ''}`}
                              >
                                <CardHeader className="py-3 px-4">
                                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                      <Checkbox
                                        checked={q.selected}
                                        onCheckedChange={() => toggleQuestion(q.id!)}
                                        className="mt-1 shrink-0"
                                      />
                                      <div className="space-y-2 flex-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="text-xs font-mono font-bold text-muted-foreground bg-muted px-1.5 py-0.5 rounded">Q{idx + 1}</span>
                                          {q.isAiGeneratedVariant && (
                                            <Badge variant="default" className="text-[10px] bg-primary text-primary-foreground gap-1">
                                              <Sparkles className="h-2.5 w-2.5" /> AI Similar Variant
                                            </Badge>
                                          )}
                                          <Badge variant="outline" className="text-[10px] uppercase">
                                            {q.questionType?.replace('_', ' ')}
                                          </Badge>
                                          <Badge
                                            variant="secondary"
                                            className={`text-[10px] ${q.difficulty === 'easy'
                                              ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                                              : q.difficulty === 'hard'
                                                ? 'text-rose-600 bg-rose-50 dark:bg-rose-950/40'
                                                : 'text-amber-600 bg-amber-50 dark:bg-amber-950/40'
                                              }`}
                                          >
                                            {q.difficulty}
                                          </Badge>
                                          {q.marks && (
                                            <Badge variant="outline" className="text-[10px]">{q.marks} Marks</Badge>
                                          )}

                                          {/* Correct Answer / Solution status indicator */}
                                          {effectiveAnswer ? (
                                            <Badge variant="secondary" className="text-[10px] bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold gap-1">
                                              <Check className="h-2.5 w-2.5" /> Ans: {effectiveAnswer}
                                            </Badge>
                                          ) : (
                                            <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-300">
                                              No Ans Detected
                                            </Badge>
                                          )}

                                          {/* Available Translations Badges */}
                                          {translatedLangKeys.length > 0 && (
                                            <div className="flex items-center gap-1 flex-wrap">
                                              <Badge variant="outline" className="text-[10px] bg-primary/5 text-primary border-primary/20">
                                                🇬🇧 EN
                                              </Badge>
                                              {translatedLangKeys.map((k) => {
                                                const lObj = AVAILABLE_LANGUAGES.find((al) => al.code === k);
                                                return (
                                                  <Badge
                                                    key={k}
                                                    variant="secondary"
                                                    className="text-[10px] bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-normal"
                                                    title={lObj?.label || k}
                                                  >
                                                    {lObj?.flag || '🌐'} {lObj?.label || k}
                                                  </Badge>
                                                );
                                              })}
                                            </div>
                                          )}

                                          {(q.topicName?.toLowerCase() === 'mix' || q.chapterName?.toLowerCase() === 'mix' || q.subjectName?.toLowerCase() === 'mix') ? (
                                            <Badge
                                              variant="outline"
                                              className="text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 ml-auto"
                                              title="Question does not fit an existing subject/chapter/topic"
                                            >
                                              🔀 {[q.subjectName, q.chapterName, q.topicName].filter(Boolean).join(' › ') || 'Mix'}
                                            </Badge>
                                          ) : (q.subjectName || q.chapterName || q.topicName) ? (
                                            <Badge variant="outline" className="text-[10px] text-muted-foreground font-normal max-w-[300px] truncate ml-auto">
                                              {[
                                                q.subjectName ? `📘 ${q.subjectName}` : '',
                                                q.chapterName ? `📁 ${q.chapterName}` : '',
                                                q.topicName || '',
                                              ].filter(Boolean).join(' › ')}
                                            </Badge>
                                          ) : null}
                                        </div>

                                        {/* Question Text Rendering: Dual-View vs Single Language */}
                                        {isDualView && trans ? (
                                          <div className="space-y-2 pt-1">
                                            {/* English Source */}
                                            <div className="p-2.5 rounded-lg bg-muted/30 border text-xs space-y-1">
                                              <div className="font-semibold text-[11px] text-muted-foreground flex items-center gap-1">
                                                <span>{AVAILABLE_LANGUAGES.find((l) => l.code === qSourceLang)?.flag || '🌐'}</span>
                                                {AVAILABLE_LANGUAGES.find((l) => l.code === qSourceLang)?.label || qSourceLang.toUpperCase()} (Source)
                                              </div>
                                              <div className="text-sm font-medium text-foreground leading-relaxed break-words">
                                                <MathText text={q.question} />
                                              </div>
                                            </div>

                                            {/* Translated Language */}
                                            <div className="p-2.5 rounded-lg bg-primary/5 border border-primary/20 text-xs space-y-1">
                                              <div className="font-semibold text-[11px] text-primary flex items-center gap-1">
                                                <span>{AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.flag || '🌐'}</span>
                                                {AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.label || activeViewLang} (Translated)
                                              </div>
                                              <div className="text-sm font-medium text-foreground leading-relaxed break-words">
                                                <MathText text={trans.question} />
                                              </div>
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="text-sm font-medium pt-1 text-foreground leading-relaxed break-words">
                                            <MathText text={displayQText} />
                                            {activeViewLang !== qSourceLang && !trans && (
                                              <span className="text-[11px] text-amber-600 dark:text-amber-400 block mt-0.5 italic">
                                                (Translation into {AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.label || activeViewLang} not generated yet. Use the dropdown above to translate.)
                                              </span>
                                            )}
                                          </div>
                                        )}

                                        {/* Attached Diagram / Image if present */}
                                        {q.imageUrl && (
                                          <div className="mt-2.5 p-2 rounded-lg border bg-muted/20 flex flex-col sm:flex-row items-start sm:items-center gap-3">
                                            <img
                                              src={q.imageUrl}
                                              alt="Question Diagram"
                                              className="max-h-36 max-w-full sm:max-w-xs object-contain rounded border bg-background cursor-pointer hover:opacity-90 shadow-xs"
                                              onClick={() => setImagePreviewModal({ id: 'q_diag', pageNumber: 1, dataUrl: q.imageUrl!, width: 400, height: 300, name: `Diagram for Q${idx + 1}` })}
                                            />
                                            <div className="space-y-1.5 flex-1 min-w-0">
                                              <div className="text-xs font-semibold flex items-center gap-1.5 text-primary">
                                                <ImageIcon className="h-3.5 w-3.5" /> Attached Diagram / Figure
                                              </div>
                                              <p className="text-[11px] text-muted-foreground">
                                                This diagram will be saved and displayed alongside this question on the student app and exam papers.
                                              </p>
                                              <div className="flex items-center gap-2 pt-1">
                                                <Button
                                                  type="button"
                                                  variant="outline"
                                                  size="sm"
                                                  className="h-6 text-[11px] gap-1 px-2"
                                                  onClick={() => {
                                                    setTargetQuestionForImage(q.id!);
                                                    setIsAttachPickerOpen(true);
                                                  }}
                                                >
                                                  <RotateCcw className="h-3 w-3" /> Change Diagram
                                                </Button>
                                                <Button
                                                  type="button"
                                                  variant="ghost"
                                                  size="sm"
                                                  className="h-6 text-[11px] text-destructive hover:bg-destructive/10 gap-1 px-2"
                                                  onClick={() => {
                                                    setQuestions((prev) => prev.map((item) => item.id === q.id ? { ...item, imageUrl: undefined } : item));
                                                    toast({ title: 'Diagram Detached', description: 'Diagram removed from this question.' });
                                                  }}
                                                >
                                                  <Trash2 className="h-3 w-3" /> Detach
                                                </Button>
                                              </div>
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    {/* Action Buttons in Card Header */}
                                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
                                      {!q.imageUrl && (
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => {
                                            setTargetQuestionForImage(q.id!);
                                            setIsAttachPickerOpen(true);
                                          }}
                                          className="h-7 text-xs gap-1 border-primary/30 text-primary hover:bg-primary/5 px-2"
                                          title="Attach a diagram or figure from the PDF to this question"
                                        >
                                          <ImageIcon className="h-3 w-3 text-primary" />
                                          <span>+ Diagram</span>
                                        </Button>
                                      )}

                                      {!effectiveAnswer && (
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleSolveMissingAnswers([q])}
                                          disabled={isSolvingQuestions || isSaving}
                                          className="h-7 text-xs gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 px-2"
                                          title="Solve this question and compute the correct answer"
                                        >
                                          <Sparkles className="h-3 w-3 text-amber-600" />
                                          <span>Solve</span>
                                        </Button>
                                      )}

                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => handleGenerateSimilarQuestions([q], 3, q.id)}
                                        disabled={generatingForId === q.id || isSaving}
                                        className="h-7 text-xs gap-1 border-primary/30 hover:bg-primary/5 text-primary px-2"
                                        title="Generate 3 more questions similar to this example"
                                      >
                                        {generatingForId === q.id ? (
                                          <><Loader2 className="h-3 w-3 animate-spin" /> Generating...</>
                                        ) : (
                                          <><Wand2 className="h-3.5 w-3.5" /> +3 Similar</>
                                        )}
                                      </Button>

                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => deleteQuestion(q.id!)}
                                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </div>
                                </CardHeader>

                                {/* Options Rendering with robust isOptionCorrect matching */}
                                {displayOptions && displayOptions.length > 0 && (
                                  <CardContent className="py-2.5 px-4 border-t bg-muted/10 space-y-1.5">
                                    {isDualView && trans?.options ? (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                        {/* English Options */}
                                        <div className="space-y-1.5">
                                          <span className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                                            <span>🇬🇧</span> English Options:
                                          </span>
                                          <div className="space-y-1.5">
                                            {(q.options || []).map((opt) => {
                                              const isCorrect = isOptionCorrect(q.correctAnswer, opt);
                                              return (
                                                <div
                                                  key={opt.id}
                                                  className={`text-xs p-2 rounded-lg border flex items-start justify-between gap-2 transition-colors ${isCorrect
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500/60 text-emerald-950 dark:text-emerald-100 font-semibold shadow-xs ring-1 ring-emerald-500/20'
                                                    : 'bg-background border-border text-foreground'
                                                    }`}
                                                >
                                                  <div className="flex items-start gap-2 flex-1 min-w-0">
                                                    <span className={`font-mono font-bold shrink-0 ${isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                                                      {opt.id}.
                                                    </span>
                                                    <div className="flex-1 min-w-0 break-words">
                                                      <MathText text={opt.text} />
                                                    </div>
                                                  </div>
                                                  {isCorrect && (
                                                    <Badge variant="secondary" className="text-[9px] bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 shrink-0">
                                                      Correct
                                                    </Badge>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>

                                        {/* Translated Options */}
                                        <div className="space-y-1.5">
                                          <span className="text-[11px] font-semibold text-primary flex items-center gap-1">
                                            <span>{AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.flag}</span>
                                            {AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.label} Options:
                                          </span>
                                          <div className="space-y-1.5">
                                            {trans.options.map((opt) => {
                                              const isCorrect = isOptionCorrect(trans.correctAnswer || q.correctAnswer, opt);
                                              return (
                                                <div
                                                  key={opt.id}
                                                  className={`text-xs p-2 rounded-lg border flex items-start justify-between gap-2 transition-colors ${isCorrect
                                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500/60 text-emerald-950 dark:text-emerald-100 font-semibold shadow-xs ring-1 ring-emerald-500/20'
                                                    : 'bg-background border-border text-foreground'
                                                    }`}
                                                >
                                                  <div className="flex items-start gap-2 flex-1 min-w-0">
                                                    <span className={`font-mono font-bold shrink-0 ${isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                                                      {opt.id}.
                                                    </span>
                                                    <div className="flex-1 min-w-0 break-words">
                                                      <MathText text={opt.text} />
                                                    </div>
                                                  </div>
                                                  {isCorrect && (
                                                    <Badge variant="secondary" className="text-[9px] bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 shrink-0">
                                                      Correct
                                                    </Badge>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        {displayOptions.map((opt) => {
                                          const isCorrect = isOptionCorrect(effectiveAnswer, opt);
                                          return (
                                            <div
                                              key={opt.id}
                                              className={`text-xs p-2 rounded-lg border flex items-start justify-between gap-2 transition-colors ${isCorrect
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500/60 text-emerald-950 dark:text-emerald-100 font-semibold shadow-xs ring-1 ring-emerald-500/20'
                                                : 'bg-background border-border text-foreground'
                                                }`}
                                            >
                                              <div className="flex items-start gap-2 flex-1 min-w-0">
                                                <span className={`font-mono font-bold shrink-0 ${isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                                                  {opt.id}.
                                                </span>
                                                <div className="flex-1 min-w-0 break-words">
                                                  <MathText text={opt.text} />
                                                </div>
                                              </div>
                                              {isCorrect && (
                                                <Badge variant="secondary" className="text-[9px] bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 shrink-0">
                                                  ✓ Correct Answer
                                                </Badge>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </CardContent>
                                )}

                                {/* Explanation / Solution */}
                                {(displayExplanation || (isDualView && trans?.explanation)) && (
                                  <CardFooter className="py-2.5 px-4 border-t bg-muted/20 text-xs text-muted-foreground flex-col items-start gap-1">
                                    {isDualView && trans?.explanation ? (
                                      <div className="w-full space-y-1.5">
                                        <div className="break-words">
                                          <span className="font-semibold text-foreground mr-1">🇬🇧 Solution:</span>
                                          <MathText text={q.explanation || ''} />
                                        </div>
                                        <div className="pt-1.5 border-t border-border/50 break-words">
                                          <span className="font-semibold text-primary mr-1">
                                            {AVAILABLE_LANGUAGES.find((l) => l.code === activeViewLang)?.flag} Solution:
                                          </span>
                                          <MathText text={trans.explanation || ''} />
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="break-words">
                                        <span className="font-semibold text-foreground mr-1">💡 Solution & Step-by-Step Explanation:</span>
                                        <MathText text={displayExplanation || ''} />
                                      </div>
                                    )}
                                  </CardFooter>
                                )}
                              </Card>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </TabsContent>

                {/* Tab 3: Diagrams & Images Gallery */}
                <TabsContent value="images" className="space-y-4 focus-visible:outline-none">
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-muted/30 border border-border/80">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold flex items-center gap-2">
                        <ImageIcon className="h-4 w-4 text-primary" />
                        Docling AI Extracted Diagrams & Figures
                        <Badge variant="secondary" className="font-mono text-xs ml-1">
                          {extractedImages.length} items
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Diagrams and figures extracted directly from your PDF by the Docling AI server. Attach them to questions or download as PNG.
                      </p>
                    </div>
                  </div>

                  {extractedImages.length === 0 ? (
                    <div className="h-64 flex flex-col items-center justify-center text-center p-8 border border-dashed rounded-lg">
                      <ImageIcon className="h-10 w-10 text-muted-foreground/40 mb-3" />
                      <h4 className="font-semibold text-sm">No Diagrams Extracted</h4>
                      <p className="text-xs text-muted-foreground max-w-sm mt-1">
                        When you upload a PDF with embedded figures, Docling AI will automatically extract and display them here.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 max-h-[620px] overflow-y-auto pr-1">
                      {extractedImages.map((img, idx) => (
                        <Card key={img.id || idx} className="overflow-hidden border hover:border-primary/50 transition-all flex flex-col group bg-card shadow-xs">
                          <div
                            className="relative aspect-video bg-muted/40 flex items-center justify-center p-2 cursor-pointer overflow-hidden group-hover:bg-muted/60 transition-colors"
                            onClick={() => setImagePreviewModal(img)}
                          >
                            <img
                              src={img.dataUrl}
                              alt={img.name || `Diagram ${idx + 1}`}
                              className="max-h-full max-w-full object-contain rounded drop-shadow-xs transition-transform group-hover:scale-105"
                            />
                            <div className="absolute top-2 left-2 flex gap-1">
                              <Badge variant="secondary" className="text-[10px] font-mono bg-background/90 backdrop-blur-xs shadow-xs">
                                Page {img.pageNumber}
                              </Badge>
                              {img.width > 0 && (
                                <Badge variant="outline" className="text-[9px] font-mono bg-background/80">
                                  {img.width}×{img.height}
                                </Badge>
                              )}
                            </div>
                            <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Button size="sm" variant="secondary" className="h-7 text-xs gap-1.5 shadow-md">
                                <ZoomIn className="h-3.5 w-3.5" /> Enlarge View
                              </Button>
                            </div>
                          </div>

                          <CardFooter className="p-2.5 flex items-center justify-between border-t bg-muted/10 gap-2">
                            <span className="text-xs font-medium truncate flex-1" title={img.name || `Image ${idx + 1}`}>
                              {img.name || `Figure ${idx + 1}`}
                            </span>

                            <div className="flex items-center gap-1 shrink-0">
                              <Popover>
                                <PopoverTrigger asChild>
                                  <Button size="sm" variant="outline" className="h-7 text-xs px-2 gap-1 border-primary/30 text-primary hover:bg-primary/10">
                                    <Link2 className="h-3 w-3" />
                                    <span>Attach to Q</span>
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-56 p-2 space-y-1.5" align="end">
                                  <div className="text-[11px] font-semibold text-muted-foreground pb-1 border-b">
                                    Attach to which Question?
                                  </div>
                                  {questions.length === 0 ? (
                                    <div className="text-xs text-muted-foreground py-2 text-center">
                                      No questions available
                                    </div>
                                  ) : (
                                    <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                                      {questions.map((qItem, qIdx) => (
                                        <div
                                          key={qItem.id || qIdx}
                                          onClick={() => {
                                            setQuestions((prev) => prev.map((q) => (q.id === qItem.id ? { ...q, imageUrl: img.dataUrl } : q)));
                                            toast({
                                              title: `Diagram Attached to Q${qIdx + 1}!`,
                                              description: 'The diagram has been linked to the selected question.',
                                            });
                                          }}
                                          className="flex items-center justify-between px-2 py-1.5 rounded text-xs cursor-pointer hover:bg-muted select-none"
                                        >
                                          <span className="font-semibold font-mono text-primary mr-1.5">Q{qIdx + 1}</span>
                                          <span className="truncate flex-1 text-[11px]">{qItem.question.slice(0, 32)}...</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </PopoverContent>
                              </Popover>

                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                onClick={() => {
                                  const a = document.createElement('a');
                                  a.href = img.dataUrl;
                                  a.download = `pdf_diagram_p${img.pageNumber}_${idx + 1}.png`;
                                  a.click();
                                }}
                                title="Download Diagram PNG"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </Button>

                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => {
                                  setExtractedImages((prev) => prev.filter((_, i) => i !== idx));
                                }}
                                title="Delete Diagram"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </CardFooter>
                        </Card>
                      ))}
                    </div>
                  )}
                </TabsContent>

                {/* Tab 4: Raw Text */}
                <TabsContent value="rawText" className="space-y-2 focus-visible:outline-none">
                  <Textarea
                    value={extractedText}
                    onChange={(e) => setExtractedText(e.target.value)}
                    placeholder="Upload a PDF on the left to extract Markdown text, or paste document text directly here..."
                    className="font-mono text-xs h-[450px] resize-none"
                  />
                </TabsContent>

                {/* Tab 5: Server PDF Tasks & Jobs (matches Generation Jobs UX + 1-click Save to DB) */}
                <TabsContent value="jobs" className="space-y-4 focus-visible:outline-none">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">PDF Extraction Tasks & Server Jobs</h3>
                      <p className="text-xs text-muted-foreground">
                        All uploaded PDFs, OCR progress, AI extraction segments, and saved results. Click any job to inspect logs, resume, or save to your Question Bank.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void fetchServerJobsList()}
                        className="h-8 text-xs gap-1.5"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isLoadingJobsList ? 'animate-spin' : ''}`} />
                        Refresh
                      </Button>
                      {serverJobsList.some(
                        (j) =>
                          !j.savedToDbAt &&
                          (j.questionsCount || 0) > 0 &&
                          ['completed', 'cancelled', 'failed', 'ocr_ready'].includes(j.status)
                      ) && (
                          <Button
                            size="sm"
                            onClick={handleSaveAllCompletedJobs}
                            disabled={isSavingAllJobs || savingJobId !== null}
                            className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            {isSavingAllJobs ? (
                              <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving All...</>
                            ) : (
                              <>
                                <Database className="h-3.5 w-3.5" />
                                Save All Unsaved (
                                {serverJobsList.filter(
                                  (j) =>
                                    !j.savedToDbAt &&
                                    (j.questionsCount || 0) > 0 &&
                                    ['completed', 'cancelled', 'failed', 'ocr_ready'].includes(j.status)
                                ).length}
                                )
                              </>
                            )}
                          </Button>
                        )}
                    </div>
                  </div>

                  <div className="border rounded-lg overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">PDF Document</TableHead>
                          <TableHead className="text-xs">Model / Phase</TableHead>
                          <TableHead className="text-xs">Progress & Output</TableHead>
                          <TableHead className="text-xs">Status</TableHead>
                          <TableHead className="text-xs">Started</TableHead>
                          <TableHead className="text-xs text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {serverJobsList.map((job) => {
                          const isRunning = ['uploading', 'ocr_processing', 'ai_processing'].includes(job.status);
                          const canResume = isRunning || job.status === 'ocr_ready';
                          const hasQuestions = (job.questionsCount || 0) > 0;
                          const isSavingThis = savingJobId === job.id;

                          return (
                            <TableRow
                              key={job.id}
                              onClick={() => void handleOpenJobDetails(job)}
                              className={`cursor-pointer hover:bg-muted/50 ${serverFileMeta?.jobId === job.id ? 'bg-primary/5' : ''}`}
                            >
                              <TableCell>
                                <div className="flex flex-col">
                                  <span className="font-medium text-xs truncate max-w-[200px]" title={job.fileName}>
                                    {job.fileName || 'Untitled PDF'}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground font-mono">
                                    {job.id.slice(0, 14)}... • {job.pageCount || 0}p
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-0.5 text-xs">
                                  <span className="truncate max-w-[130px]">{job.aiConfig?.model || '—'}</span>
                                  <Badge variant="outline" className="w-fit text-[10px] capitalize">
                                    {job.phase || 'upload'}
                                  </Badge>
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="text-xs space-y-0.5">
                                  <div className="font-medium">
                                    <span className={hasQuestions ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                                      {job.questionsCount || 0} Qs
                                    </span>
                                    {job.totalSegments > 0 && (
                                      <span className="text-muted-foreground">
                                        {' '}• {job.completedSegments || 0}/{job.totalSegments} segs
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    OCR {job.completedOcrBatches || 0}/{job.totalOcrBatches || 1}
                                    {(job.promptTokens || 0) + (job.completionTokens || 0) > 0 && (
                                      <> • {((job.promptTokens || 0) + (job.completionTokens || 0)).toLocaleString()} tok</>
                                    )}
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-1">
                                  {job.status === 'completed' && (
                                    <Badge className="w-fit bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/20 text-[11px]">
                                      <CheckCircle2 className="mr-1 h-3 w-3" /> Completed
                                    </Badge>
                                  )}
                                  {(job.status === 'ai_processing' || job.status === 'ocr_processing' || job.status === 'uploading') && (
                                    <Badge className="w-fit bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20 text-[11px]">
                                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                      {job.status === 'ocr_processing' ? 'OCR' : job.status === 'uploading' ? 'Uploading' : 'Processing'} ({Math.round(job.progress || 0)}%)
                                    </Badge>
                                  )}
                                  {job.status === 'ocr_ready' && (
                                    <Badge variant="secondary" className="w-fit text-[11px]">
                                      <FileCheck className="mr-1 h-3 w-3" /> OCR Ready
                                    </Badge>
                                  )}
                                  {job.status === 'failed' && (
                                    <Badge variant="destructive" className="w-fit text-[11px]">
                                      <XCircle className="mr-1 h-3 w-3" /> Failed
                                    </Badge>
                                  )}
                                  {job.status === 'cancelled' && (
                                    <Badge variant="outline" className="w-fit text-[11px]">
                                      <StopCircle className="mr-1 h-3 w-3" /> Stopped
                                    </Badge>
                                  )}
                                  {job.savedToDbAt && (
                                    <Badge variant="outline" className="w-fit text-[10px] border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/5">
                                      Saved ({job.savedCounts?.questions ?? job.questionsCount} Qs)
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                                {job.createdAt ? new Date(job.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}
                              </TableCell>
                              <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-end gap-1 flex-wrap">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs gap-1"
                                    onClick={() => void handleOpenServerJob(job.id)}
                                    title={canResume ? 'Resume / Watch live extraction' : 'Load into Review tabs'}
                                  >
                                    {isRunning ? <Play className="h-3 w-3 text-blue-600" /> : <FileUp className="h-3 w-3" />}
                                    {isRunning ? 'Watch' : 'Open'}
                                  </Button>

                                  {hasQuestions && (
                                    <Button
                                      size="sm"
                                      variant={job.savedToDbAt ? 'outline' : 'default'}
                                      className="h-7 px-2 text-xs gap-1"
                                      disabled={isSavingThis || isSavingAllJobs}
                                      onClick={() => void handleSaveSingleJobFromList(job.id)}
                                      title="Save extracted chapters, topics, and questions to database"
                                    >
                                      {isSavingThis ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Database className="h-3 w-3" />
                                      )}
                                      {job.savedToDbAt ? 'Re-save' : 'Save'}
                                    </Button>
                                  )}

                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                    onClick={() => void handleOpenJobDetails(job)}
                                    title="Inspect Job Logs & Questions"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </Button>

                                  {!isRunning &&
                                    (hasQuestions ||
                                      (job.chaptersCount || 0) > 0 ||
                                      (job.totalSegments || 0) > 0 ||
                                      ['completed', 'failed', 'cancelled'].includes(job.status)) && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2 text-xs gap-1 text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
                                        disabled={clearingAiJobId === job.id || isSavingThis}
                                        onClick={() => void handleClearAiResponse(job.id)}
                                        title="Clear AI response only (keeps OCR text & diagrams)"
                                      >
                                        {clearingAiJobId === job.id ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <RotateCcw className="h-3 w-3" />
                                        )}
                                        Clear AI
                                      </Button>
                                    )}

                                  {isRunning ? (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-destructive hover:bg-destructive/10"
                                      onClick={() => void handleStopJobFromList(job.id)}
                                      title="Stop running job"
                                    >
                                      <StopCircle className="h-3.5 w-3.5" />
                                    </Button>
                                  ) : (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                      onClick={() => void handleDeleteJobFromList(job.id)}
                                      title="Delete job"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                        {serverJobsList.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={6} className="h-28 text-center text-xs text-muted-foreground">
                              No PDF jobs yet. Upload a PDF on the left to start a server job.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Floating Bottom Sticky Action Bar */}
      {hasExtractedData && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-6xl bg-background/95 backdrop-blur-md border border-border/80 p-3 sm:p-4 shadow-2xl rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-in slide-in-from-bottom-5">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-muted-foreground">
            <Badge variant="outline" className="text-xs bg-muted/60 font-semibold text-primary">
              Ready to Save
            </Badge>
            <span>
              <strong>{selectedChaptersCount}</strong> Chapters • <strong>{selectedTopicsCount}</strong> Topics • <strong>{selectedQuestionsCount}</strong> Questions selected
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const selectedQs = questions.filter((q) => q.selected);
                handleGenerateSimilarQuestions(selectedQs.length > 0 ? selectedQs : questions.slice(0, 3), 5);
              }}
              disabled={isGeneratingBulkSimilar || isSaving}
              className="text-xs gap-1 border-primary/40 text-primary h-9"
            >
              {isGeneratingBulkSimilar ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating Similar...</>
              ) : (
                <><Wand2 className="h-3.5 w-3.5" /> Generate 5 More Like Selected</>
              )}
            </Button>

            <Button
              size="default"
              onClick={() => handleBulkSave()}
              disabled={isSaving || (selectedChaptersCount === 0 && selectedTopicsCount === 0 && selectedQuestionsCount === 0)}
              className="text-xs sm:text-sm font-semibold shadow-lg gap-2 bg-primary hover:bg-primary/90 text-primary-foreground h-9 px-4"
            >
              {isSaving ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> Adding to Database...</>
              ) : (
                <><Database className="h-4 w-4" /> Add All to Database ({selectedChaptersCount + selectedTopicsCount + selectedQuestionsCount})</>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Diagram Full Preview Modal */}
      {imagePreviewModal && (
        <Dialog open={!!imagePreviewModal} onOpenChange={(open) => !open && setImagePreviewModal(null)}>
          <DialogContent className="max-w-3xl flex flex-col p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle className="flex items-center justify-between text-base">
                <span className="flex items-center gap-2">
                  <ImageIcon className="h-5 w-5 text-primary" />
                  {imagePreviewModal.name || 'Diagram Full View'}
                </span>
                <Badge variant="outline" className="text-xs font-mono">
                  Page {imagePreviewModal.pageNumber}
                </Badge>
              </DialogTitle>
              <DialogDescription className="sr-only">
                Full-size preview of extracted diagram from page {imagePreviewModal.pageNumber}.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center justify-center p-4 bg-muted/30 rounded-lg border max-h-[65vh] overflow-auto">
              <img
                src={imagePreviewModal.dataUrl}
                alt="Full Diagram Preview"
                className="max-h-[58vh] max-w-full object-contain rounded shadow-md"
              />
            </div>
            <DialogFooter className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground">
                {imagePreviewModal.width ? `${imagePreviewModal.width} × ${imagePreviewModal.height} px` : ''}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const a = document.createElement('a');
                    a.href = imagePreviewModal.dataUrl;
                    a.download = `diagram_${imagePreviewModal.id || 'preview'}.png`;
                    a.click();
                  }}
                  className="gap-1 text-xs"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </Button>
                <Button size="sm" onClick={() => setImagePreviewModal(null)}>
                  Close
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Attach Diagram Modal Picker for a specific question */}
      {isAttachPickerOpen && (
        <Dialog open={isAttachPickerOpen} onOpenChange={setIsAttachPickerOpen}>
          <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base">
                <ImageIcon className="h-5 w-5 text-primary" />
                Select Diagram for Question
              </DialogTitle>
              <DialogDescription className="text-xs">
                Choose an extracted diagram from the PDF to attach to this question.
              </DialogDescription>
            </DialogHeader>

            <div className="flex items-center justify-between py-2 border-b">
              <span className="text-xs font-semibold text-muted-foreground">
                Available Diagrams ({extractedImages.length})
              </span>
            </div>

            <div className="flex-1 overflow-y-auto py-2">
              {extractedImages.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground text-xs space-y-2">
                  <ImageIcon className="h-8 w-8 mx-auto opacity-40" />
                  <p>No diagrams available from this document.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {extractedImages.map((img, idx) => (
                    <div
                      key={img.id || idx}
                      onClick={() => {
                        if (targetQuestionForImage) {
                          setQuestions((prev) =>
                            prev.map((q) => (q.id === targetQuestionForImage ? { ...q, imageUrl: img.dataUrl } : q))
                          );
                          toast({ title: 'Diagram Attached!', description: 'Attached diagram to question.' });
                        }
                        setIsAttachPickerOpen(false);
                        setTargetQuestionForImage(null);
                      }}
                      className="border rounded-lg p-2 bg-card hover:border-primary cursor-pointer transition-all hover:shadow-sm space-y-1.5 group"
                    >
                      <div className="aspect-video bg-muted/40 rounded flex items-center justify-center p-1 overflow-hidden">
                        <img src={img.dataUrl} alt="Thumbnail" className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform" />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="truncate">{img.name || `Image ${idx + 1}`}</span>
                        <Badge variant="secondary" className="text-[9px] px-1 py-0 font-mono">P.{img.pageNumber}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setIsAttachPickerOpen(false)}>
                Cancel
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Server PDF Job Details & Extracted Questions Preview Dialog */}
      {jobDetailsModal && (
        <Dialog open={!!jobDetailsModal} onOpenChange={(open) => !open && setJobDetailsModal(null)}>
          <DialogContent className="max-w-4xl w-[92vw] max-h-[90vh] flex flex-col gap-0 p-0">
            <DialogHeader className="px-6 pt-6 pb-4 border-b flex-shrink-0">
              <DialogTitle className="flex items-center justify-between gap-2">
                <span className="truncate">{jobDetailsModal.job.fileName || 'PDF Job Details'}</span>
                <Badge variant="outline" className="text-xs font-mono shrink-0">
                  {jobDetailsModal.job.status}
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-xs font-mono">
                {jobDetailsModal.job.id} • Phase: {jobDetailsModal.job.phase} • Model: {jobDetailsModal.job.aiConfig?.model || '—'}
              </DialogDescription>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {jobDetailsModal.job.error && (
                <div className="bg-destructive/10 text-destructive p-3 rounded-md text-xs border border-destructive/20">
                  <strong>Error:</strong> {jobDetailsModal.job.error}
                </div>
              )}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold">Pipeline & AI Response Logs</h4>
                    {['uploading', 'ocr_processing', 'ai_processing'].includes(jobDetailsModal.job.status) && (
                      <span className="flex items-center gap-1.5 text-xs text-blue-400">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
                        </span>
                        LIVE · OCR {jobDetailsModal.job.completedOcrBatches || 0}/{jobDetailsModal.job.totalOcrBatches || 1} · Segs {jobDetailsModal.job.completedSegments || 0}/{jobDetailsModal.job.totalSegments || 0}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {jobDetailsModal.job.agentLogs
                      ? `${String(jobDetailsModal.job.agentLogs).split('\n').length} lines`
                      : 'waiting...'}
                  </span>
                </div>
                <pre
                  ref={jobDetailsLogRef}
                  className="bg-zinc-950 text-zinc-300 p-4 rounded-md text-xs font-mono whitespace-pre-wrap leading-relaxed overflow-y-auto"
                  style={{ height: '340px', scrollBehavior: 'smooth' }}
                >
                  {jobDetailsModal.job.agentLogs ||
                    `${jobDetailsModal.job.statusText || 'Waiting for logs...'}\nOCR Batches: ${jobDetailsModal.job.completedOcrBatches || 0}/${jobDetailsModal.job.totalOcrBatches || 1} | AI Segments: ${jobDetailsModal.job.completedSegments || 0}/${jobDetailsModal.job.totalSegments || 0} | Questions: ${jobDetailsModal.job.questionsCount || 0} | Tokens: ${((jobDetailsModal.job.promptTokens || 0) + (jobDetailsModal.job.completionTokens || 0)).toLocaleString()}`}
                </pre>
              </div>

              {jobDetailsModal.loading ? (
                <div className="py-10 flex justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="space-y-2.5">
                  <h4 className="text-sm font-semibold">
                    Extracted Questions ({jobDetailsModal.questions.length})
                  </h4>
                  {jobDetailsModal.questions.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">No questions extracted in this job yet.</p>
                  ) : (
                    jobDetailsModal.questions.slice(0, 50).map((q, idx) => (
                      <Card key={q.id || idx} className="p-3 bg-muted/30 space-y-1.5 text-xs">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant="outline" className="text-[10px]">Q{idx + 1}</Badge>
                          {q.subjectName && <Badge variant="secondary" className="text-[10px]">{q.subjectName}</Badge>}
                          {q.chapterName && <Badge variant="outline" className="text-[10px]">{q.chapterName}</Badge>}
                          {q.topicName && <Badge variant="outline" className="text-[10px]">{q.topicName}</Badge>}
                        </div>
                        <div className="font-medium text-sm">
                          <MathText text={q.question} />
                        </div>
                        {q.correctAnswer && (
                          <div className="text-emerald-700 dark:text-emerald-400">
                            <strong>Answer:</strong> {q.correctAnswer}
                          </div>
                        )}
                      </Card>
                    ))
                  )}
                  {jobDetailsModal.questions.length > 50 && (
                    <p className="text-xs text-muted-foreground italic">
                      Showing first 50 of {jobDetailsModal.questions.length} questions. Click Open to review all questions.
                    </p>
                  )}
                </div>
              )}
            </div>
            <DialogFooter className="px-6 py-3 border-t flex items-center justify-between gap-2">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const id = jobDetailsModal.job.id;
                    setJobDetailsModal(null);
                    void handleOpenServerJob(id);
                  }}
                >
                  Open in Review
                </Button>
                {jobDetailsModal.questions.length > 0 && (
                  <Button
                    size="sm"
                    onClick={() => {
                      const id = jobDetailsModal.job.id;
                      setJobDetailsModal(null);
                      void handleSaveSingleJobFromList(id);
                    }}
                  >
                    <Database className="h-3.5 w-3.5 mr-1.5" /> Save to DB
                  </Button>
                )}
                {!['uploading', 'ocr_processing', 'ai_processing'].includes(jobDetailsModal.job.status) &&
                  (jobDetailsModal.questions.length > 0 ||
                    (jobDetailsModal.job.totalSegments || 0) > 0 ||
                    ['completed', 'failed', 'cancelled'].includes(jobDetailsModal.job.status)) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/10"
                      disabled={clearingAiJobId === jobDetailsModal.job.id}
                      onClick={() => void handleClearAiResponse(jobDetailsModal.job.id)}
                    >
                      {clearingAiJobId === jobDetailsModal.job.id ? (
                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      Clear AI Response (Keep OCR)
                    </Button>
                  )}
              </div>
              <Button size="sm" variant="ghost" onClick={() => setJobDetailsModal(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
