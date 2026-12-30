import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { displayNameFromEmail, isEmailAddress, isEmailOtp, normalizeEmail, normalizeEmailOtp } from '@/lib/emailAuth';
import { displayNameFromApple, isPairCode, normalizePairCode } from '@/lib/pairing';
import { secureStorage } from '@/lib/secureStorage';
import { supabase } from '@/lib/supabase';
import { asProfile, type Profile } from '@/lib/types';

const APPLE_USER_KEY = 'flarm-apple-user-id';
const APPLE_NAME_KEY = 'flarm-apple-display-name';

type PairStatus = { me: Profile; partner: Profile | null; pairCode: string };

type AuthValue = {
  ready: boolean;
  session: Session | null;
  me: Profile | null;
  other: Profile | null;
  pairCode: string | null;
  pairError: string | null;
  appleAvailable: boolean;
  signInWithApple: () => Promise<string | null>;
  requestEmailCode: (email: string) => Promise<string | null>;
  verifyEmailCode: (email: string, token: string) => Promise<string | null>;
  redeemPairCode: (code: string) => Promise<string | null>;
  unpair: () => Promise<string | null>;
  blockPartner: () => Promise<string | null>;
  reportContent: (reason: string, details?: string, messageId?: number | null) => Promise<string | null>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<string | null>;
  refreshPair: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

function randomNonce(length = 32): string {
  const bytes = Crypto.getRandomValues(new Uint8Array(length));
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function parsePairStatus(raw: unknown): PairStatus | string {
  if (!raw || typeof raw !== 'object') return 'Could not load your Flarmo profile.';
  const data = raw as { me?: Record<string, unknown>; partner?: Record<string, unknown> | null };
  if (!data.me) return 'Could not load your Flarmo profile.';
  const me = asProfile(data.me);
  const pairCode = String(data.me.pair_code ?? '');
  const partner = data.partner ? asProfile(data.partner) : null;
  return { me, partner, pairCode };
}

async function fetchPair(): Promise<PairStatus | string> {
  const { data, error } = await supabase.rpc('get_pair_status');
  if (error) return error.message;
  return parsePairStatus(data);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Profile | null>(null);
  const [other, setOther] = useState<Profile | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS === 'ios');

  const applyPair = useCallback((status: PairStatus) => {
    setMe(status.me);
    setOther(status.partner);
    setPairCode(status.pairCode || null);
    setPairError(null);
  }, []);

  const clearPair = useCallback(() => {
    setMe(null);
    setOther(null);
    setPairCode(null);
    setPairError(null);
  }, []);

  const applySession = useCallback(
    async (next: Session | null) => {
      setSession(next);
      if (!next) {
        clearPair();
        return;
      }
      if (next.access_token) await supabase.realtime.setAuth(next.access_token);
      const pair = await fetchPair();
      if (typeof pair === 'string') {
        // Keep the session. A paused project or a brief network miss should not
        // sign the person out of a private thread.
        setPairError(pair);
        return;
      }
      applyPair(pair);
    },
    [applyPair, clearPair],
  );

  useEffect(() => {
    let live = true;
    AppleAuthentication.isAvailableAsync()
      .then((ok) => {
        if (live) setAppleAvailable(ok);
      })
      .catch(() => {
        if (live) setAppleAvailable(false);
      });
    supabase.auth.getSession().then(async ({ data }) => {
      if (!live) return;
      const appleUser = await secureStorage.getItem(APPLE_USER_KEY);
      if (appleUser && Platform.OS === 'ios') {
        try {
          const state = await AppleAuthentication.getCredentialStateAsync(appleUser);
          if (state === AppleAuthentication.AppleAuthenticationCredentialState.REVOKED) {
            await supabase.auth.signOut();
            await applySession(null);
            if (live) setReady(true);
            return;
          }
        } catch {
          // Older devices or first run may throw; fall through to the saved session.
        }
      }
      await applySession(data.session);
      if (live) setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'TOKEN_REFRESHED' && next?.access_token) {
        supabase.realtime.setAuth(next.access_token).catch(() => {});
        setSession(next);
        return;
      }
      if (event === 'SIGNED_OUT') {
        setSession(null);
        clearPair();
      }
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.getSession().then(({ data }) => {
          if (data.session) void applySession(data.session);
        });
      }
    });
    return () => {
      live = false;
      sub.subscription.unsubscribe();
      appState.remove();
    };
  }, [applySession, clearPair]);

  const signInWithApple = useCallback(async () => {
    try {
      if (!appleAvailable) return 'Sign in with Apple is not available on this device.';
      const rawNonce = randomNonce();
      const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      });
      if (!credential.identityToken) return 'Apple did not return a sign-in token.';
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
        nonce: rawNonce,
      });
      if (error || !data.session) {
        return error?.message ?? 'Could not finish signing in with Apple.';
      }
      if (credential.user) await secureStorage.setItem(APPLE_USER_KEY, credential.user);
      const display = displayNameFromApple(credential.fullName, credential.email);
      if (credential.fullName?.givenName || credential.fullName?.familyName) {
        await secureStorage.setItem(APPLE_NAME_KEY, display);
        try { await supabase.rpc('set_my_display', { p_display: display }); } catch { /* profile may not exist yet */ }
        try {
          await supabase.auth.updateUser({
            data: { full_name: display, given_name: credential.fullName?.givenName, family_name: credential.fullName?.familyName },
          });
        } catch { /* metadata is best-effort */ }
      } else {
        const saved = await secureStorage.getItem(APPLE_NAME_KEY);
        if (saved) {
          try { await supabase.rpc('set_my_display', { p_display: saved }); } catch { /* profile may not exist yet */ }
        }
      }
      if (data.session.access_token) await supabase.realtime.setAuth(data.session.access_token);
      const pair = await fetchPair();
      setSession(data.session);
      if (typeof pair === 'string') {
        setPairError(pair);
        return pair;
      }
      applyPair(pair);
      return null;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED') return null;
      return err instanceof Error ? err.message : 'Could not sign in with Apple.';
    }
  }, [appleAvailable, applyPair]);

  const finishEmailSession = useCallback(
    async (session: Session, email: string) => {
      if (session.access_token) await supabase.realtime.setAuth(session.access_token);
      let pair = await fetchPair();
      if (typeof pair !== 'string' && pair.me.display === 'Friend') {
        const display = displayNameFromEmail(email);
        try {
          await supabase.rpc('set_my_display', { p_display: display });
        } catch {
          /* profile may not exist yet */
        }
        try {
          await supabase.auth.updateUser({ data: { full_name: display } });
        } catch {
          /* metadata is best-effort */
        }
        pair = await fetchPair();
      }
      setSession(session);
      if (typeof pair === 'string') {
        setPairError(pair);
        return pair;
      }
      applyPair(pair);
      return null;
    },
    [applyPair],
  );

  const requestEmailCode = useCallback(async (email: string) => {
    const normalized = normalizeEmail(email);
    if (!isEmailAddress(normalized)) return 'Enter a real email address.';
    const { error } = await supabase.auth.signInWithOtp({
      email: normalized,
      options: { shouldCreateUser: true },
    });
    if (error) return error.message;
    return null;
  }, []);

  const verifyEmailCode = useCallback(
    async (email: string, token: string) => {
      const normalized = normalizeEmail(email);
      const code = normalizeEmailOtp(token);
      if (!isEmailAddress(normalized)) return 'Enter a real email address.';
      if (!isEmailOtp(code)) return 'Enter the code from your email.';
      const { data, error } = await supabase.auth.verifyOtp({
        email: normalized,
        token: code,
        type: 'email',
      });
      if (error || !data.session) {
        return error?.message ?? 'That code did not work.';
      }
      return finishEmailSession(data.session, normalized);
    },
    [finishEmailSession],
  );

  const refreshPair = useCallback(async () => {
    if (!session) return;
    const pair = await fetchPair();
    if (typeof pair === 'string') {
      setPairError(pair);
      return;
    }
    applyPair(pair);
  }, [applyPair, session]);

  useEffect(() => {
    if (!session) return;
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void refreshPair();
    }, 8000);
    return () => clearInterval(poll);
  }, [refreshPair, session]);

  const redeemPairCode = useCallback(async (code: string) => {
    const normalized = normalizePairCode(code);
    if (!isPairCode(normalized)) return 'Enter the 6-character Flarmo code';
    const { data, error } = await supabase.rpc('redeem_pair_code', { p_code: normalized });
    if (error) return error.message;
    const pair = parsePairStatus(data);
    if (typeof pair === 'string') return pair;
    applyPair(pair);
    return null;
  }, [applyPair]);

  const unpair = useCallback(async () => {
    const { error } = await supabase.rpc('unpair');
    if (error) return error.message;
    await refreshPair();
    return null;
  }, [refreshPair]);

  const blockPartner = useCallback(async () => {
    const { error } = await supabase.rpc('block_partner');
    if (error) return error.message;
    await refreshPair();
    return null;
  }, [refreshPair]);

  const reportContent = useCallback(async (reason: string, details?: string, messageId?: number | null) => {
    const { error } = await supabase.rpc('report_content', {
      p_reason: reason,
      p_details: details ?? null,
      p_message_id: messageId ?? null,
    });
    if (error) return error.message;
    return null;
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    clearPair();
  }, [clearPair]);

  const deleteAccount = useCallback(async () => {
    const { error } = await supabase.rpc('delete_own_account');
    if (error) return error.message;
    await secureStorage.removeItem(APPLE_USER_KEY);
    await secureStorage.removeItem(APPLE_NAME_KEY);
    await supabase.auth.signOut();
    setSession(null);
    clearPair();
    return null;
  }, [clearPair]);

  const value = useMemo(
    () => ({
      ready,
      session,
      me,
      other,
      pairCode,
      pairError,
      appleAvailable,
      signInWithApple,
      requestEmailCode,
      verifyEmailCode,
      redeemPairCode,
      unpair,
      blockPartner,
      reportContent,
      signOut,
      deleteAccount,
      refreshPair,
    }),
    [ready, session, me, other, pairCode, pairError, appleAvailable, signInWithApple, requestEmailCode, verifyEmailCode, redeemPairCode, unpair, blockPartner, reportContent, signOut, deleteAccount, refreshPair],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider is missing');
  return value;
}
