// Same public project as the web app (v2/public/config.js).
// The publishable key is meant for clients. Row Level Security limits every
// table, realtime topic, and storage object to you and the one person you pair with.
export const SUPABASE_URL = 'https://bpovuwrgvfzdeihpnssv.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_CA5kH9bX_grdohd8BN7H7g_bWOdf24U';

export const BUCKET = 'media';

export const SUPPORT_URL = 'https://github.com/m-fin/flarmo/issues';
export const SUPPORT_LABEL = 'github.com/m-fin/flarmo';

export function avatarFor(_username: string | undefined, display: string): string {
  const initial = display.trim().slice(0, 1).toUpperCase();
  return initial || '♪';
}
