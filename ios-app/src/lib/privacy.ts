export const PRIVACY_UPDATED = 'December 30, 2026';

export const PRIVACY_SECTIONS: { title: string; body: string }[] = [
  {
    title: 'Who we are',
    body: 'Flarmo is a private messenger for you and one other person. Matthew Finley operates it. It is not a social network and it does not show ads. Questions: open an issue on github.com/m-fin/flarmo.',
  },
  {
    title: 'Accounts and pairing',
    body: 'On iPhone you sign in with Apple. On Android you sign in with an email one-time code. Flarmo stores the sign-in identifier, a display name, and a short pair code on your profile. After you sign in, you pair with exactly one other person by sharing or entering a code, or by opening a Flarmo invite link. An invite link fills in the code; Flarmo does not pair until you tap Pair. An Android account can pair with an iPhone account. You can unpair and pair with someone else, block that person, or delete your account. Delete account is in Settings after you pair, and on the pair screen before you pair. Signing out or deleting the app removes the session from this device. Deleting your account removes your profile, unpairs you, and deletes the photos and voice notes you uploaded.',
  },
  {
    title: 'What the app stores',
    body: 'The messages you choose to send to your paired person (text, photos, voice notes, reactions, replies, and edits). It also stores a read pointer, a short “app is open” heartbeat and last-seen time (shown to your paired person only if “Show when I’m online” is on in Settings; that setting is on by default), a push token if you turn notifications on, and the shared calendar you save together: work shifts, days off, favorite restaurants, and restaurant meetup proposals. Draft text stays on this device until you send it. The app does not ask for contacts, location, or an advertising identifier, and it does not use an analytics or advertising SDK. It does not scan the local network or use Bluetooth.',
  },
  {
    title: 'Camera, photos, microphone, and calendar',
    body: 'The camera, photo library, and microphone are used only when you choose to send a picture or a voice note. Nothing is recorded in the background. Calendar access is used only when you tap to add a confirmed restaurant meetup. The app does not read the rest of your calendar.',
  },
  {
    title: 'Who can read a message',
    body: 'Only you and the one person you are paired with can read the thread. Someone who is not signed in, or who is not your pair, cannot. Messages are encrypted in transit (HTTPS) and stored by Supabase, which encrypts data at rest. They are not end-to-end encrypted. The person who operates the Supabase project can access the database.',
  },
  {
    title: 'How long it is kept',
    body: 'Messages stay until you unsend them, delete your account, or the database is deleted. Signing out removes the session from this device. Drafts stay on the device until you send, clear the composer, or delete the app.',
  },
  {
    title: 'Safety, blocking, and reports',
    body: 'You can unsend your own messages. Long-press a message from the other person to report it. Settings also has Report and Block. Blocking unpairs you and stops either of you from pairing again until you unblock. Reports are stored for the operator to review. Contact: open an issue on github.com/m-fin/flarmo.',
  },
  {
    title: 'Children',
    body: 'Flarmo is not directed at children under 13, and you should not make an account for a child.',
  },
];
