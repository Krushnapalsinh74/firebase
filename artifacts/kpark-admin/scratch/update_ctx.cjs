const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/context/AppContext.tsx';
let content = fs.readFileSync(file, 'utf8');

if (!content.includes('unlockedSubjects')) {
  // 1. Add unlockedSubjects to AppState
  content = content.replace(
    /activePlanId:\s*string\s*\|\s*null;/,
    'activePlanId: string | null;\n  unlockedSubjects: (string | number)[];'
  );

  // 2. Add to AppContextValue
  content = content.replace(
    /setActivePlan:\s*\(planId:\s*string\)\s*=>\s*Promise<void>;/,
    'setActivePlan: (planId: string) => Promise<void>;\n  isSubjectUnlocked: (subjectId: string | number) => boolean;\n  unlockSubject: (subjectId: string | number) => Promise<void>;'
  );

  // 3. Add to KEYS
  content = content.replace(
    /activePlanId:\s*['"]@edu:activePlanId['"],/,
    "activePlanId: '@edu:activePlanId',\n  unlockedSubjects: '@edu:unlockedSubjects',"
  );

  // 4. Add to initial state
  content = content.replace(
    /activePlanId:\s*getInitialSyncString\(KEYS\.activePlanId,\s*null\),/,
    'activePlanId: getInitialSyncString(KEYS.activePlanId, null),\n      unlockedSubjects: getInitialSync(KEYS.unlockedSubjects, []),'
  );

  // 5. Add to AsyncStorage.multiGet
  content = content.replace(
    /activePlanId:\s*map\[KEYS\.activePlanId\]\s*\?\?\s*prev\.activePlanId,/,
    'activePlanId: map[KEYS.activePlanId] ?? prev.activePlanId,\n        unlockedSubjects: parse(map[KEYS.unlockedSubjects], prev.unlockedSubjects || []),'
  );

  // 6. Add functions before return
  const funcs = `
  const isSubjectUnlocked = (subjectId: string | number) => {
    if (subscriptionStatus?.hasActivePlan && (subscriptionStatus?.subscription as any)?.accessScope === 'all') {
      return true;
    }
    const sId = String(subjectId);
    const nId = Number(subjectId);
    return (state.unlockedSubjects || []).some(
      (u) => String(u) === sId || (Number(u) === nId && !Number.isNaN(nId))
    );
  };

  const unlockSubject = async (subjectId: string | number) => {
    const sId = String(subjectId);
    const current = state.unlockedSubjects || [];
    if (!current.map(String).includes(sId)) {
      const updated = [...current, subjectId];
      await AsyncStorage.setItem(KEYS.unlockedSubjects, JSON.stringify(updated));
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
        try { window.localStorage.setItem(KEYS.unlockedSubjects, JSON.stringify(updated)); } catch {}
      }
      setState(s => ({ ...s, unlockedSubjects: updated }));
    }
  };
`;

  content = content.replace(
    /const\s+isPremium\s*=/,
    funcs + '\n  const isPremium ='
  );

  // 7. Add to Provider value
  content = content.replace(
    /subscriptionStatus,\s*refreshSubscription,/,
    'subscriptionStatus, refreshSubscription, isSubjectUnlocked, unlockSubject,'
  );

  fs.writeFileSync(file, content, 'utf8');
  console.log('AppContext.tsx updated successfully!');
} else {
  console.log('unlockedSubjects already in AppContext.tsx');
}

