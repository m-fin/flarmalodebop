import { Redirect } from 'expo-router';
import { useAuth } from '@/auth/AuthProvider';

export default function Index() {
  const { session, me, other } = useAuth();
  if (session && other) return <Redirect href="/chat" />;
  if (session && me) return <Redirect href="/pair" />;
  return <Redirect href="/login" />;
}
