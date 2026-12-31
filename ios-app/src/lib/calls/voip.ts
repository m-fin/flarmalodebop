import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';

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

export async function saveVoipToken(userId: string, token: string): Promise<void> {
  const endpoint = `apns-voip:${token}`;
  await supabase.from('push_subscriptions').upsert(
    { endpoint, user_id: userId, sub: { type: 'apns-voip', token } },
    { onConflict: 'endpoint' },
  );
}

export function registerVoipPush(userId: string, onIncoming: (payload: Record<string, unknown>) => void): () => void {
  const module = voip();
  if (!module) return () => {};
  const onRegister = (token: unknown) => {
    if (typeof token === 'string' && token.length > 0) saveVoipToken(userId, token).catch(() => {});
  };
  const onNotification = (value: unknown) => {
    if (value && typeof value === 'object') onIncoming(value as Record<string, unknown>);
  };
  module.addEventListener('register', onRegister);
  module.addEventListener('notification', onNotification);
  module.addEventListener('didLoadWithEvents', (events) => {
    if (!Array.isArray(events)) return;
    for (const event of events) {
      const row = event as { name?: string; data?: unknown };
      if (row.name?.includes('Registered') && typeof row.data === 'string') onRegister(row.data);
      if (row.name?.includes('Notification') && row.data && typeof row.data === 'object') {
        onIncoming(row.data as Record<string, unknown>);
      }
    }
  });
  module.registerVoipToken();
  return () => {
    module.removeEventListener('register');
    module.removeEventListener('notification');
    module.removeEventListener('didLoadWithEvents');
  };
}
