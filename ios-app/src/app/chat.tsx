import { Redirect } from 'expo-router';
import { useAuth } from '@/auth/AuthProvider';
import { LiveChat } from '@/chat/LiveChat';

export default function ChatScreen() {
  const { ready, session, me, other } = useAuth();
  if (!ready) return null;
  if (!session || !me) return <Redirect href="/login" />;
  if (!other) return <Redirect href="/pair" />;
  return <LiveChat me={me} other={other} />;
}
