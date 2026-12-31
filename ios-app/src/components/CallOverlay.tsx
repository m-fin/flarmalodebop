import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCall } from '@/chat/CallProvider';
import { CallVideo } from '@/components/CallVideo';
import { formatDuration } from '@/lib/calls/types';
import { palette, useTheme } from '@/lib/theme';

export function CallOverlay() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const phase = call.snapshot.phase;
  const open = phase !== 'idle';
  const [now, setNow] = useState(() => Date.now());
  const since = call.snapshot.connectedAt ?? null;
  useEffect(() => {
    if (open) Keyboard.dismiss();
  }, [open]);
  useEffect(() => {
    if (!since) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [since]);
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
          <Pressable accessibilityLabel={`${call.note}. Dismiss`} onPress={call.clearNote} style={[styles.banner, { backgroundColor: theme.card }]}>
            <Text style={[styles.bannerText, { color: theme.text }]}>{call.note}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const incoming = phase === 'incoming';
  const video = call.snapshot.kind === 'video';
  const status =
    phase === 'outgoing' ? (call.snapshot.ringing ? 'Ringing…' : 'Calling…')
    : phase === 'incoming' ? (video ? 'Incoming video call' : 'Incoming call')
    : phase === 'connecting' ? 'Connecting…'
    : phase === 'reconnecting' ? 'Reconnecting…'
    : phase === 'ended' ? endLabel(call.snapshot.endReason, call.snapshot.role === 'caller')
    : `${since ? formatDuration(now - since) : 'Connected'}${call.snapshot.weak ? ' · Weak connection' : ''}`;

  return (
    <Layer>
      <View style={[styles.screen, { backgroundColor: palette.plumDeep, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        {video ? (
          <View style={styles.videoStage}>
            {call.remoteStream ? (
              <>
                <CallVideo stream={call.remoteStream} />
                {call.snapshot.cameraOff ? null : (
                  <View style={styles.localPip}>
                    <CallVideo stream={call.localStream} mirror={call.snapshot.frontCamera !== false} muted front />
                  </View>
                )}
              </>
            ) : (
              <CallVideo stream={call.localStream} mirror={call.snapshot.frontCamera !== false} muted />
            )}
          </View>
        ) : (
          <View style={styles.voiceStage}>
            {Platform.OS === 'web' && call.remoteStream ? (
              <View style={{ width: 0, height: 0 }}><CallVideo stream={call.remoteStream} /></View>
            ) : null}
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
          ) : phase === 'ended' ? null : (
            <>
              <Round label={call.snapshot.muted ? 'Unmute' : 'Mute'} color="#5b4a6a" onPress={() => call.setMuted(!call.snapshot.muted)} />
              {Platform.OS === 'web' ? null : (
                <Round label={call.snapshot.speaker ? 'Speaker off' : 'Speaker'} color="#5b4a6a" onPress={() => call.setSpeaker(!call.snapshot.speaker)} />
              )}
              {video ? (
                <Round label={call.snapshot.cameraOff ? 'Camera on' : 'Camera off'} color="#5b4a6a" onPress={() => call.setCameraOff(!call.snapshot.cameraOff)} />
              ) : null}
              {video && Platform.OS !== 'web' && !call.snapshot.cameraOff ? (
                <Round label="Flip" color="#5b4a6a" onPress={call.flipCamera} />
              ) : null}
              <Round label="End" color="#ff4d6d" onPress={call.hangup} />
            </>
          )}
        </View>
      </View>
    </Layer>
  );
}

/** iOS refuses a second root modal while a sheet is open, so draw above every window layer. */
function Layer({ children }: { children: ReactNode }) {
  if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={() => {}}>{children}</Modal>;
}

function Round({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.round, { backgroundColor: color }]}>
      <Text style={styles.roundText}>{label}</Text>
    </Pressable>
  );
}

function endLabel(reason: string | null, caller: boolean): string {
  if (reason === 'missed' && caller) return 'No answer';
  if (reason === 'replaced') return 'Answered on another device';
  if (reason === 'declined') return 'Call declined';
  if (reason === 'missed') return 'Missed call';
  if (reason === 'busy') return 'Busy';
  if (reason === 'failed') return 'Call couldn’t connect';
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
