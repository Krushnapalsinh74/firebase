const fs = require('fs');

// 1. Patch subjects.tsx
const subjectsFile = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/subjects.tsx';
let sContent = fs.readFileSync(subjectsFile, 'utf8');

// A. In DesktopHome arguments: add mistakeQuestions
if (!sContent.includes('mistakeQuestions,')) {
  sContent = sContent.replace(
    'function DesktopHome({\n  isSubjectUnlocked,',
    'function DesktopHome({\n  isSubjectUnlocked,\n  mistakeQuestions,'
  );
} else if (!sContent.includes('mistakeQuestions?:')) {
  sContent = sContent.replace(
    'savedQuestions: SavedQuestion[];',
    'savedQuestions: SavedQuestion[];\n  mistakeQuestions?: import("@/context/AppContext").MistakeQuestion[];'
  );
  sContent = sContent.replace(
    'savedQuestions,\n}: {',
    'savedQuestions,\n  mistakeQuestions,\n}: {'
  );
}

// B. Mobile Header: add Mistake Notebook button
if (!sContent.includes('accessibilityLabel="Mistake notebook"')) {
  sContent = sContent.replace(
    `accessibilityLabel="Saved questions">
              <Ionicons name="bookmark-outline" size={19} color="#3D2D27" />
              {savedQuestions.length > 0 && <View style={styles.mobileHeaderBadge}><Text style={styles.mobileHeaderBadgeText}>{savedQuestions.length}</Text></View>}
            </Pressable>`,
    `accessibilityLabel="Saved questions">
              <Ionicons name="bookmark-outline" size={19} color="#3D2D27" />
              {savedQuestions.length > 0 && <View style={styles.mobileHeaderBadge}><Text style={styles.mobileHeaderBadgeText}>{savedQuestions.length}</Text></View>}
            </Pressable>
            <Pressable style={[styles.mobileHeaderAction, { backgroundColor: '#FEE2E2' }]} onPress={() => router.push('/mistakes' as any)} accessibilityLabel="Mistake notebook">
              <Ionicons name="alert-circle-outline" size={19} color="#DC2626" />
              {mistakeQuestions.length > 0 && <View style={[styles.mobileHeaderBadge, { backgroundColor: '#DC2626' }]}><Text style={styles.mobileHeaderBadgeText}>{mistakeQuestions.length}</Text></View>}
            </Pressable>`
  );
}

// C. Quick Study Tools: add Mistake Notebook card
if (!sContent.includes("title: 'Mistake Notebook'")) {
  sContent = sContent.replace(
    `title: 'Live Practice Test',
                    icon: 'trophy-outline',
                    color: '#F59E0B',
                    bg: '#FEF3C7',
                    route: '/test-config',
                  },`,
    `title: 'Live Practice Test',
                    icon: 'trophy-outline',
                    color: '#F59E0B',
                    bg: '#FEF3C7',
                    route: '/test-config',
                  },
                  {
                    title: 'Mistake Notebook',
                    icon: 'alert-circle-outline',
                    color: '#DC2626',
                    bg: '#FEE2E2',
                    route: '/mistakes',
                  },`
  );
}

fs.writeFileSync(subjectsFile, sContent, 'utf8');
console.log('Successfully patched subjects.tsx!');

// 2. Patch history.tsx
const historyFile = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/history.tsx';
let hContent = fs.readFileSync(historyFile, 'utf8');

if (!hContent.includes("router.push('/mistakes'")) {
  hContent = hContent.replace(
    `<Text style={styles.asideActionTitle}>Drill Mistakes</Text>`,
    `<Text style={styles.asideActionTitle}>Drill Mistakes</Text>`
  );

  hContent = hContent.replace(
    `<Pressable
                        style={styles.asideActionBtn}
                        onPress={handleDrillAllMistakes}
                      >`,
    `<Pressable
                        style={styles.asideActionBtn}
                        onPress={() => router.push('/mistakes' as any)}
                      >
                        <View style={[styles.asideActionIcon, { backgroundColor: '#FEE2E2' }]}>
                          <Ionicons name="book-outline" size={16} color="#DC2626" />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.asideActionTitle}>Mistake Notebook</Text>
                          <Text style={styles.asideActionSub}>{mistakeQuestions.length} to master</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={14} color="#A49186" />
                      </Pressable>

                      <Pressable
                        style={styles.asideActionBtn}
                        onPress={handleDrillAllMistakes}
                      >`
  );

  fs.writeFileSync(historyFile, hContent, 'utf8');
  console.log('Successfully patched history.tsx!');
}

// 3. Patch report-card.tsx
const reportCardFile = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/report-card.tsx';
let rContent = fs.readFileSync(reportCardFile, 'utf8');

if (!rContent.includes("router.push('/mistakes'")) {
  rContent = rContent.replace(
    `<Pressable style={styles.mistakeDrillBtn} onPress={startMistakeDrill}>
              <Text style={styles.mistakeDrillBtnText}>Drill Weak Areas</Text>
              <Ionicons name="arrow-forward" size={14} color="#FFF" />
            </Pressable>`,
    `<View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Pressable style={[styles.mistakeDrillBtn, { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DFD1C3' }]} onPress={() => router.push('/mistakes' as any)}>
                <Ionicons name="book-outline" size={14} color="#C85C3E" />
                <Text style={[styles.mistakeDrillBtnText, { color: '#C85C3E' }]}>Mistake Notebook</Text>
              </Pressable>
              <Pressable style={styles.mistakeDrillBtn} onPress={startMistakeDrill}>
                <Text style={styles.mistakeDrillBtnText}>Drill Weak Areas</Text>
                <Ionicons name="arrow-forward" size={14} color="#FFF" />
              </Pressable>
            </View>`
  );

  fs.writeFileSync(reportCardFile, rContent, 'utf8');
  console.log('Successfully patched report-card.tsx!');
}

