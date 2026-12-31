import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PRIVACY_SECTIONS, PRIVACY_UPDATED } from '@/lib/privacy';
import { palette, useTheme } from '@/lib/theme';

const ANDROID_ACCOUNTS =
  'On Android, the original two Flarmo accounts sign in with a name and password. The login provider holds the email address and password hash. ';

function sectionBody(section: { title: string; body: string }): string {
  if (Platform.OS !== 'android' || section.title !== 'Accounts and pairing') return section.body;
  return ANDROID_ACCOUNTS + section.body.replace('You sign in with Apple.', 'On iPhone you sign in with Apple.');
}

export default function PrivacyScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28, paddingHorizontal: 22 }}
    >
      <Text accessibilityRole="link" onPress={() => router.back()} style={styles.back}>
        ← Back
      </Text>
      <Text style={styles.title}>Privacy policy</Text>
      <Text style={[styles.meta, { color: theme.muted }]}>Effective {PRIVACY_UPDATED}</Text>
      {PRIVACY_SECTIONS.map((section) => (
        <View key={section.title}>
          <Text style={[styles.heading, { color: theme.text }]}>{section.title}</Text>
          <Text style={[styles.body, { color: theme.text }]}>{sectionBody(section)}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  back: { color: palette.sun, fontFamily: 'Fredoka_600SemiBold', fontSize: 16, marginBottom: 12 },
  title: { fontFamily: 'Pacifico_400Regular', fontSize: 34, color: palette.sun },
  meta: { fontFamily: 'Fredoka_500Medium', marginTop: 6, marginBottom: 8 },
  heading: { fontFamily: 'Fredoka_700Bold', fontSize: 18, marginTop: 18 },
  body: { fontFamily: 'Fredoka_400Regular', fontSize: 16, lineHeight: 23, marginTop: 6 },
});
