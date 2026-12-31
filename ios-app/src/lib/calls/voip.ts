import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';

const KEY = 'flarm-voip-token';

type VoipModule = {
  registerVoipToken: () => void;
  addEventListener: (event: string, handler: (value: unknown) => void) => void;
  removeEventListener: (event: string) => void;
};

function voip(): VoipModule | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-voip-push-notification').default as VoipModule;
  } catch {
    return null;
  }
}

export async function saveVoipToken(token: string): Promise<void> {
  await AsyncStorage.setItem(KEY, token);
  // The server moves the token to whoever is signed in on this phone now.
  await supabase.rpc('register_voip_token', { p_token: token, p_sandbox: __DEV__ });
}

export async function unregisterVoip(userId: string): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const token = await AsyncStorage.getItem(KEY);
  if (!token) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', `apns-voip:${token}`).eq('user_id', userId);
}

export function registerVoipPush(onIncoming: (payload: Record<string, unknown>) => void): () => void {
  const module = voip();
  if (!module) return () => {};
  const onRegister = (token: unknown) => {
    if (typeof token === 'string' && token.length > 0) saveVoipToken(token).catch(() => {});
  };
  const onNotification = (value: unknown) => {
    if (value && typeof value === 'object') onIncoming(value as Record<string, unknown>);
  };
  module.addEventListener('didLoadWithEvents', (events) => {
    if (!Array.isArray(events)) return;
    for (const event of events) {
      const row = event as { name?: string; data?: unknown };
      if (row.name === 'RNVoipPushRemoteNotificationsRegisteredEvent') onRegister(row.data);
      if (row.name === 'RNVoipPushRemoteNotificationReceivedEvent') onNotification(row.data);
    }
  });
  module.addEventListener('register', onRegister);
  module.addEventListener('notification', onNotification);
  // The native side only announces a token once per launch, so reuse the saved one.
  AsyncStorage.getItem(KEY).then(onRegister).catch(() => {});
  module.registerVoipToken();
  return () => {
    module.removeEventListener('register');
    module.removeEventListener('notification');
    module.removeEventListener('didLoadWithEvents');
  };
}
