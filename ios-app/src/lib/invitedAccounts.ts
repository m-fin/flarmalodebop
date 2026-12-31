/** The two invited Flarmo accounts. Passwords stay with the person signing in. */
export const INVITED_ACCOUNTS = [
  { id: 'frog', label: 'Frog', email: 'frog@flarmalodebop.app' },
  { id: 'hailey', label: 'Hailey', email: 'hailey@flarmalodebop.app' },
] as const;

export type InvitedAccountId = (typeof INVITED_ACCOUNTS)[number]['id'];

export function normalizeInvitedEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function invitedAccountById(id: string) {
  return INVITED_ACCOUNTS.find((account) => account.id === id) ?? null;
}

export function isInvitedEmail(email: string): boolean {
  const normalized = normalizeInvitedEmail(email);
  return INVITED_ACCOUNTS.some((account) => account.email === normalized);
}
