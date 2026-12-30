import { Router, type Request, type Response } from "express";
import { firestore, nextId, docToObj, snapshotToArr, nowTs } from "@workspace/db";
import { requireAuth, verifyToken } from "../lib/auth.js";

const router = Router();

function authenticateDownloadRequest(req: Request, res: Response): boolean {
  const authHeader = req.headers["authorization"];
  const queryToken = typeof req.query["token"] === "string" ? req.query["token"].trim() : "";
  const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const token = bearerToken || queryToken;
  if (!token) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  try {
    const payload = verifyToken(token);
    (req as Request & { user: typeof payload }).user = payload;
    return true;
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
    return false;
  }
}

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeImageUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

async function resolveHierarchyNames(source: Record<string, any> | undefined, existing?: Record<string, any>) {
  const boardCandidate = existing?.boardName;
  const stdCandidate = existing?.standardName;
  const subjCandidate = existing?.subjectName;

  const isNumericOnly = (v: unknown) => typeof v === "string" && /^\d+$/.test(v.trim());
  const boardId = source?.boardId ?? (isNumericOnly(boardCandidate) ? Number(boardCandidate) : null);
  const standardId = source?.standardId ?? (isNumericOnly(stdCandidate) ? Number(stdCandidate) : null);
  const subjectId = source?.subjectId ?? (isNumericOnly(subjCandidate) ? Number(subjCandidate) : null);

  const [boardDoc, stdDoc, subjDoc] = await Promise.all([
    boardId ? firestore.collection("boards").doc(String(boardId)).get().catch(() => null) : Promise.resolve(null),
    standardId ? firestore.collection("standards").doc(String(standardId)).get().catch(() => null) : Promise.resolve(null),
    subjectId ? firestore.collection("subjects").doc(String(subjectId)).get().catch(() => null) : Promise.resolve(null),
  ]);

  return {
    boardName: (boardDoc?.exists ? boardDoc.data()?.name : null) ?? (!isNumericOnly(boardCandidate) ? boardCandidate : null) ?? null,
    standardName: (stdDoc?.exists ? stdDoc.data()?.name : null) ?? (!isNumericOnly(stdCandidate) ? stdCandidate : null) ?? null,
    subjectName: (subjDoc?.exists ? subjDoc.data()?.name : null) ?? (!isNumericOnly(subjCandidate) ? subjCandidate : null) ?? null,
  };
}

function parseQuestionOptions(q: Record<string, any>): { stem: string; options: Array<{ label: string; text: string }> } {
  let stem = String(q.question ?? "").trim();
  const parsed: Array<{ label: string; text: string }> = [];

  if (Array.isArray(q.options)) {
    q.options.forEach((o: any, idx: number) => {
      const fallbackLabel = String.fromCharCode(65 + idx);
      if (o && typeof o === "object") {
        const label = String(o.id || o.label || fallbackLabel).replace(/[().:\s]+/g, "").toUpperCase() || fallbackLabel;
        const text = String(o.text ?? o.value ?? o.label ?? "").trim();
        if (text || label) parsed.push({ label, text });
      } else if (o != null) {
        const raw = String(o).trim();
        const m = raw.match(/^\(?([A-Da-d])\)?[.):\s]+([\s\S]*)$/);
        if (m) parsed.push({ label: m[1].toUpperCase(), text: m[2].trim() });
        else if (raw) parsed.push({ label: fallbackLabel, text: raw });
      }
    });
  } else if (typeof q.options === "string" && q.options.trim()) {
    const lines = q.options.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
    lines.forEach((line: string, idx: number) => {
      const fallbackLabel = String.fromCharCode(65 + idx);
      const m = line.match(/^\(?([A-Da-d])\)?[.):\s]+([\s\S]*)$/);
      if (m) parsed.push({ label: m[1].toUpperCase(), text: m[2].trim() });
      else parsed.push({ label: fallbackLabel, text: line });
    });
  }

  // If options are blank/bare placeholders and choices are embedded inline as (a)...(b)...(c)...(d)...
  const allBare = parsed.length >= 2 && parsed.every((o) => !o.text || /^\(?[A-Da-d]\)?$/.test(o.text));
  if (parsed.length === 0 || allBare) {
    const inlineMatch = stem.match(/\s*\(a\)\s*([\s\S]*?)\s*\(b\)\s*([\s\S]*?)\s*\(c\)\s*([\s\S]*?)\s*\(d\)\s*([\s\S]*)$/i);
    if (inlineMatch) {
      stem = stem.slice(0, inlineMatch.index).trim();
      return {
        stem,
        options: [
          { label: "A", text: inlineMatch[1].trim() },
          { label: "B", text: inlineMatch[2].trim() },
          { label: "C", text: inlineMatch[3].trim() },
          { label: "D", text: inlineMatch[4].trim() },
        ],
      };
    }
  }

  return { stem, options: parsed };
}

function formatPaperRichTextHtml(rawText: string): string {
  const s = String(rawText ?? "");
  // Protect math blocks before converting newlines to <br/> and wrapping simple unwrapped math
  const mathTokens: string[] = [];
  const delimRe = /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?<!\\)\$(?!\$)(?:[^$\r\n\\]|\\.)+?(?<!\\)\$|\\\([\s\S]*?\\\))/g;
  let out = "";
  let last = 0;
  for (const m of s.matchAll(delimRe)) {
    const start = m.index ?? 0;
    if (start > last) {
      out += escapeHtml(s.slice(last, start)).replace(/\n/g, "<br/>");
    }
    const idx = mathTokens.push(m[0]) - 1;
    out += `\x00M${idx}\x00`;
    last = start + m[0].length;
  }
  if (last < s.length) {
    out += escapeHtml(s.slice(last)).replace(/\n/g, "<br/>");
  }
  // Wrap standalone math environments / commands / braced super-subscripts in plain text chunks
  out = out.replace(/\\begin\{(align\*?|aligned|equation\*?|gather\*?|gathered|cases|pmatrix|bmatrix|matrix)\}([\s\S]*?)\\end\{\1\}/g, (full) => `$$${full}$$`);
  out = out.replace(/\x00M(\d+)\x00/g, (_, idx) => escapeHtml(mathTokens[Number(idx)] ?? ""));
  return out;
}

function renderPrintablePaperHtml(params: {
  paper: Record<string, any>;
  questions: Array<Record<string, any>>;
  meta: { boardName: string | null; standardName: string | null; subjectName: string | null };
}): string {
  const { paper, questions, meta } = params;
  const title = String(paper.title || "Question Paper").trim();
  const institution = String(paper.institutionName || "Knowledge Park").trim();
  const totalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) > 0 ? Number(q.marks) : 1), 0);

  const questionsHtml = questions
    .map((q, idx) => {
      const { stem, options } = parseQuestionOptions(q);
      const marks = Number(q.marks) > 0 ? Number(q.marks) : 1;
      const img = sanitizeImageUrl(q.imageUrl);
      const longOpts = options.some((o) => o.text.length > 36 || o.text.includes("\n"));
      const optionsHtml = options.length
        ? `<div class="options ${longOpts ? "options-single" : "options-grid"}">${options
            .map((o) => `<div class="opt"><span class="opt-label">(${escapeHtml(o.label)})</span> <span class="opt-text">${formatPaperRichTextHtml(o.text)}</span></div>`)
            .join("")}</div>`
        : "";

      return `
        <article class="question-item">
          <div class="q-row">
            <div class="q-num">${idx + 1}.</div>
            <div class="q-body">
              <div class="q-stem">${formatPaperRichTextHtml(stem)}</div>
              ${img ? `<div class="q-img-wrap"><img src="${escapeHtml(img)}" alt="Question ${idx + 1} Diagram" class="q-img"/></div>` : ""}
              ${optionsHtml}
            </div>
            <div class="q-marks">[${marks} ${marks === 1 ? "mark" : "marks"}]</div>
          </div>
        </article>`;
    })
    .join("\n");

  const showKey = paper.includeAnswerKey !== false;
  const showExp = Boolean(paper.includeExplanations);
  const answerKeyHtml =
    showKey || showExp
      ? `
      <section class="answer-section">
        <h2 class="section-heading">${showExp ? "ANSWER KEY &amp; EXPLANATIONS" : "ANSWER KEY"}</h2>
        <div class="${showExp ? "ans-list" : "ans-grid"}">
          ${questions
            .map((q, idx) => {
              const ans = formatPaperRichTextHtml(q.correctAnswer || "—");
              const exp = showExp && q.explanation ? `<div class="ans-exp">${formatPaperRichTextHtml(q.explanation)}</div>` : "";
              return `<div class="ans-item"><strong>Q${idx + 1}:</strong> ${ans}${exp}</div>`;
            })
            .join("")}
        </div>
      </section>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
  <style>
    @page { size: A4 portrait; margin: 16mm 14mm 18mm 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #f3f4f6;
      color: #111;
      font-family: "Times New Roman", Times, "Noto Serif Gujarati", "Noto Sans Gujarati", Georgia, serif;
      font-size: 13.5px;
      line-height: 1.55;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #111827;
      color: #fff;
      padding: 10px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-family: system-ui, -apple-system, sans-serif;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2);
    }
    .toolbar-title { font-size: 14px; font-weight: 600; }
    .toolbar-actions { display: flex; gap: 8px; }
    .btn {
      border: 1px solid #4b5563;
      background: #fff;
      color: #111827;
      font-size: 13px;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: 6px;
      cursor: pointer;
    }
    .btn:hover { background: #e5e7eb; }
    .page-sheet {
      max-width: 210mm;
      margin: 20px auto;
      background: #fff;
      padding: 18mm 16mm;
      box-shadow: 0 2px 14px rgba(0,0,0,0.08);
    }
    .exam-header {
      text-align: center;
      border-bottom: 2px solid #000;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .inst-name {
      font-size: 18px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .paper-title {
      font-size: 16px;
      font-weight: 700;
      margin-top: 4px;
      text-transform: uppercase;
    }
    .paper-sub {
      font-size: 13px;
      font-weight: 600;
      margin-top: 2px;
    }
    .info-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 12.5px;
    }
    .info-table td {
      border: 1px solid #000;
      padding: 5px 8px;
      width: 25%;
    }
    .instructions {
      border-top: 1px solid #000;
      border-bottom: 1.5px solid #000;
      padding: 8px 4px;
      margin-bottom: 14px;
    }
    .instructions h3 {
      text-align: center;
      margin: 0 0 4px 0;
      font-size: 13px;
      text-decoration: underline;
      letter-spacing: 0.03em;
    }
    .instructions ol {
      margin: 0;
      padding-left: 20px;
      font-size: 12.5px;
    }
    .section-heading {
      text-align: center;
      font-size: 14px;
      font-weight: 700;
      border-bottom: 1px solid #000;
      padding-bottom: 4px;
      margin: 14px 0 12px 0;
      letter-spacing: 0.04em;
    }
    .question-item {
      break-inside: avoid;
      page-break-inside: avoid;
      margin-bottom: 14px;
    }
    .q-row {
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .q-num {
      font-weight: 700;
      min-width: 24px;
    }
    .q-body {
      flex: 1;
      min-width: 0;
    }
    .q-stem {
      margin-bottom: 6px;
      overflow-wrap: break-word;
    }
    .q-img-wrap {
      margin: 8px 0;
    }
    .q-img {
      max-width: 100%;
      max-height: 220px;
      object-fit: contain;
      border: 1px solid #e5e7eb;
      padding: 4px;
    }
    .options-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px 16px;
      margin-top: 4px;
    }
    .options-single {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 4px;
    }
    .opt-label { font-weight: 600; }
    .q-marks {
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      margin-left: 8px;
    }
    .answer-section {
      page-break-before: always;
      break-before: page;
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1.5px solid #000;
    }
    .ans-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px 14px;
      font-size: 12.5px;
    }
    .ans-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 12.5px;
    }
    .ans-exp {
      margin-top: 2px;
      color: #222;
      padding-left: 12px;
    }
    @media print {
      body { background: #fff; }
      .toolbar { display: none !important; }
      .page-sheet {
        margin: 0;
        padding: 0;
        max-width: none;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">${escapeHtml(title)} (${questions.length} Questions · ${totalMarks} Marks)</div>
    <div class="toolbar-actions">
      <button type="button" class="btn" onclick="window.print()">Print / Save as PDF</button>
    </div>
  </div>
  <main id="paper-root" class="page-sheet">
    <header class="exam-header">
      <div class="inst-name">${escapeHtml(institution)}</div>
      <div class="paper-title">${escapeHtml(title)}</div>
      ${meta.subjectName ? `<div class="paper-sub">SUBJECT: ${escapeHtml(meta.subjectName)}</div>` : ""}
    </header>
    <table class="info-table">
      <tr>
        <td><strong>BOARD:</strong> ${escapeHtml(meta.boardName || "—")}</td>
        <td><strong>CLASS:</strong> ${escapeHtml(meta.standardName || "—")}</td>
        <td><strong>QUESTIONS:</strong> ${questions.length}</td>
        <td><strong>MAX MARKS:</strong> ${totalMarks}</td>
      </tr>
    </table>
    <section class="instructions">
      <h3>GENERAL INSTRUCTIONS</h3>
      <ol>
        <li>All questions are compulsory unless stated otherwise.</li>
        <li>Marks allotted to each question are indicated on the right side.</li>
        <li>Read each question carefully before answering.</li>
      </ol>
    </section>
    <section>
      <h2 class="section-heading">QUESTIONS</h2>
      ${questionsHtml}
    </section>
    ${answerKeyHtml}
  </main>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/mhchem.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"></script>
  <script>
    window.addEventListener("load", function () {
      try {
        if (typeof renderMathInElement === "function") {
          renderMathInElement(document.getElementById("paper-root"), {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: "$", right: "$", display: false },
              { left: "\\\\(", right: "\\\\)", display: false },
              { left: "\\\\[", right: "\\\\]", display: true }
            ],
            macros: {
              "\\\\degree": "^\\\\circ",
              "\\\\degC": "^\\\\circ\\\\text{C}",
              "\\\\celsius": "^\\\\circ\\\\text{C}",
              "\\\\angstrom": "\\\\text{\\\\AA}",
              "\\\\ohm": "\\\\Omega",
              "\\\\micro": "\\\\mu",
              "\\\\R": "\\\\mathbb{R}",
              "\\\\N": "\\\\mathbb{N}",
              "\\\\Z": "\\\\mathbb{Z}",
              "\\\\Q": "\\\\mathbb{Q}",
              "\\\\C": "\\\\mathbb{C}",
              "\\\\bm": "\\\\boldsymbol{#1}"
            },
            strict: false,
            trust: true,
            throwOnError: false
          });
        }
      } catch (e) {}
      setTimeout(function () { window.print(); }, 350);
    });
  </script>
</body>
</html>`;
}

router.get("/papers", requireAuth, async (req, res) => {
  try {
    const { page = "1", limit = "20" } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, parseInt(limit));

    const snap = await firestore.collection("papers").orderBy("createdAt", "desc").get();
    const rawPapers = snapshotToArr(snap);
    const papers = await Promise.all(
      rawPapers.map(async (p: any) => {
        const hasNumericName = [p.boardName, p.standardName, p.subjectName].some(
          (v) => typeof v === "string" && /^\d+$/.test(v.trim())
        );
        if (!hasNumericName) return p;
        const resolved = await resolveHierarchyNames(undefined, p);
        return { ...p, ...resolved };
      })
    );
    const total = papers.length;
    const page_papers = papers.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    res.json({ data: page_papers, total, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error({ err }, "List papers error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/papers/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const doc = await firestore.collection("papers").doc(String(id)).get();
    if (!doc.exists) {
      res.status(404).json({ error: "Paper not found" });
      return;
    }
    const paper = docToObj(doc) as Record<string, any>;
    const qIds: number[] = Array.isArray(paper.questionIds) ? paper.questionIds : [];
    const qDocs = await Promise.all(
      qIds.map((qid) => firestore.collection("questions").doc(String(qid)).get())
    );
    const questions = qDocs.filter((d) => d.exists).map((d) => docToObj(d));
    const meta = await resolveHierarchyNames(questions[0] as any, paper);
    res.json({ ...paper, ...meta, questions });
  } catch (err) {
    req.log.error({ err }, "Get paper error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/papers", requireAuth, async (req, res) => {
  try {
    const { title, institutionName, questionIds, includeAnswerKey = true, includeExplanations = false } = req.body as {
      title: string;
      institutionName?: string;
      questionIds: number[];
      includeAnswerKey?: boolean;
      includeExplanations?: boolean;
    };

    if (!questionIds || questionIds.length === 0) {
      res.status(400).json({ error: "At least one question ID required" });
      return;
    }

    // Fetch questions to verify they exist
    const questionDocs = await Promise.all(
      questionIds.map((qid) => firestore.collection("questions").doc(String(qid)).get())
    );
    const questions = questionDocs.filter((d) => d.exists).map((d) => d.data() as any);
    if (questions.length === 0) {
      res.status(400).json({ error: "No valid questions found" });
      return;
    }

    const firstQ = questions[0];
    const resolvedMeta = await resolveHierarchyNames(firstQ);
    const id = await nextId("papers");
    const now = nowTs();
    const data = {
      id, title,
      institutionName: institutionName ?? null,
      totalQuestions: questions.length,
      subjectName: resolvedMeta.subjectName ?? (firstQ?.subjectId ? String(firstQ.subjectId) : null),
      boardName: resolvedMeta.boardName ?? (firstQ?.boardId ? String(firstQ.boardId) : null),
      standardName: resolvedMeta.standardName ?? (firstQ?.standardId ? String(firstQ.standardId) : null),
      includeAnswerKey, includeExplanations,
      questionIds,   // stored as array (not JSON string)
      pdfUrl: null,
      createdAt: now,
    };
    await firestore.collection("papers").doc(String(id)).set(data);
    res.status(201).json({ ...data, createdAt: now.toDate().toISOString() });
  } catch (err) {
    req.log.error({ err }, "Create paper error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/papers/:id/export", requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params["id"] as string);
    const ref = firestore.collection("papers").doc(String(id));
    const doc = await ref.get();
    if (!doc.exists) { res.status(404).json({ error: "Paper not found" }); return; }

    const pdfUrl = `/api/papers/${id}/download`;
    await ref.update({ pdfUrl });

    res.json({ success: true, downloadUrl: pdfUrl, expiresAt: null });
  } catch (err) {
    req.log.error({ err }, "Export paper error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/papers/:id/download", async (req, res) => {
  if (!authenticateDownloadRequest(req, res)) return;
  try {
    const id = parseInt(req.params["id"] as string);
    const doc = await firestore.collection("papers").doc(String(id)).get();
    if (!doc.exists) {
      res.status(404).json({ error: "Paper not found" });
      return;
    }
    const paper = docToObj(doc) as Record<string, any>;
    const qIds: number[] = Array.isArray(paper.questionIds) ? paper.questionIds : [];
    const qDocs = await Promise.all(
      qIds.map((qid) => firestore.collection("questions").doc(String(qid)).get())
    );
    const questions = qDocs.filter((d) => d.exists).map((d) => d.data() as Record<string, any>);
    const meta = await resolveHierarchyNames(questions[0], paper);

    const html = renderPrintablePaperHtml({ paper, questions, meta });
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(html);
  } catch (err) {
    req.log.error({ err }, "Download paper error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
