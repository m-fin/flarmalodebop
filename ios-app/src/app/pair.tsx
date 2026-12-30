import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/AuthProvider';
import { Background } from '@/components/Background';
import { formatPairCode, isPairCode, normalizePairCode, pairShareMessage } from '@/lib/pairing';
import { clearPendingPairCode, loadPendingPairCode, rememberPendingPairCode } from '@/lib/pendingPair';
import { hapticTap } from '@/lib/haptics';
import { palette, useTheme } from '@/lib/theme';

export default function PairScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session, me, other, pairCode, pairError, redeemPairCode, refreshPair, signOut, deleteAccount } = useAuth();
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    const incoming = typeof params.code === 'string' ? normalizePairCode(params.code) : '';
    const apply = (next: string) => {
      if (!live || !isPairCode(next)) return;
      if (pairCode && normalizePairCode(pairCode) === next) {
        setError('That is your own code. Share it with the other person.');
        return;
      }
      setCode(next);
      setError('');
    };
    if (isPairCode(incoming)) {
      void rememberPendingPairCode(incoming);
      apply(incoming);
      return () => {
        live = false;
      };
    }
    void loadPendingPairCode().then((pending) => {
      if (pending) apply(pending);
    });
    return () => {
      live = false;
    };
  }, [pairCode, params.code]);

  useEffect(() => {
    if (!session || other) return;
    const tick = () => {
      if (AppState.currentState === 'active') void refreshPair();
    };
    tick();
    const poll = setInterval(tick, 3000);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshPair();
    });
    return () => {
      clearInterval(poll);
      appState.remove();
    };
  }, [other, refreshPair, session]);

  if (!session || !me) return <Redirect href="/login" />;
  if (other) return <Redirect href="/chat" />;

  async function copyCode() {
    if (!pairCode) return;
    hapticTap();
    await Clipboard.setStringAsync(normalizePairCode(pairCode));
    setCopied(true);
  }

  async function shareCode() {
    if (!pairCode) return;
    hapticTap();
    await Share.share({ message: pairShareMessage(pairCode) });
  }

  async function connect() {
    if (busy) return;
    if (!isPairCode(code)) {
      setError('Enter the 6-character Flarmo code');
      return;
    }
    setBusy(true);
    setError('');
    hapticTap();
    const message = await redeemPairCode(code);
    setBusy(false);
    if (message) setError(message);
    else {
      await clearPendingPairCode();
      router.replace('/chat');
    }
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.bg }]}>
      <Background />
      <View style={[styles.card, { paddingTop: insets.top + 36, paddingBottom: insets.bottom + 24 }]}>
        <Text style={styles.logo}>Flarmo</Text>
        <Text style={[styles.title, { color: theme.text }]}>Just you and one other person</Text>
        <Text style={[styles.tag, { color: theme.muted }]}>
          Share your code with someone, or enter theirs, to start a private thread together.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy your Flarmo code"
          onPress={() => void copyCode()}
          style={[styles.codeCard, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          <Text style={[styles.codeLabel, { color: theme.muted }]}>{copied ? 'Copied' : 'Your code · tap to copy'}</Text>
          <Text selectable style={styles.code}>
            {pairCode ? formatPairCode(pairCode) : '······'}
          </Text>
        </Pressable>
        <TextInput
          value={code}
          onChangeText={(next) => {
            setCode(next);
            setError('');
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          placeholder="Their code"
          placeholderTextColor={theme.muted}
          maxLength={12}
          onSubmitEditing={() => void connect()}
          style={[styles.input, { color: theme.text, backgroundColor: theme.input, borderColor: theme.border }]}
        />
        <Pressable accessibilityRole="button" onPress={() => void connect()} disabled={busy} style={styles.button}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Pair</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => void shareCode()} style={styles.share}>
          <Text style={[styles.shareText, { color: theme.text }]}>Share invite link</Text>
        </Pressable>
        <Text style={styles.error} accessibilityRole="alert">
          {error || pairError || ''}
        </Text>
        <Text style={[styles.wait, { color: theme.muted }]}>Waiting for the other person to enter your code.</Text>
        <Pressable onPress={() => router.push('/privacy')} style={styles.signOut}>
          <Text style={[styles.signOutText, { color: theme.muted }]}>Privacy policy</Text>
        </Pressable>
        <Pressable onPress={() => void signOut()} style={styles.signOut}>
          <Text style={[styles.signOutText, { color: theme.muted }]}>Sign out</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            Alert.alert(
              'Delete your Flarmo account?',
              'This removes your account. This cannot be undone.',
              [
                { text: 'Keep account', style: 'cancel' },
                {
                  text: 'Delete account',
                  style: 'destructive',
                  onPress: () => {
                    deleteAccount().then((message) => {
                      if (!message) router.replace('/login');
                      else setError(message);
                    });
                  },
                },
              ],
            );
          }}
          style={styles.signOut}
        >
          <Text style={[styles.signOutText, { color: theme.muted }]}>Delete account</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { flex: 1, justifyContent: 'center', paddingHorizontal: 28 },
  logo: { fontFamily: 'Pacifico_400Regular', fontSize: 40, textAlign: 'center', color: palette.sun },
  title: { fontFamily: 'Fredoka_700Bold', fontSize: 22, textAlign: 'center', marginTop: 18 },
  tag: { textAlign: 'center', fontFamily: 'Fredoka_500Medium', fontSize: 16, marginTop: 8, marginBottom: 22 },
  codeCard: { borderRadius: 20, borderWidth: 2, paddingVertical: 16, alignItems: 'center', marginBottom: 16 },
  codeLabel: { fontFamily: 'Fredoka_500Medium', fontSize: 13, marginBottom: 4 },
  code: { fontFamily: 'Fredoka_700Bold', fontSize: 32, letterSpacing: 3, color: palette.sun },
  input: { borderWidth: 2, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 16, fontSize: 20, fontFamily: 'Fredoka_600SemiBold', textAlign: 'center', letterSpacing: 2 },
  button: { marginTop: 12, borderRadius: 18, backgroundColor: palette.pink, minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontFamily: 'Fredoka_700Bold', fontSize: 18 },
  share: { alignItems: 'center', marginTop: 12, padding: 8 },
  shareText: { fontFamily: 'Fredoka_600SemiBold', fontSize: 16 },
  error: { color: '#ffb4c4', textAlign: 'center', minHeight: 24, marginTop: 10, fontFamily: 'Fredoka_500Medium' },
  wait: { textAlign: 'center', fontFamily: 'Fredoka_500Medium', fontSize: 14, marginTop: 4 },
  signOut: { alignItems: 'center', marginTop: 8, padding: 12 },
  signOutText: { fontFamily: 'Fredoka_600SemiBold', fontSize: 15 },
});
