import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { supabase } from '@/lib/supabase';
import { setupSystemCalls, showIncomingSystemCall } from '@/lib/calls/systemCall';
import type { CallKind } from '@/lib/calls/types';

export const CALL_PUSH_TASK = 'FLARMO_CALL_PUSH';

function payloadFromTask(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== 'object') return null;
  const row = data as Record<string, unknown>;
  if (row.flarm === 'call') return row;
  const nested = row.data;
  if (nested && typeof nested === 'object' && (nested as { flarm?: unknown }).flarm === 'call') {
    return nested as Record<string, unknown>;
  }
  const notification = row.notification;
  if (notification && typeof notification === 'object') {
    const request = (notification as { request?: { content?: { data?: unknown } } }).request;
    const content = request?.content?.data;
    if (content && typeof content === 'object') return content as Record<string, unknown>;
  }
  return null;
}

if (Platform.OS === 'android') {
  TaskManager.defineTask(CALL_PUSH_TASK, async ({ data }) => {
    const payload = payloadFromTask(data);
    if (!payload) return;
    const callId = typeof payload.callId === 'string' ? payload.callId : typeof payload.uuid === 'string' ? payload.uuid : null;
    const callerName = typeof payload.callerName === 'string' ? payload.callerName : 'Flarmo';
    const kind: CallKind = payload.kind === 'video' ? 'video' : 'audio';
    if (!callId) return;
    await setupSystemCalls();
    showIncomingSystemCall(callId, callerName, kind);
  });
  void Notifications.registerTaskAsync(CALL_PUSH_TASK);
}

export async function saveFcmToken(userId: string, token: string): Promise<void> {
  const endpoint = `fcm:${token}`;
  await supabase.from('push_subscriptions').upsert(
    { endpoint, user_id: userId, sub: { type: 'fcm', token } },
    { onConflict: 'endpoint' },
  );
}

export async function registerFcmPush(userId: string): Promise<() => void> {
  if (Platform.OS !== 'android') return () => {};
  try {
    await Notifications.setNotificationChannelAsync('calls', {
      name: 'Flarmo calls',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
    });
    const current = await Notifications.getPermissionsAsync();
    if (current.status !== 'granted') {
      const asked = await Notifications.requestPermissionsAsync();
      if (asked.status !== 'granted') return () => {};
    }
    const device = await Notifications.getDevicePushTokenAsync();
    const token = typeof device.data === 'string' ? device.data : null;
    if (token) await saveFcmToken(userId, token);
    const sub = Notifications.addPushTokenListener((next) => {
      if (typeof next.data === 'string' && next.data.length > 0) {
        void saveFcmToken(userId, next.data);
      }
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}
