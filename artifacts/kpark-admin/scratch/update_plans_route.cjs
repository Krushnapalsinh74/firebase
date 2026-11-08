const fs = require('fs');
const file = 'c:/Users/AE/firebase/artifacts/api-server/src/routes/plans.ts';
let content = fs.readFileSync(file, 'utf8');

const newGetPlans = `router.get("/plans", async (req, res) => {
  try {
    const { subjectId } = req.query as Record<string, string>;
    const snap = await firestore.collection("plans").get();
    let plans = snapshotToArr(snap);

    // If no plans exist yet in the database, seed standard admin plans so real plans are immediately available
    if (plans.length === 0) {
      const now = nowTs();
      const defaultAdminPlans = [
        {
          id: 1,
          name: "All-Subjects Full Access Pass",
          price: 999,
          questionLimit: 10000,
          accessScope: "all",
          durationDays: 365,
          subjectId: null,
          description: "Complete access to all subjects, chapters, questions and unlimited AI tutor assistance.",
          promoCode: "KPARK20",
          discountPercent: 20,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 2,
          name: "Single Subject Master Pass",
          price: 299,
          questionLimit: 2500,
          accessScope: "subject",
          durationDays: 365,
          subjectId: null,
          description: "Full chapter notes, exam question bank and practice quizzes for your chosen subject.",
          promoCode: "STUDENT10",
          discountPercent: 10,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 3,
          name: "Pro Exam Booster",
          price: 499,
          questionLimit: 5000,
          accessScope: "subject",
          durationDays: 180,
          subjectId: null,
          description: "High-yield mock exam papers, timer simulations, performance analytics & AI doubt solver.",
          promoCode: "EXAMPRO",
          discountPercent: 15,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ];

      for (const p of defaultAdminPlans) {
        await firestore.collection("plans").doc(String(p.id)).set(p);
      }
      plans = defaultAdminPlans;
    }

    if (subjectId) {
      const sId = String(subjectId);
      plans = plans.filter(
        (p: any) =>
          p.isActive !== false &&
          (p.accessScope === "all" ||
            !p.subjectId ||
            String(p.subjectId) === sId)
      );
    } else {
      plans = plans.filter((p: any) => p.isActive !== false);
    }

    plans.sort((a: any, b: any) => Number(a.price || 0) - Number(b.price || 0));

    res.json({ data: plans });
  } catch (err: any) {
    console.error("List plans error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});`;

content = content.replace(/router\.get\("\/plans"[\s\S]*?\}\);\s*router\.post/, newGetPlans + '\n\nrouter.post');
fs.writeFileSync(file, content, 'utf8');
console.log('Updated plans.ts with dynamic and real seeded plans!');

