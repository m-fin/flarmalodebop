import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';

type Props = {
  stream: MediaStream | null;
  mirror?: boolean;
  muted?: boolean;
  front?: boolean;
};

export function CallVideo({ stream, mirror, muted, front }: Props) {
  if (!stream) return <View style={{ flex: 1, backgroundColor: '#1c0c2e' }} />;
  if (Platform.OS === 'web') {
    return <WebVideo stream={stream} mirror={mirror} muted={muted} />;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { RTCView } = require('react-native-webrtc') as {
      RTCView: (props: { streamURL: string; style: object; objectFit: string; mirror?: boolean; zOrder?: number }) => ReactNode;
    };
    const url = (stream as MediaStream & { toURL?: () => string }).toURL?.();
    if (!url) return <View style={{ flex: 1, backgroundColor: '#1c0c2e' }} />;
    return <RTCView streamURL={url} style={{ flex: 1 }} objectFit="cover" mirror={mirror} zOrder={front ? 1 : 0} />;
  } catch {
    return <View style={{ flex: 1, backgroundColor: '#1c0c2e' }} />;
  }
}

function WebVideo({ stream, mirror, muted }: Props) {
  return (
    <video
      autoPlay
      playsInline
      muted={muted}
      ref={(node) => {
        if (node) node.srcObject = stream;
      }}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        transform: mirror ? 'scaleX(-1)' : undefined,
        backgroundColor: '#1c0c2e',
      }}
    />
  );
}
