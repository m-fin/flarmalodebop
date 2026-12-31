import { Platform } from 'react-native';
import { AudioModule } from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import type { CallKind } from '@/lib/calls/types';

export const MIC_CALL_COPY =
  'Flarmo needs the microphone so you can talk on a voice or video call. Audio stays between you and the other person.';
export const CAMERA_CALL_COPY =
  'Flarmo needs the camera so the other person can see you on a video call.';
export const NOTIFY_CALL_COPY =
  'Flarmo needs notifications so an incoming call can ring when the app is in the background or closed.';

export async function ensureCallPermissions(kind: CallKind): Promise<{ ok: boolean; message: string }> {
  if (Platform.OS === 'web') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === 'video',
      });
      stream.getTracks().forEach((track) => track.stop());
      return { ok: true, message: '' };
    } catch {
      return {
        ok: false,
        message: kind === 'video'
          ? 'Allow the microphone and camera in the browser so this call can start.'
          : 'Allow the microphone in the browser so this call can start.',
      };
    }
  }

  const mic = await AudioModule.requestRecordingPermissionsAsync();
  if (!mic.granted) {
    return { ok: false, message: `${MIC_CALL_COPY} Turn it on in Settings if the prompt is gone.` };
  }
  if (kind === 'video') {
    const camera = await ImagePicker.requestCameraPermissionsAsync();
    if (!camera.granted) {
      return { ok: false, message: `${CAMERA_CALL_COPY} Turn it on in Settings if the prompt is gone.` };
    }
  }
  return { ok: true, message: '' };
}

export async function ensureCallNotifications(): Promise<{ ok: boolean; message: string }> {
  if (Platform.OS === 'web') return { ok: true, message: '' };
  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== 'granted') {
    const asked = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
    status = asked.status;
  }
  if (status !== 'granted') {
    return { ok: false, message: `${NOTIFY_CALL_COPY} Turn them on in Settings if the prompt is gone.` };
  }
  return { ok: true, message: '' };
}
