import katex from "katex";
import type { ExamResultRecord, LiveTestQuestion } from "@/lib/api";

export type PdfAnswerKeyMode = "none" | "key_end" | "solutions_end" | "inline";

const LATEX_PATTERN =
  /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\$(?!\$)(?:[^$\n\\]|\\.)*?\$|\\\(.+?\\\))/g;

export function escapeHtml(value: string): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[char] || char;
  });
}

export function renderMathHtml(text: string): string {
  if (!text) return "";
  let html = "";
  let lastIndex = 0;
  for (const match of text.matchAll(LATEX_PATTERN)) {
    const raw = match[0];
    const start = match.index ?? 0;
    html += escapeHtml(text.slice(lastIndex, start));
    const displayMode = raw.startsWith("$$") || raw.startsWith("\\[");
    const expression =
      raw.startsWith("$$") || raw.startsWith("\\[") || raw.startsWith("\\(")
        ? raw.slice(2, -2)
        : raw.slice(1, -1);
    html += katex.renderToString(expression.trim(), {
      displayMode,
      throwOnError: false,
      output: "html",
      strict: false,
    });
    lastIndex = start + raw.length;
  }
  return html + escapeHtml(text.slice(lastIndex));
}

export function printHtmlOnWeb(html: string) {
  if (typeof window === "undefined") return;
  const printWindow = window.open("", "_blank", "width=950,height=900");
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      try {
        printWindow.print();
      } catch (e) {
        console.warn("Popup print trigger warning:", e);
      }
    }, 650);
    return;
  }

  const oldFrame = document.getElementById("__kp_pdf_print_frame__");
  if (oldFrame && oldFrame.parentNode) oldFrame.parentNode.removeChild(oldFrame);

  const iframe = document.createElement("iframe");
  iframe.id = "__kp_pdf_print_frame__";
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "210mm";
  iframe.style.height = "297mm";
  iframe.style.border = "none";
  iframe.style.opacity = "0.01";
  iframe.style.pointerEvents = "none";
  iframe.style.zIndex = "-99999";
  document.body.appendChild(iframe);

  const frameDoc = iframe.contentWindow?.document;
  if (frameDoc) {
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    let triggered = false;
    const trigger = () => {
      if (triggered) return;
      triggered = true;
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (document.body.contains(iframe)) document.body.removeChild(iframe);
        }, 60000);
      }
    };
    if (iframe.contentWindow) iframe.contentWindow.onload = () => setTimeout(trigger, 350);
    setTimeout(trigger, 750);
  }
}

export function openHtmlInNewTab(html: string) {
  if (typeof window === "undefined") return;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
}

export interface PaperSheetConfig {
  title: string;
  subjectLabel: string;
  institution: string;
  showLogo: boolean;
  logoUrl: string;
  examName: string;
  grade: string;
  durationMinutes: string;
  instructions: string;
  watermark: string;
  footer: string;
  pageSize: "A4" | "Letter";
  showPageNumbers: boolean;
  showStudentFields: boolean;
  marksPerQuestion: number;
  answerKeyMode: PdfAnswerKeyMode;
  languages: string[];
  questions: LiveTestQuestion[];
}

export function buildQuestionPaperHtml(cfg: PaperSheetConfig): string {
  const langs = cfg.languages.length ? cfg.languages : ["en"];
  const priLang = langs[0]!;
  const secLang = langs[1] ?? null;

  const getLocalized = (q: LiveTestQuestion, code: string) =>
    q.localized[code] ?? Object.values(q.localized)[0];

  const getCorrectText = (q: LiveTestQuestion, code: string) => {
    const loc = getLocalized(q, code);
    const letter = q.correctLetter || String.fromCharCode(65 + (q.correctIndex || 0));
    const optText = loc?.options?.[q.correctIndex] ?? "";
    return optText ? `${letter}. ${optText}` : letter;
  };

  const renderQuestionBlock = (q: LiveTestQuestion, index: number) => {
    const pri = getLocalized(q, priLang);
    const sec = secLang ? getLocalized(q, secLang) : null;
    const opts = pri?.options ?? [];
    const secOpts = sec?.options ?? [];
    const marks = Number(q.marks || cfg.marksPerQuestion || 1);

    const optionsHtml = opts.length
      ? `<ol class="options" type="A">${opts
          .map((opt, oIdx) => {
            const secOpt = secOpts[oIdx];
            const secSpan =
              sec && secOpt && secOpt !== opt
                ? `<div class="secOpt">${renderMathHtml(secOpt)}</div>`
                : "";
            return `<li><div>${renderMathHtml(opt)}</div>${secSpan}</li>`;
          })
          .join("")}</ol>`
      : "";

    const secPromptHtml =
      sec && sec.question && sec.question !== pri?.question
        ? `<div class="secPrompt">${renderMathHtml(sec.question)}</div>`
        : "";

    const imgHtml = q.imageUrl
      ? `<img class="diagramImage" src="${escapeHtml(q.imageUrl)}" alt="Question diagram" />`
      : "";

    const inlineAnswerHtml =
      cfg.answerKeyMode === "inline"
        ? `<div class="answer"><b>Correct Answer:</b> ${renderMathHtml(
            getCorrectText(q, priLang)
          )}</div>${
            pri?.explanation
              ? `<div class="explanation"><b>Explanation:</b> ${renderMathHtml(
                  pri.explanation
                )}</div>`
              : ""
          }`
        : `<div class="answer-space"></div>`;

    return `
      <section class="question">
        <div class="prompt">
          <span class="number">${index + 1}.</span>
          <div class="questionText">
            <div>${renderMathHtml(pri?.question || "")}</div>
            ${secPromptHtml}
          </div>
          <span class="marks">[${marks} mark${marks === 1 ? "" : "s"}]</span>
        </div>
        ${imgHtml}
        ${optionsHtml}
        ${inlineAnswerHtml}
      </section>
    `;
  };

  const questionBlocks = cfg.questions.map((q, idx) => renderQuestionBlock(q, idx)).join("");

  let endSectionHtml = "";
  if (cfg.answerKeyMode === "key_end") {
    endSectionHtml = `
      <div class="pageBreak"></div>
      <section class="separateEndPage">
        <div class="endPageBanner">
          ${cfg.showLogo && cfg.logoUrl ? `<img class="logo" src="${escapeHtml(cfg.logoUrl)}" alt="Logo">` : ""}
          ${cfg.institution.trim() ? `<div class="endPageInstitution">${escapeHtml(cfg.institution.trim())}</div>` : ""}
          <h2 class="endSectionTitle">${escapeHtml(cfg.title)} — Official Answer Key</h2>
          <p class="endSectionSub">${escapeHtml(cfg.subjectLabel)} · ${cfg.questions.length} Questions</p>
        </div>
        <div class="answerKeyGrid">
          ${cfg.questions
            .map(
              (q, idx) => `
            <div class="keyCell">
              <span class="keyNum">Q${idx + 1}</span>
              <span class="keyVal">(${escapeHtml(q.correctLetter || String.fromCharCode(65 + q.correctIndex))})</span>
            </div>`
            )
            .join("")}
        </div>
      </section>
    `;
  } else if (cfg.answerKeyMode === "solutions_end") {
    endSectionHtml = `
      <div class="pageBreak"></div>
      <section class="separateEndPage">
        <div class="endPageBanner">
          ${cfg.showLogo && cfg.logoUrl ? `<img class="logo" src="${escapeHtml(cfg.logoUrl)}" alt="Logo">` : ""}
          ${cfg.institution.trim() ? `<div class="endPageInstitution">${escapeHtml(cfg.institution.trim())}</div>` : ""}
          <h2 class="endSectionTitle">${escapeHtml(cfg.title)} — Detailed Explanations & Solutions</h2>
          <p class="endSectionSub">${escapeHtml(cfg.subjectLabel)} · ${cfg.questions.length} Questions</p>
        </div>
        ${cfg.questions
          .map((q, idx) => {
            const pri = getLocalized(q, priLang);
            const ansText = getCorrectText(q, priLang);
            const expl = pri?.explanation || `The correct choice is ${ansText}.`;
            return `
            <article class="solutionCard">
              <div class="solutionHead">
                <span class="solQNum">Question ${idx + 1}</span>
                <span class="solBadge">Correct Answer: ${renderMathHtml(ansText)}</span>
              </div>
              <div class="solBody">${renderMathHtml(expl)}</div>
            </article>`;
          })
          .join("")}
      </section>
    `;
  }

  const totalMarks = cfg.questions.reduce(
    (sum, q) => sum + Number(q.marks || cfg.marksPerQuestion || 1),
    0
  );
  const headerMeta = [
    cfg.grade.trim(),
    cfg.examName.trim(),
    cfg.durationMinutes.trim() ? `${cfg.durationMinutes.trim()} minutes` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(cfg.title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.22/dist/katex.min.css">
<style>
  @page { size: ${cfg.pageSize}; margin: 18mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; color: #2f2925; font-size: 10.5pt; line-height: 1.55; padding-bottom: 12mm; margin: 0; }
  header { position: relative; text-align: center; border-bottom: 2px solid #c85c3e; padding-bottom: 12px; margin-bottom: 20px; }
  h1 { font-size: 19pt; margin: 4px 0; color: #3d2d27; }
  header p { margin: 0; color: #76645b; }
  .institution { font-size: 12pt; font-weight: 700; color: #3d2d27; }
  .logo { max-width: 140px; max-height: 48px; object-fit: contain; margin: 0 auto 6px; display: block; }
  .headerMeta { margin-top: 6px; color: #76645b; font-size: 9pt; }
  .meta { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 14px; font-size: 9pt; flex-wrap: wrap; }
  .instructions { margin-top: 12px; text-align: left; color: #51443d; font-size: 9.5pt; background: #faf6f2; padding: 8px 12px; border-radius: 6px; border-left: 3px solid #c85c3e; }
  .question { break-inside: avoid; margin: 0 0 18px; }
  .prompt { display: flex; gap: 8px; font-weight: 600; align-items: flex-start; }
  .number { color: #c85c3e; font-weight: 700; white-space: nowrap; }
  .questionText { flex: 1; min-width: 0; }
  .secPrompt { margin-top: 4px; color: #344f49; font-weight: 500; font-size: 9.8pt; }
  .marks { margin-left: auto; color: #76645b; font-size: 9pt; white-space: nowrap; }
  .options { margin: 8px 0 0 26px; padding-left: 18px; }
  .options li { padding: 2px 0 2px 6px; }
  .secOpt { font-size: 9.2pt; color: #344f49; }
  .answer-space { height: 18px; border-bottom: 1px dotted #d8cec5; margin-top: 8px; }
  .answer, .explanation { margin: 8px 0 0 26px; padding: 8px 10px; border-radius: 6px; background: #f8f2ec; font-size: 9.5pt; }
  .explanation { background: #f1f5ef; }
  .diagramImage { display: block; max-width: 100%; max-height: 220px; object-fit: contain; margin: 10px 26px; }
  .watermark { position: fixed; left: 12%; right: 12%; top: 42%; z-index: -1; text-align: center; transform: rotate(-32deg); font-size: 48pt; font-weight: 800; letter-spacing: 5px; color: #c85c3e; opacity: .08; pointer-events: none; }
  .footer { position: fixed; bottom: -10mm; left: 0; right: 0; padding-top: 5px; border-top: 1px solid #e7ded4; color: #8b786d; font-size: 8pt; text-align: center; }
  .pageNumber { position: fixed; bottom: -10mm; right: 0; color: #8b786d; font-size: 8pt; }
  .pageNumber:after { content: counter(page); }
  .pageBreak { page-break-before: always !important; break-before: page !important; height: 0; clear: both; }
  @media screen {
    body { padding: 22px; }
    .pageBreak { height: 24px; border-bottom: 2px dashed #c85c3e; margin: 32px 0 20px; position: relative; }
    .pageBreak:after { content: "SEPARATE PAGE BREAK"; position: absolute; top: -9px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 10px; font-size: 8.5pt; font-weight: 800; color: #c85c3e; border: 1px solid #c85c3e; border-radius: 4px; }
  }
  .endPageBanner { text-align: center; margin-bottom: 18px; padding-bottom: 10px; border-bottom: 2px solid #c85c3e; }
  .endPageInstitution { font-size: 10pt; font-weight: 700; color: #76645b; text-transform: uppercase; margin-bottom: 4px; }
  .endSectionTitle { font-size: 15pt; font-weight: 800; color: #1f1b18; margin: 0 0 4px; }
  .endSectionSub { font-size: 9pt; color: #76645b; margin: 0; }
  .answerKeyGrid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-top: 14px; }
  .keyCell { display: flex; align-items: center; justify-content: space-between; background: #f8f2ec; border: 1.5px solid #e7ded4; border-radius: 6px; padding: 7px 10px; font-size: 10pt; font-weight: 700; }
  .keyNum { color: #76645b; font-size: 9pt; }
  .keyVal { color: #c85c3e; font-weight: 800; }
  .solutionCard { background: #faf6f2; border: 1px solid #ebdcd0; border-radius: 8px; padding: 11px 14px; margin-bottom: 12px; break-inside: avoid; }
  .solutionHead { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 9.5pt; }
  .solQNum { font-weight: 800; color: #9e3f2b; }
  .solBadge { font-weight: 700; background: #dcebdd; color: #326b4a; padding: 3px 9px; border-radius: 5px; font-size: 8.5pt; }
  .solBody { font-size: 9.5pt; line-height: 1.55; color: #3d342f; }
</style>
</head>
<body>
  ${cfg.watermark.trim() ? `<div class="watermark">${escapeHtml(cfg.watermark.trim())}</div>` : ""}
  <header>
    ${cfg.showLogo && cfg.logoUrl ? `<img class="logo" src="${escapeHtml(cfg.logoUrl)}" alt="Logo">` : ""}
    ${cfg.institution.trim() ? `<div class="institution">${escapeHtml(cfg.institution.trim())}</div>` : ""}
    <h1>${escapeHtml(cfg.title || "Practice Paper")}</h1>
    <p>${escapeHtml(cfg.subjectLabel)}</p>
    ${headerMeta ? `<div class="headerMeta">${escapeHtml(headerMeta)}</div>` : ""}
    <div class="meta">
      <span>${cfg.questions.length} Questions · ${totalMarks} Total Marks</span>
      ${cfg.showStudentFields ? `<span>Name: ____________________ &nbsp; Date: __________</span>` : ""}
    </div>
    ${cfg.instructions.trim() ? `<div class="instructions"><b>Instructions:</b> ${escapeHtml(cfg.instructions.trim())}</div>` : ""}
  </header>
  ${questionBlocks}
  ${endSectionHtml}
  ${cfg.footer.trim() ? `<footer class="footer">${escapeHtml(cfg.footer.trim())}</footer>` : ""}
  ${cfg.showPageNumbers ? `<div class="pageNumber"></div>` : ""}
</body>
</html>`;
}

export function buildResultReportHtml(result: ExamResultRecord, logoUrl: string): string {
  const langs = result.languages?.length ? result.languages : ["en"];
  const priLang = langs[0]!;
  const secLang = langs[1] ?? null;

  const qHtml = result.questions
    .map((q, idx) => {
      const pri = q.localized[priLang] ?? Object.values(q.localized)[0];
      const sec = secLang ? q.localized[secLang] : null;
      const statusLabel =
        q.selectedIndex === null
          ? "Skipped"
          : q.isCorrect
          ? "Correct"
          : "Incorrect";
      const statusColor =
        q.selectedIndex === null
          ? "#76645B"
          : q.isCorrect
          ? "#326B4A"
          : "#B84F3D";

      const optsHtml = (pri?.options ?? [])
        .map((opt, oIdx) => {
          const isCorr = oIdx === q.correctIndex;
          const isSel = oIdx === q.selectedIndex;
          const mark = isCorr
            ? " ✓ (Correct)"
            : isSel
            ? " ✗ (Your Answer)"
            : "";
          return `<div style="padding:4px 8px;margin:3px 0;border-radius:5px;border:1px solid ${
            isCorr ? "#4F936C" : isSel ? "#B84F3D" : "#E6D9CC"
          };background:${isCorr ? "#DCEBDD" : isSel ? "#FDF2F0" : "#FFFDF9"}">
            <b>${String.fromCharCode(65 + oIdx)}.</b> ${renderMathHtml(opt)} <span style="font-size:8.5pt;font-weight:700">${escapeHtml(mark)}</span>
          </div>`;
        })
        .join("");

      return `
        <article style="break-inside:avoid;margin-bottom:16px;padding:12px 14px;border:1px solid #DFD1C3;border-radius:10px;background:#FFFDF9">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:9pt">
            <span style="font-weight:800;color:#C85C3E">Q${idx + 1} · ${escapeHtml(q.subjectName)} · ${escapeHtml(q.topicName)}</span>
            <span style="font-weight:800;color:${statusColor}">${statusLabel}</span>
          </div>
          <div style="font-weight:600;margin-bottom:6px">${renderMathHtml(pri?.question || "")}</div>
          ${sec && sec.question && sec.question !== pri?.question ? `<div style="font-size:9.5pt;color:#344F49;margin-bottom:6px">${renderMathHtml(sec.question)}</div>` : ""}
          ${optsHtml}
          ${pri?.explanation ? `<div style="margin-top:8px;padding:8px 10px;background:#F8F0E7;border-radius:6px;font-size:9.5pt"><b>Explanation:</b> ${renderMathHtml(pri.explanation)}</div>` : ""}
        </article>
      `;
    })
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(result.title)} — Result Report</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.22/dist/katex.min.css">
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: Arial, sans-serif; color: #3D2D27; font-size: 10pt; line-height: 1.5; margin: 0; }
  @media screen { body { padding: 20px; background: #F4EEE5; } }
</style>
</head>
<body>
  <div style="max-width:820px;margin:0 auto">
    <header style="text-align:center;border-bottom:2px solid #C85C3E;padding-bottom:12px;margin-bottom:18px">
      ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" style="max-height:42px;margin:0 auto 6px;display:block">` : ""}
      <h1 style="margin:4px 0;font-size:18pt;color:#3D2D27">${escapeHtml(result.title)} — Result Report</h1>
      <p style="margin:0;color:#76645B;font-size:9.5pt">Score: <b>${result.score}/${result.maxScore}</b> (${result.accuracy}%) · Correct: <b>${result.correctCount}</b> · Wrong: <b>${result.incorrectCount}</b> · Skipped: <b>${result.skippedCount}</b></p>
    </header>
    ${qHtml}
  </div>
</body>
</html>`;
}
