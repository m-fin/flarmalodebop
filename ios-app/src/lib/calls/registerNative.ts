import { Platform } from 'react-native';
import '@/lib/calls/fcm';

if (Platform.OS !== 'web') {
  try {
    // Native WebRTC must install browser-like globals before a call starts.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const webrtc = require('react-native-webrtc') as { registerGlobals?: () => void };
    webrtc.registerGlobals?.();
  } catch {
    // Expo Go cannot load the native module. A development or store build can.
  }
}
