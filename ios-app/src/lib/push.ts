import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { supabase } from '@/lib/supabase';

const ANDROID_CHANNEL = 'messages';
// expo-notifications re-exports AndroidImportance, but the value is the stable enum member HIGH.
const ANDROID_IMPORTANCE_HIGH = 6;

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: false,
      shouldShowList: false,
    }),
  });
}

export function projectId(): string | null {
  const id = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

function blockedMessage(): string {
  if (Platform.OS === 'android') return 'Turn them back on in Android Settings → Apps → Flarmo → Notifications.';
  return 'Turn them back on in iPhone Settings → Notifications → Flarmo.';
}

/** Android 13 will not show the permission prompt until a channel exists. */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
    name: 'Messages',
    importance: ANDROID_IMPORTANCE_HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#FF5E8A',
  });
}

export async function clearBadge(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.setBadgeCountAsync(0).catch(() => {});
}

export async function notificationStatus(): Promise<'granted' | 'denied' | 'undetermined' | 'web'> {
  if (Platform.OS === 'web') return 'web';
  const current = await Notifications.getPermissionsAsync();
  if (current.status === 'granted' || current.status === 'denied') return current.status;
  return 'undetermined';
}

/** Saves this device's Expo token in push_subscriptions. Web push rows stay untouched. */
export async function syncPushToken(userId: string, request: boolean): Promise<{ ok: boolean; message: string }> {
  if (Platform.OS === 'web') {
    return { ok: false, message: 'Notifications turn on in the phone app, or in the installed web app.' };
  }
  await ensureAndroidChannel();
  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== 'granted' && request) {
    const asked = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
    status = asked.status;
  }
  if (status !== 'granted') {
    return {
      ok: false,
      message: status === 'denied' ? blockedMessage() : 'Notifications stay off until you allow them.',
    };
  }
  const id = projectId();
  if (!id) {
    return {
      ok: false,
      message: 'Push isn’t linked to an Expo project yet. Run eas init in ios-app, then rebuild.',
    };
  }
  const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
  const { error } = await supabase.from('push_subscriptions').upsert(
    { endpoint: token, user_id: userId, sub: { type: 'expo', token } },
    { onConflict: 'endpoint' },
  );
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'You’ll get a ping when a new message lands while the app is closed.' };
}

export async function unregisterPush(userId: string): Promise<void> {
  if (Platform.OS === 'web') return;
  const id = projectId();
  if (!id) return;
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    await supabase.from('push_subscriptions').delete().eq('endpoint', token).eq('user_id', userId);
  } catch {
    // Signing out still proceeds if the token can't be read.
  }
}
