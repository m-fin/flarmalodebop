import assert from 'node:assert/strict';
import test from 'node:test';
import { invitedAccountById, isInvitedEmail, normalizeInvitedEmail } from './invitedAccounts.ts';

test('invited emails normalize and stay limited to the two accounts', () => {
  assert.equal(normalizeInvitedEmail('  Frog@Flarmalodebop.app '), 'frog@flarmalodebop.app');
  assert.equal(isInvitedEmail('hailey@flarmalodebop.app'), true);
  assert.equal(isInvitedEmail('someone@example.com'), false);
  assert.equal(invitedAccountById('frog')?.email, 'frog@flarmalodebop.app');
  assert.equal(invitedAccountById('other'), null);
});
