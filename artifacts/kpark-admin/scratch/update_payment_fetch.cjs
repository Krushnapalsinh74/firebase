const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/payment.tsx';
let content = fs.readFileSync(file, 'utf8');

const oldEffect = `  // 2. Fetch plans when subject changes
  useEffect(() => {
    if (!selectedSubjectId) return;
    setLoadingPlans(true);

    subscriptionApi
      .getPlans()
      .then((rawPlans: any) => {
        const allPlans: PlanItem[] = Array.isArray(rawPlans) ? rawPlans : rawPlans?.data ?? [];
        const filtered = allPlans.filter(
          (p) =>
            p.isActive !== false &&
            (String(p.subjectId) === String(selectedSubjectId) ||
              p.accessScope === 'all' ||
              !p.subjectId)
        );

        if (filtered.length > 0) {
          setPlans(filtered);
          setSelectedPlanId(filtered[0].id);
        } else {
          // Fallback subject-specific plans
          const selSub = subjects.find(
            (s) => String(s.id || (s as any)._id) === String(selectedSubjectId)
          );
          const subName = selSub ? selSub.name : 'Subject';
          const fallbackPlans: PlanItem[] = [
            {
              id: 9901,
              name: \`\${subName} — Complete Syllabus Pass\`,
              price: 299,
              questionLimit: 1000,
              accessScope: 'subject',
              durationDays: 365,
              subjectId: selectedSubjectId,
              description: \`Full access to all chapters, question bank, AI tutor explanations and mock tests for \${subName}.\`,
              isActive: true,
              discountPercent: 10,
              promoCode: 'STUDENT10',
            },
            {
              id: 9902,
              name: \`\${subName} — Pro Exam Booster\`,
              price: 499,
              questionLimit: 5000,
              accessScope: 'subject',
              durationDays: 365,
              subjectId: selectedSubjectId,
              description: \`High-yield question papers, simulated NTA test timer and priority AI assistance for \${subName}.\`,
              isActive: true,
              discountPercent: 20,
              promoCode: 'EXAMPRO',
            },
          ];
          setPlans(fallbackPlans);
          setSelectedPlanId(fallbackPlans[0].id);
        }
        setLoadingPlans(false);
      })
      .catch((err) => {
        console.warn('Failed to load plans from API', err);
        setLoadingPlans(false);
      });
  }, [selectedSubjectId, subjects]);`;

const newEffect = `  // 2. Fetch real plans directly from admin backend
  useEffect(() => {
    if (!selectedSubjectId) return;
    setLoadingPlans(true);

    const sId = encodeURIComponent(String(selectedSubjectId));
    fetch(\`https://kpark-edu.web.app/api/plans?subjectId=\${sId}\`)
      .then((res) => res.json())
      .then((json) => {
        const rawPlans: PlanItem[] = json?.data || (Array.isArray(json) ? json : []);
        if (rawPlans && rawPlans.length > 0) {
          setPlans(rawPlans);
          setSelectedPlanId(rawPlans[0].id);
        }
        setLoadingPlans(false);
      })
      .catch((err) => {
        console.warn('Failed to load real plans from API, falling back', err);
        subscriptionApi
          .getPlans()
          .then((raw: any) => {
            const arr = Array.isArray(raw) ? raw : raw?.data ?? [];
            if (arr.length > 0) {
              setPlans(arr);
              setSelectedPlanId(arr[0].id);
            }
            setLoadingPlans(false);
          })
          .catch(() => setLoadingPlans(false));
      });
  }, [selectedSubjectId, subjects]);`;

content = content.replace(oldEffect, newEffect);
fs.writeFileSync(file, content, 'utf8');
console.log('payment.tsx updated to fetch real plans directly!');

