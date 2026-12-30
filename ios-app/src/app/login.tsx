import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { Image } from 'expo-image';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Linking from 'expo-linking';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/AuthProvider';
import { Background } from '@/components/Background';
import { isEmailAddress, isEmailOtp, normalizeEmail, normalizeEmailOtp } from '@/lib/emailAuth';
import { pairCodeFromUrl } from '@/lib/pairing';
import { loadPendingPairCode, rememberPendingPairCode } from '@/lib/pendingPair';
import { palette, useTheme } from '@/lib/theme';

export default function LoginScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session, me, other, ready, pairError, appleAvailable, signInWithApple, requestEmailCode, verifyEmailCode, refreshPair, signOut } =
    useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingPair, setPendingPair] = useState(false);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const url = Linking.useLinkingURL();
  const useApple = appleAvailable && Platform.OS === 'ios';

  useEffect(() => {
    const fromUrl = url ? pairCodeFromUrl(url) : null;
    if (fromUrl) {
      void rememberPendingPairCode(fromUrl).then(() => setPendingPair(true));
      return;
    }
    void loadPendingPairCode().then((code) => setPendingPair(Boolean(code)));
  }, [url]);

  if (ready && session && other) return <Redirect href="/chat" />;
  if (ready && session && me && !other) return <Redirect href="/pair" />;

  async function submitApple() {
    if (busy) return;
    setBusy(true);
    setError('');
    const message = await signInWithApple();
    setBusy(false);
    if (message) setError(message);
  }

  async function sendCode() {
    if (busy) return;
    if (!isEmailAddress(email)) {
      setError('Enter a real email address.');
      return;
    }
    setBusy(true);
    setError('');
    const message = await requestEmailCode(email);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    setCodeSent(true);
  }

  async function submitCode() {
    if (busy) return;
    if (!isEmailOtp(otp)) {
      setError('Enter the code from your email.');
      return;
    }
    setBusy(true);
    setError('');
    const message = await verifyEmailCode(email, otp);
    setBusy(false);
    if (message) setError(message);
  }

  async function retryProfile() {
    if (busy) return;
    setBusy(true);
    setError('');
    await refreshPair();
    setBusy(false);
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.bg }]}>
      <Background />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.card, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <Image source={require('../../assets/icon.png')} style={styles.icon} accessibilityIgnoresInvertColors />
          <Text style={styles.logo}>Flarmo</Text>
          <Text style={[styles.tag, { color: theme.muted }]}>a private place for you and one other person ♪</Text>
          {useApple ? (
            <Text style={[styles.tip, { color: theme.muted }]}>Tip: Choose Share My Email so pairing stays easy.</Text>
          ) : (
            <Text style={[styles.tip, { color: theme.muted }]}>
              Sign in with email on this phone. After that you can pair with someone on iPhone using a Flarmo code.
            </Text>
          )}
          {pendingPair ? (
            <Text style={[styles.tip, { color: theme.muted }]}>A pair code is waiting. Sign in to use it.</Text>
          ) : null}
          {session && !me ? (
            <>
              <Text style={[styles.tag, { color: theme.muted }]}>Signed in. Flarmo could not load your profile yet.</Text>
              <Pressable accessibilityRole="button" onPress={() => void retryProfile()} disabled={busy} style={styles.retry}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.retryText}>Try again</Text>}
              </Pressable>
              <Pressable onPress={() => void signOut()} style={styles.retrySignOut}>
                <Text style={[styles.legal, { marginTop: 0 }]}>Sign out</Text>
              </Pressable>
            </>
          ) : useApple ? (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
              buttonStyle={theme.dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={18}
              style={[styles.apple, busy ? { opacity: 0.6 } : null]}
              onPress={() => void submitApple()}
            />
          ) : (
            <>
              <TextInput
                value={email}
                onChangeText={(next) => {
                  setEmail(next);
                  setError('');
                }}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                placeholder="email"
                placeholderTextColor={theme.muted}
                editable={!busy}
                onSubmitEditing={() => void (codeSent ? submitCode() : sendCode())}
                style={[styles.input, { color: theme.text, backgroundColor: theme.input, borderColor: theme.border }]}
              />
              {codeSent ? (
                <TextInput
                  value={otp}
                  onChangeText={(next) => {
                    setOtp(normalizeEmailOtp(next));
                    setError('');
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="one-time-code"
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  placeholder="code from email"
                  placeholderTextColor={theme.muted}
                  editable={!busy}
                  onSubmitEditing={() => void submitCode()}
                  style={[styles.input, { color: theme.text, backgroundColor: theme.input, borderColor: theme.border, marginTop: 10 }]}
                />
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => void (codeSent ? submitCode() : sendCode())}
                disabled={busy}
                style={styles.retry}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.retryText}>{codeSent ? 'Sign in' : 'Email me a code'}</Text>
                )}
              </Pressable>
              {codeSent ? (
                <Pressable
                  onPress={() => {
                    setCodeSent(false);
                    setOtp('');
                    setError('');
                    setEmail(normalizeEmail(email));
                  }}
                  style={styles.retrySignOut}
                >
                  <Text style={[styles.legal, { marginTop: 0 }]}>Use a different email</Text>
                </Pressable>
              ) : null}
            </>
          )}
          <Text style={styles.error} accessibilityRole="alert">
            {error || pairError || ''}
          </Text>
          <Text accessibilityRole="link" onPress={() => router.push('/privacy')} style={styles.legal}>
            Privacy policy
          </Text>
          <Text accessibilityRole="link" onPress={() => Linking.openURL('https://github.com/m-fin/flarmo/issues')} style={styles.legal}>
            Contact support
          </Text>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { flex: 1, justifyContent: 'center', paddingHorizontal: 28 },
  icon: { width: 96, height: 96, borderRadius: 24, alignSelf: 'center' },
  logo: { fontFamily: 'Pacifico_400Regular', fontSize: 48, textAlign: 'center', color: palette.sun, marginTop: 16 },
  tag: { textAlign: 'center', fontFamily: 'Fredoka_500Medium', fontSize: 16, marginBottom: 10, marginTop: 6 },
  tip: { textAlign: 'center', fontFamily: 'Fredoka_500Medium', fontSize: 14, marginBottom: 22, lineHeight: 20 },
  apple: { width: '100%', height: 54 },
  input: { borderWidth: 2, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 16, fontSize: 17, fontFamily: 'Fredoka_500Medium' },
  retry: { marginTop: 8, borderRadius: 18, backgroundColor: palette.pink, minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  retryText: { color: '#fff', fontFamily: 'Fredoka_700Bold', fontSize: 18 },
  retrySignOut: { alignItems: 'center', marginTop: 12, padding: 8 },
  error: { color: '#ffb4c4', textAlign: 'center', minHeight: 24, marginTop: 14, fontFamily: 'Fredoka_500Medium' },
  legal: { color: palette.sun, textAlign: 'center', marginTop: 12, fontFamily: 'Fredoka_600SemiBold', fontSize: 15 },
});
