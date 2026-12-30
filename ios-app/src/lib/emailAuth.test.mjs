import assert from 'node:assert/strict';
import test from 'node:test';
import { displayNameFromEmail, isEmailAddress, isEmailOtp, normalizeEmail, normalizeEmailOtp } from './emailAuth.ts';

test('email addresses normalize and reject junk', () => {
  assert.equal(normalizeEmail('  Frog@Example.COM '), 'frog@example.com');
  assert.equal(isEmailAddress('frog@example.com'), true);
  assert.equal(isEmailAddress('not-an-email'), false);
  assert.equal(isEmailAddress(''), false);
});

test('email OTP keeps 6 to 8 digits', () => {
  assert.equal(normalizeEmailOtp('12 34-56'), '123456');
  assert.equal(isEmailOtp('123456'), true);
  assert.equal(isEmailOtp('12345'), false);
  assert.equal(normalizeEmailOtp('123456789'), '12345678');
  assert.equal(isEmailOtp('12345678'), true);
});

test('email display names use the local part', () => {
  assert.equal(displayNameFromEmail('Hailey.Davis@example.com'), 'hailey.davis');
  assert.equal(displayNameFromEmail(''), 'Friend');
});
