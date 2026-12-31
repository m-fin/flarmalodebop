import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCall } from '@/chat/CallProvider';
import { CallVideo } from '@/components/CallVideo';
import { palette, useTheme } from '@/lib/theme';

export function CallOverlay() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const phase = call.snapshot.phase;
  if (phase === 'idle') {
    if (!call.missed && !call.note) return null;
    return (
      <View style={[styles.bannerWrap, { top: insets.top + 8 }]}>
        {call.missed ? (
          <Pressable onPress={call.clearMissed} style={[styles.banner, { backgroundColor: theme.card }]}>
            <Text style={[styles.bannerText, { color: theme.text }]}>{call.missed}</Text>
          </Pressable>
        ) : null}
        {call.note ? (
          <Pressable onPress={() => {}} style={[styles.banner, { backgroundColor: theme.card }]}>
            <Text style={[styles.bannerText, { color: theme.text }]}>{call.note}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const incoming = phase === 'incoming';
  const video = call.snapshot.kind === 'video';
  const status =
    phase === 'outgoing' ? 'Calling…'
    : phase === 'incoming' ? (video ? 'Incoming video call' : 'Incoming call')
    : phase === 'connecting' ? 'Connecting…'
    : phase === 'reconnecting' ? 'Reconnecting…'
    : phase === 'ended' ? endLabel(call.snapshot.endReason)
    : call.snapshot.usingRelay ? 'Connected through relay'
    : 'Connected';

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen">
      <View style={[styles.screen, { backgroundColor: palette.plumDeep, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        {video ? (
          <View style={styles.videoStage}>
            <CallVideo stream={call.remoteStream} />
            <View style={styles.localPip}>
              <CallVideo stream={call.localStream} mirror muted />
            </View>
          </View>
        ) : (
          <View style={styles.voiceStage}>
            <Text style={styles.avatar}>{call.snapshot.remoteName.slice(0, 1) || '♪'}</Text>
          </View>
        )}
        <Text style={styles.name}>{call.snapshot.remoteName}</Text>
        <Text style={styles.status}>{status}</Text>
        <View style={styles.controls}>
          {incoming ? (
            <>
              <Round label="Decline" color="#ff4d6d" onPress={() => void call.decline()} />
              <Round label="Accept" color={palette.mint} onPress={() => void call.accept()} />
            </>
          ) : (
            <>
              <Round label={call.snapshot.muted ? 'Unmute' : 'Mute'} color="#5b4a6a" onPress={() => call.setMuted(!call.snapshot.muted)} />
              <Round label={call.snapshot.speaker ? 'Earpiece' : 'Speaker'} color="#5b4a6a" onPress={() => call.setSpeaker(!call.snapshot.speaker)} />
              {video ? (
                <Round label={call.snapshot.cameraOff ? 'Camera on' : 'Camera off'} color="#5b4a6a" onPress={() => call.setCameraOff(!call.snapshot.cameraOff)} />
              ) : null}
              <Round label="End" color="#ff4d6d" onPress={call.hangup} />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

function Round({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={label} onPress={onPress} style={[styles.round, { backgroundColor: color }]}>
      <Text style={styles.roundText}>{label}</Text>
    </Pressable>
  );
}

function endLabel(reason: string | null): string {
  if (reason === 'declined') return 'Call declined';
  if (reason === 'missed') return 'Missed call';
  if (reason === 'busy') return 'Busy';
  if (reason === 'failed') return 'Call dropped';
  if (reason === 'permission') return 'Permission needed';
  return 'Call ended';
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center' },
  videoStage: { flex: 1, width: '100%' },
  localPip: { position: 'absolute', right: 16, top: 16, width: 110, height: 160, borderRadius: 16, overflow: 'hidden' },
  voiceStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatar: { fontSize: 72, color: palette.cream, fontFamily: 'Pacifico_400Regular' },
  name: { color: palette.cream, fontFamily: 'Fredoka_600SemiBold', fontSize: 28, marginTop: 12 },
  status: { color: '#d9c7e6', fontFamily: 'Fredoka_500Medium', fontSize: 16, marginTop: 6, marginBottom: 24 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, paddingHorizontal: 16 },
  round: { minWidth: 88, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  roundText: { color: '#fff', fontFamily: 'Fredoka_600SemiBold', fontSize: 14 },
  bannerWrap: { position: 'absolute', left: 16, right: 16, zIndex: 20, gap: 8 },
  banner: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  bannerText: { fontFamily: 'Fredoka_500Medium', fontSize: 14 },
});
