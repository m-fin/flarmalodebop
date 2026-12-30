import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatPairCode } from '@/lib/pairing';
import { useTheme } from '@/lib/theme';
import type { Profile } from '@/lib/types';

type Props = {
  visible: boolean;
  me: Profile;
  partnerName?: string | null;
  pairCode?: string | null;
  soundOn: boolean;
  appearanceLabel: string;
  pushLabel: string;
  pushNote: string;
  pushBusy: boolean;
  sharePresence: boolean;
  onClose: () => void;
  onToggleSharePresence: () => void;
  onToggleSound: () => void;
  onCycleAppearance: () => void;
  onEnablePush: () => void;
  onPrivacy: () => void;
  onContact: () => void;
  onUnpair?: () => void;
  onReport?: () => void;
  onBlock?: () => void;
  onSignOut: () => void;
  onDeleteAccount?: () => void;
};

export function SettingsSheet(props: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={props.visible} transparent animationType="slide" onRequestClose={props.onClose}>
      <Pressable style={styles.backdrop} onPress={props.onClose}>
        <Pressable style={[styles.card, { backgroundColor: theme.sheet, paddingBottom: insets.bottom + 16 }]} onPress={() => {}}>
          <Text style={styles.title}>Settings</Text>
          <Text style={[styles.muted, { color: theme.muted }]}>
            Signed in as {props.me.display}
            {props.partnerName ? ` · paired with ${props.partnerName}` : ''}
          </Text>
          {props.pairCode ? (
            <Text selectable style={[styles.note, { color: theme.muted }]}>
              Your Flarmo code: {formatPairCode(props.pairCode)}
            </Text>
          ) : null}
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onEnablePush} disabled={props.pushBusy}>
            <Text style={[styles.rowText, { color: theme.text }]}>{props.pushBusy ? 'Checking…' : `🔔 ${props.pushLabel}`}</Text>
          </Pressable>
          {props.pushNote ? <Text style={[styles.note, { color: theme.muted }]}>{props.pushNote}</Text> : null}
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onToggleSound}>
            <Text style={[styles.rowText, { color: theme.text }]}>🎵 Bop & honk sounds: {props.soundOn ? 'on' : 'off'}</Text>
          </Pressable>
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onCycleAppearance}>
            <Text style={[styles.rowText, { color: theme.text }]}>🌗 Appearance: {props.appearanceLabel}</Text>
          </Pressable>
          <View style={[styles.row, styles.rowSplit, { backgroundColor: theme.card }]}>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowText, { color: theme.text }]}>Show when I'm online</Text>
              <Text style={[styles.note, { color: theme.muted, marginTop: 4, marginBottom: 0 }]}>
                When this is off, your partner won't see that you're online or when you were last active.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Show when I'm online"
              value={props.sharePresence}
              onValueChange={props.onToggleSharePresence}
              trackColor={{ false: '#5a4a6a', true: '#3ecf8e' }}
              thumbColor="#fff"
            />
          </View>
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onPrivacy}>
            <Text style={[styles.rowText, { color: theme.text }]}>Privacy policy</Text>
          </Pressable>
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onContact}>
            <Text style={[styles.rowText, { color: theme.text }]}>Contact support</Text>
          </Pressable>
          {props.onReport ? (
            <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onReport}>
              <Text style={[styles.rowText, { color: theme.text }]}>Report {props.partnerName || 'this person'}</Text>
            </Pressable>
          ) : null}
          {props.onBlock ? (
            <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onBlock}>
              <Text style={[styles.rowText, { color: theme.danger }]}>Block {props.partnerName || 'this person'}</Text>
            </Pressable>
          ) : null}
          {props.onUnpair ? (
            <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onUnpair}>
              <Text style={[styles.rowText, { color: theme.text }]}>Unpair and choose someone else</Text>
            </Pressable>
          ) : null}
          <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onSignOut}>
            <Text style={[styles.rowText, { color: theme.danger }]}>Sign out</Text>
          </Pressable>
          {props.onDeleteAccount ? (
            <Pressable style={[styles.row, { backgroundColor: theme.card }]} onPress={props.onDeleteAccount}>
              <Text style={[styles.rowText, { color: theme.danger }]}>Delete account</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={props.onClose} style={styles.close}>
            <Text style={[styles.rowText, { color: theme.muted }]}>Close</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,4,18,0.55)', justifyContent: 'flex-end' },
  card: { borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 18, paddingTop: 22 },
  title: { fontFamily: 'Pacifico_400Regular', fontSize: 28, color: '#ffc861' },
  muted: { fontFamily: 'Fredoka_500Medium', marginTop: 4, marginBottom: 14 },
  note: { fontFamily: 'Fredoka_400Regular', fontSize: 13, marginTop: -4, marginBottom: 8 },
  row: { borderRadius: 16, paddingHorizontal: 16, paddingVertical: 15, marginBottom: 8 },
  rowSplit: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowCopy: { flex: 1 },
  rowText: { fontFamily: 'Fredoka_500Medium', fontSize: 16 },
  close: { alignItems: 'center', paddingVertical: 12 },
});
