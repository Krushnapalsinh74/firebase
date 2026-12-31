import { Router, Request, Response } from "express";
import { firestore, nextId, nowTs, snapshotToArr } from "@workspace/db";
import { requireAuth, simpleDecrypt } from "../lib/auth.js";
import {
  callAIWithTokens,
  extractJsonObject,
  parseJSON,
  repairJsonWithLatex,
} from "../lib/pipeline.js";
import {
  consumeQuestionQuota,
  PlanAccessError,
  verifyPlanBeforeAccess,
} from "../lib/subscription.js";
import {
  evaluateStudentAiAccess,
  recordStudentAiUsage,
  resolveControlledStudentAiProviders,
} from "../lib/studentAiControl.js";

const router = Router();

interface ActiveProviderConfig {
  token: string;
  model: string;
  providerType: string;
  customBaseUrl?: string;
}

async function resolveStudentAiProvider(): Promise<ActiveProviderConfig> {
  const snap = await firestore
    .collection("aiProviders")
    .where("isActive", "==", true)
    .get();
  const providers = snapshotToArr(snap) as any[];

  // Prefer default active non-browser provider with valid token
  const usable = providers
    .map((p) => ({
      ...p,
      decrypted: p.encryptedToken ? simpleDecrypt(String(p.encryptedToken)) : "",
    }))
    .filter(
      (p) =>
        p.decrypted &&
        p.providerType !== "custom_local" &&
        p.providerType !== "local_stealth" &&
        p.providerType !== "browser_web",
    );

  usable.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  const chosen = usable[0] || providers[0];
  if (chosen) {
    const token = chosen.encryptedToken ? simpleDecrypt(String(chosen.encryptedToken)) : "";
    if (token) {
      return {
        token,
        model: String(chosen.defaultModel || "gemini-2.5-flash"),
        providerType: String(chosen.providerType || "gemini"),
        customBaseUrl: chosen.baseUrl ? String(chosen.baseUrl) : undefined,
      };
    }
  }

  if (process.env.GROQ_API_KEY) {
    return {
      token: process.env.GROQ_API_KEY,
      model: "openai/gpt-oss-120b",
      providerType: "groq",
    };
  }
  if (process.env.GEMINI_API_KEY) {
    return {
      token: process.env.GEMINI_API_KEY,
      model: "gemini-2.5-flash",
      providerType: "gemini",
    };
  }

  throw new Error("No active AI provider with API key is configured on the server.");
}

async function resolveHierarchyLabel(collection: string, raw: unknown): Promise<string> {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) {
    const doc = await firestore.collection(collection).doc(s).get().catch(() => null);
    if (doc?.exists && doc.data()?.name) {
      return String(doc.data()!.name);
    }
  }
  return s;
}

function normalizeStudyGuideKey(parts: string[]): string {
  return parts
    .map((p) => p.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""))
    .filter(Boolean)
    .join("__")
    .slice(0, 180) || "general_topic";
}

// ── POST /curriculum/topic-details ──────────────────────────────────────────
router.post("/curriculum/topic-details", requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    await verifyPlanBeforeAccess({
      caller,
      requestedCount: 0,
      requireSubjectCheck: false,
    });

    const { board, standard, subject, chapter, topic, forceRefresh } = (req.body || {}) as {
      board?: string;
      standard?: string;
      subject?: string;
      chapter?: string;
      topic?: string;
      forceRefresh?: boolean;
    };

    const [boardLabel, standardLabel, subjectLabel, chapterLabel, topicLabel] = await Promise.all([
      resolveHierarchyLabel("boards", board),
      resolveHierarchyLabel("standards", standard),
      resolveHierarchyLabel("subjects", subject),
      resolveHierarchyLabel("chapters", chapter),
      resolveHierarchyLabel("topics", topic),
    ]);

    const cacheKey = normalizeStudyGuideKey([
      boardLabel || "board",
      standardLabel || "std",
      subjectLabel || "subject",
      chapterLabel || "chapter",
      topicLabel || "topic",
    ]);

    const cacheRef = firestore.collection("topic_study_guides").doc(cacheKey);
    if (!forceRefresh) {
      const cachedSnap = await cacheRef.get().catch(() => null);
      const cachedData = cachedSnap?.exists ? cachedSnap.data() : null;
      if (cachedData?.studyGuide) {
        res.json({
          studyGuide: cachedData.studyGuide,
          explanation: cachedData.studyGuide,
          content: cachedData.studyGuide,
          cached: true,
        });
        return;
      }
    }

    const ai = await resolveStudentAiProvider();
    const systemPrompt = [
      "You are an expert Indian curriculum teacher (GSEB / CBSE / JEE / NEET).",
      "Write a crystal-clear, comprehensive Concept Study Guide in clean Markdown.",
      "Use inline LaTeX ($...$) for formulas, units, and equations (avoid multi-column markdown pipe tables; use structured bullet lists instead).",
      "Include these clear sections:",
      "1. Core Concept Overview",
      "2. Key Definitions & Formulas",
      "3. Step-by-Step Worked Example",
      "4. Common Mistakes & Exam Tips",
    ].join("\n");

    const userPrompt = [
      boardLabel ? `Board: ${boardLabel}` : "",
      standardLabel ? `Class / Standard: ${standardLabel}` : "",
      subjectLabel ? `Subject: ${subjectLabel}` : "",
      chapterLabel ? `Chapter: ${chapterLabel}` : "",
      `Topic: ${topicLabel || chapterLabel || subjectLabel || "Core Concepts"}`,
      "Generate a high-clarity student study guide for this topic.",
    ]
      .filter(Boolean)
      .join("\n");

    const aiRes = await callAIWithTokens(
      ai.token,
      ai.model,
      ai.providerType,
      systemPrompt,
      userPrompt,
      0.5,
      3500,
      false,
      ai.customBaseUrl,
    );

    const studyGuide = String(aiRes?.content || "").trim();
    if (!studyGuide) {
      res.status(502).json({ error: "AI returned an empty study guide." });
      return;
    }

    await cacheRef.set({
      key: cacheKey,
      board: boardLabel,
      standard: standardLabel,
      subject: subjectLabel,
      chapter: chapterLabel,
      topic: topicLabel,
      studyGuide,
      updatedAt: nowTs(),
    }).catch(() => {});

    res.json({
      studyGuide,
      explanation: studyGuide,
      content: studyGuide,
      cached: false,
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log?.error?.({ err }, "Topic details generation error");
    res.status(500).json({ error: err?.message || "Failed to load topic study guide" });
  }
});

// ── POST /generate-questions ────────────────────────────────────────────────
router.post("/generate-questions", requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    const { board, standard, subject, chapter, topic, language, options } = (req.body || {}) as {
      board?: string;
      standard?: string;
      subject?: string;
      chapter?: string;
      topic?: string;
      language?: string;
      options?: {
        mode?: string;
        count?: number;
        seed?: number;
        difficulty?: string;
      };
    };

    const langCode = String(language || "en").trim().toLowerCase();
    const langLabelMap: Record<string, string> = {
      en: "English",
      gu: "Gujarati (ગુજરાતી)",
      hi: "Hindi (हिन्दी)",
      mr: "Marathi (मराठी)",
      ta: "Tamil (தமிழ்)",
      te: "Telugu (తెలుగు)",
      bn: "Bengali (বাংলা)",
      kn: "Kannada (ಕನ್ನಡ)",
      ml: "Malayalam (മലയാളം)",
      pa: "Punjabi (ਪੰਜਾਬੀ)",
      ur: "Urdu (اردو)",
    };
    const targetLanguageLabel = langLabelMap[langCode] || (langCode && langCode !== "en" ? langCode : "English");

    const requestedCount = Math.min(25, Math.max(1, Number(options?.count || 5)));
    const difficulty = String(options?.difficulty || "medium").toLowerCase();

    const planCheck = await verifyPlanBeforeAccess({
      caller,
      requestedCount: 1,
      requireSubjectCheck: false,
    });

    const aiGate = await evaluateStudentAiAccess(caller, { action: "quiz_gen" });
    if (!aiGate.allowQuizGeneration && !(caller?.role === "admin" || caller?.role === "superadmin")) {
      res.status(403).json({
        error: "AI question generation is currently disabled by the administrator.",
        code: "AI_QUIZ_GEN_DISABLED",
      });
      return;
    }

    const isPrivileged = caller?.role === "admin" || caller?.role === "superadmin";
    const effectiveCount = isPrivileged
      ? requestedCount
      : Math.min(requestedCount, Math.max(1, planCheck.maxAllowed));

    const [boardLabel, standardLabel, subjectLabel, chapterLabel, topicLabel] = await Promise.all([
      resolveHierarchyLabel("boards", board),
      resolveHierarchyLabel("standards", standard),
      resolveHierarchyLabel("subjects", subject),
      resolveHierarchyLabel("chapters", chapter),
      resolveHierarchyLabel("topics", topic),
    ]);

    const { candidates } = await resolveControlledStudentAiProviders();
    const ai = candidates[0] || (await resolveStudentAiProvider());
    const systemPrompt = [
      "You are an expert educational assessment author creating syllabus-accurate multiple-choice questions.",
      "Return ONLY valid JSON without markdown code fences.",
      'Schema: { "questions": [ { "question": "string with $...$ LaTeX if needed", "options": ["opt A", "opt B", "opt C", "opt D"], "correctAnswer": "A", "explanation": "step-by-step solution", "difficulty": "easy|medium|hard|advanced" } ] }',
      "Rules:",
      "- Every question MUST have exactly 4 distinct options (do NOT prefix A/B/C/D inside the option strings).",
      '- correctAnswer MUST be "A", "B", "C", or "D" matching the correct index in options.',
      "- Vary the correct answer position across A, B, C, and D.",
      "- Escape LaTeX backslashes properly in JSON (e.g. \\\\frac, \\\\times, \\\\text).",
      targetLanguageLabel !== "English"
        ? `- Write the ENTIRE question, ALL 4 options, AND the step-by-step "explanation" in ${targetLanguageLabel} script (keep LaTeX formulas cleanly wrapped in $...$). NEVER write the explanation in English.`
        : "- Write question, options, and explanation in clear academic English.",
    ].join("\n");

    const userPrompt = [
      boardLabel ? `Board: ${boardLabel}` : "",
      standardLabel ? `Class / Standard: ${standardLabel}` : "",
      subjectLabel ? `Subject: ${subjectLabel}` : "",
      chapterLabel ? `Chapter: ${chapterLabel}` : "",
      topicLabel ? `Topic: ${topicLabel}` : "",
      `Language: ${targetLanguageLabel}`,
      `Difficulty: ${difficulty}`,
      `Number of MCQs to generate: ${effectiveCount}`,
      options?.seed ? `Variation seed: ${options.seed}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const aiRes = await callAIWithTokens(
      ai.token,
      ai.model,
      ai.providerType,
      systemPrompt,
      userPrompt,
      0.75,
      Math.min(8192, effectiveCount * 550 + 600),
      true,
      ai.customBaseUrl,
    );

    await recordStudentAiUsage({
      caller,
      action: "quiz_gen",
      providerId: (ai as any).id || "student_ai",
      providerType: ai.providerType,
      model: ai.model,
      promptTokens: aiRes?.promptTokens ?? 0,
      completionTokens: aiRes?.completionTokens ?? 0,
      hasImage: false,
    });

    const rawText = String(aiRes?.content || "").trim();
    let parsed: any = null;
    try {
      parsed = parseJSON<any>(rawText);
    } catch {
      try {
        const extracted = extractJsonObject(rawText);
        parsed = JSON.parse(repairJsonWithLatex(extracted));
      } catch {
        parsed = null;
      }
    }

    const rawList: any[] = Array.isArray(parsed?.questions)
      ? parsed.questions
      : Array.isArray(parsed)
        ? parsed
        : [];

    const validQuestions = rawList
      .map((item, idx) => {
        const qText = String(item?.question || "").trim();
        const opts = Array.isArray(item?.options)
          ? item.options
              .map((o: any) => String(typeof o === "object" ? (o?.text ?? o?.label ?? "") : (o ?? "")).trim())
              .filter(Boolean)
          : [];
        if (!qText || opts.length < 2) return null;

        let ans = String(item?.correctAnswer ?? item?.answer ?? "A").trim();
        const letterMatch = ans.match(/^([A-Da-d])\b/);
        if (letterMatch) {
          ans = letterMatch[1]!.toUpperCase();
        } else {
          const matchIdx = opts.findIndex((o: string) => o.toLowerCase() === ans.toLowerCase());
          ans = String.fromCharCode(65 + Math.max(0, matchIdx));
        }

        return {
          id: `ai_${Date.now()}_${idx}`,
          question: qText,
          options: opts.slice(0, 4),
          correctAnswer: ans,
          answer: ans,
          explanation: String(item?.explanation || "").trim(),
          difficulty: String(item?.difficulty || difficulty).toLowerCase(),
          questionType: "mcq",
          subjectName: subjectLabel || undefined,
          chapterName: chapterLabel || undefined,
          topicName: topicLabel || undefined,
        };
      })
      .filter(Boolean)
      .slice(0, effectiveCount);

    let quota: any = null;
    if (!isPrivileged && planCheck && !planCheck.bypass && validQuestions.length > 0) {
      quota = await consumeQuestionQuota({
        caller,
        planRef: planCheck.planRef,
        servedCount: validQuestions.length,
        action: "ai_generate_questions",
        subjectId: subject ? String(subject) : null,
        chapterId: chapter ? String(chapter) : null,
        topicId: topic ? String(topic) : null,
      });
      if (quota) {
        res.setHeader("X-Quota-Used", String(quota.usedQuestionsCount ?? quota.questionsUsed));
        res.setHeader(
          "X-Quota-Remaining",
          quota.questionsRemaining === null ? "unlimited" : String(quota.questionsRemaining),
        );
      }
    }

    res.json({
      questions: validQuestions,
      actualMcqCount: validQuestions.length,
      data: { questions: validQuestions },
      ...(quota ? { quota } : {}),
    });
  } catch (err: any) {
    if (err instanceof PlanAccessError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    req.log?.error?.({ err }, "Generate questions error");
    res.status(500).json({ error: err?.message || "Failed to generate questions" });
  }
});

// ── POST /questions/save (session backup, safe no-op for duplicates) ───────
router.post("/questions/save", requireAuth, async (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ── POST /test/submit (persist student test attempt) ────────────────────────
router.post("/test/submit", requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    const { studentName, board, standard, subject, score, totalQuestions, timestamp } = (req.body || {}) as {
      studentName?: string;
      board?: string;
      standard?: string;
      subject?: string;
      score?: number;
      totalQuestions?: number;
      timestamp?: string;
    };

    const resultId = await nextId("student_test_results");
    await firestore.collection("student_test_results").doc(String(resultId)).set({
      id: resultId,
      userId: caller?.userId ?? null,
      userEmail: caller?.email ?? null,
      studentName: studentName || caller?.name || "",
      board: board || "",
      standard: standard || "",
      subject: subject || "",
      score: Number(score || 0),
      totalQuestions: Number(totalQuestions || 0),
      submittedAt: timestamp || new Date().toISOString(),
      createdAt: nowTs(),
    });

    res.json({ ok: true, id: resultId });
  } catch (err: any) {
    req.log?.warn?.({ err }, "Test submit save warning");
    res.json({ ok: true });
  }
});

export default router;
