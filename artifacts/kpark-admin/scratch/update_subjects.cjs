const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/subjects.tsx';
let content = fs.readFileSync(file, 'utf8');

// 1. Get isSubjectUnlocked from useApp() in SubjectsScreen
if (!content.includes('isSubjectUnlocked')) {
  content = content.replace(
    'savedQuestions,',
    'savedQuestions,\n    isSubjectUnlocked,'
  );

  // In DesktopHome props, pass isSubjectUnlocked
  content = content.replace(
    '<DesktopHome',
    '<DesktopHome\n        isSubjectUnlocked={isSubjectUnlocked}'
  );

  // In DesktopHome declaration
  content = content.replace(
    'function DesktopHome({',
    'function DesktopHome({\n  isSubjectUnlocked,'
  );

  content = content.replace(
    'savedQuestions,',
    'savedQuestions,\n  isSubjectUnlocked?: (id: any) => boolean;'
  );

  // Add Plans & Pricing button to mobile header
  content = content.replace(
    `<Pressable style={styles.mobileHeaderAction} onPress={() => router.push('/saved')}`,
    `<Pressable style={[styles.mobileHeaderAction, { backgroundColor: '#FFF5EE' }]} onPress={() => router.push('/payment')} accessibilityLabel="Plans & Pricing">
              <Ionicons name="card-outline" size={19} color="#C85C3E" />
            </Pressable>
            <Pressable style={styles.mobileHeaderAction} onPress={() => router.push('/saved')}`
  );

  // Add Plans & Pricing button to Desktop top navbar
  content = content.replace(
    `<Pressable
              style={({ hovered }: any) => [styles.desktopNavLink, hovered && styles.desktopNavLinkHovered]}
              onPress={() => router.push('/chat')}`,
    `<Pressable
              style={({ hovered }: any) => [styles.desktopNavLink, hovered && styles.desktopNavLinkHovered, { backgroundColor: '#FFF5EE', borderColor: '#F4D3C5', borderWidth: 1 }]}
              onPress={() => router.push('/payment')}
            >
              <Ionicons name="card-outline" size={17} color="#C85C3E" />
              <Text style={[styles.desktopNavLinkText, { color: '#C85C3E', fontWeight: '700' }]}>Plans & Pricing</Text>
            </Pressable>
            <Pressable
              style={({ hovered }: any) => [styles.desktopNavLink, hovered && styles.desktopNavLinkHovered]}
              onPress={() => router.push('/chat')}`
  );

  // Add lock badge and redirect in Desktop Bento Card
  content = content.replace(
    `<View style={styles.subjectBadgePill}>
                                <Text style={styles.subjectBadgePillText}>{standardName || 'Subject'}</Text>
                              </View>`,
    `{isSubjectUnlocked && (
                                <Pressable
                                  onPress={(e) => {
                                    e.stopPropagation();
                                    if (!isSubjectUnlocked(subject.id)) {
                                      router.push({ pathname: '/payment', params: { subjectId: subject.id } });
                                    }
                                  }}
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 4,
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 8,
                                    backgroundColor: isSubjectUnlocked(subject.id) ? '#ECFDF5' : '#FEF2F2',
                                    borderWidth: 1,
                                    borderColor: isSubjectUnlocked(subject.id) ? '#A7F3D0' : '#FECACA',
                                  }}
                                >
                                  <Ionicons
                                    name={isSubjectUnlocked(subject.id) ? 'unlock' : 'lock-closed'}
                                    size={11}
                                    color={isSubjectUnlocked(subject.id) ? '#059669' : '#DC2626'}
                                  />
                                  <Text
                                    style={{
                                      fontSize: 10,
                                      fontWeight: '700',
                                      color: isSubjectUnlocked(subject.id) ? '#059669' : '#DC2626',
                                    }}
                                  >
                                    {isSubjectUnlocked(subject.id) ? 'Unlocked' : 'Locked'}
                                  </Text>
                                </Pressable>
                              )}
                              <View style={styles.subjectBadgePill}>
                                <Text style={styles.subjectBadgePillText}>{standardName || 'Subject'}</Text>
                              </View>`
  );

  fs.writeFileSync(file, content, 'utf8');
  console.log('subjects.tsx updated with lock badges and plans link!');
} else {
  console.log('isSubjectUnlocked already present in subjects.tsx');
}

