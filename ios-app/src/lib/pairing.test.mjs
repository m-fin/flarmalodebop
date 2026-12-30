import assert from 'node:assert/strict';
import test from 'node:test';
import { displayNameFromApple, formatPairCode, isPairCode, normalizePairCode, pairCodeFromUrl, pairInviteUrl, pairRoom, pairShareMessage } from './pairing.ts';

test('pair rooms are stable and kind-specific', () => {
  assert.equal(pairRoom('b', 'a'), 'flarm:pair:a:b');
  assert.equal(pairRoom('a', 'b'), 'flarm:pair:a:b');
  assert.equal(pairRoom('a', 'b', 'calendar'), 'flarm:cal:a:b');
});

test('pair codes normalize look-alikes and spacing', () => {
  assert.equal(normalizePairCode('ab c-12'), 'ABCL2');
  assert.equal(normalizePairCode('G0OSE1'), 'GOOSEL');
  assert.equal(isPairCode('AB C12Z'), true);
  assert.equal(isPairCode('short'), false);
  assert.equal(formatPairCode('ABCDEF'), 'ABC DEF');
});

test('pair invite links carry a normalized code and ignore other routes', () => {
  assert.equal(pairCodeFromUrl('flarmo://pair?code=ab-c12z'), 'ABCL2Z');
  assert.equal(pairCodeFromUrl('flarmo://pair/G0OSE1'), 'GOOSEL');
  assert.equal(pairCodeFromUrl('flarmalodebop://pair?code=ab-c12z'), 'ABCL2Z');
  assert.equal(pairCodeFromUrl('app.flarmalodebop.ios://pair?code=ABCDEF'), 'ABCDEF');
  assert.equal(pairCodeFromUrl('app.flarmalodebop://pair?code=ABCDEF'), 'ABCDEF');
  assert.equal(pairCodeFromUrl('flarmo://preview'), null);
  assert.equal(pairCodeFromUrl('flarmo://pair?code=short'), null);
  assert.equal(pairCodeFromUrl('https://example.com/pair?code=ABCDEF'), null);
  assert.equal(pairInviteUrl('ab c12z'), 'flarmo://pair?code=ABCL2Z');
  assert.match(pairShareMessage('ABCDEF'), /ABC DEF/);
  assert.match(pairShareMessage('ABCDEF'), /flarmo:\/\/pair\?code=ABCDEF/);
});

test('Apple display names use the first-auth full name, then a real email local-part', () => {
  assert.equal(displayNameFromApple({ givenName: 'Hailey', familyName: 'Davis' }), 'Hailey Davis');
  assert.equal(displayNameFromApple({ givenName: 'Matthew', familyName: null }), 'Matthew');
  assert.equal(displayNameFromApple(null, 'mattjf67@gmail.com'), 'mattjf67');
  assert.equal(displayNameFromApple(null, 'hidden@privaterelay.appleid.com'), 'Friend');
  assert.equal(displayNameFromApple(null, null), 'Friend');
});
