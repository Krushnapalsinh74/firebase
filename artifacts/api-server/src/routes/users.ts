import { Router } from "express";
import { firestore, nextId, nowTs } from "@workspace/db";

const router = Router();

router.get("/user/profile", async (req, res) => {
  const email = req.query["email"] as string | undefined;
  if (!email) {
    res.status(400).json({ error: "email query param required" });
    return;
  }

  try {
    const usersSnap = await firestore
      .collection("users")
      .where("email", "==", email.toLowerCase().trim())
      .limit(1)
      .get();
      
    if (usersSnap.empty) {
      res.status(404).json({ error: "not found" });
      return;
    }
    
    // Convert doc to object (similar to docToObj)
    const doc = usersSnap.docs[0];
    const data = doc.data();
    
    res.json({
      id: doc.id,
      email: data.email,
      name: data.name,
      phone: data.phone || data.phoneNumber || null,
      boardId: data.boardId ?? null,
      boardName: data.boardName ?? null,
      standardId: data.standardId ?? null,
      standardName: data.standardName ?? null,
      preferredLanguage: data.preferredLanguage || "en",
      preferredLanguages: Array.isArray(data.preferredLanguages)
        ? data.preferredLanguages.map(String).filter(Boolean).slice(0, 2)
        : null,
      role: data.role,
    });
  } catch (err) {
    req.log.error({ err }, "Get user profile error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/user/profile", async (req, res) => {
  const { email, name, phone, preferredLanguage, preferredLanguages, boardId, boardName, standardId, standardName } = req.body ?? {};
  if (!email) {
    res.status(400).json({ error: "email is required" });
    return;
  }

  const normalizedLangs = Array.isArray(preferredLanguages)
    ? Array.from(new Set(preferredLanguages.map((l: unknown) => String(l ?? "").trim().toLowerCase()).filter(Boolean))).slice(0, 2)
    : null;

  try {
    const normalizedEmail = String(email).toLowerCase().trim();
    
    // Check if user already exists
    const usersSnap = await firestore
      .collection("users")
      .where("email", "==", normalizedEmail)
      .limit(1)
      .get();

    const now = nowTs();
    
    if (!usersSnap.empty) {
      // Update existing user
      const doc = usersSnap.docs[0];
      const updates: any = { updatedAt: now };
      const clearAcademic = Boolean(req.body?.clearBoardStandard);

      if (name != null) updates.name = String(name);
      if (phone != null && phone !== "") {
        updates.phone = String(phone).trim();
        updates.phoneNumber = String(phone).trim();
      }
      if (normalizedLangs && normalizedLangs.length > 0) {
        updates.preferredLanguages = normalizedLangs;
        updates.preferredLanguage = normalizedLangs[0];
      } else if (preferredLanguage != null && preferredLanguage !== "") {
        updates.preferredLanguage = String(preferredLanguage);
      }
      if (clearAcademic) {
        updates.boardId = null;
        updates.boardName = null;
        updates.standardId = null;
        updates.standardName = null;
      } else {
        if (boardId !== undefined) updates.boardId = boardId != null && boardId !== "" ? String(boardId) : null;
        if (boardName !== undefined) updates.boardName = boardName != null && boardName !== "" ? String(boardName) : null;
        if (standardId !== undefined) updates.standardId = standardId != null && standardId !== "" ? String(standardId) : null;
        if (standardName !== undefined) updates.standardName = standardName != null && standardName !== "" ? String(standardName) : null;
      }

      await doc.ref.update(updates);
    } else {
      // Create new user
      const userId = await nextId("users");
      const userData = {
        id: userId,
        email: normalizedEmail,
        name: name != null ? String(name) : "",
        phone: phone != null && phone !== "" ? String(phone).trim() : null,
        phoneNumber: phone != null && phone !== "" ? String(phone).trim() : null,
        preferredLanguage: normalizedLangs?.[0] || preferredLanguage || "en",
        ...(normalizedLangs && normalizedLangs.length > 0 ? { preferredLanguages: normalizedLangs } : {}),
        boardId: boardId != null ? String(boardId) : null,
        boardName: boardName != null ? String(boardName) : null,
        standardId: standardId != null ? String(standardId) : null,
        standardName: standardName != null ? String(standardName) : null,
        role: "student",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      
      await firestore.collection("users").doc(String(userId)).set(userData);
    }
    
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Save user profile error");
    // Mobile app silently fails and ignores this error anyway
    res.status(500).json({ error: "Internal server error" });
  }
});

export const usersRouter = router;
