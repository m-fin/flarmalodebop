import assert from 'node:assert/strict';
import test from 'node:test';
import { formatLastSeen, partnerStatusLabel } from './presence.ts';

const now = new Date('2026-11-28T18:00:00-05:00');

test('formatLastSeen covers just now through older dates', () => {
  assert.equal(formatLastSeen(null, now), null);
  assert.equal(formatLastSeen('not a date', now), null);
  assert.equal(formatLastSeen(new Date(now.getTime() - 10 * 1000), now), 'Active just now');
  assert.equal(formatLastSeen(new Date(now.getTime() - 5 * 60 * 1000), now), 'Active 5m ago');
  assert.equal(formatLastSeen(new Date(now.getTime() - 1 * 60 * 1000), now), 'Active 1m ago');
  assert.equal(formatLastSeen(new Date(now.getTime() - 60 * 60 * 1000), now), 'Active 1h ago');
  assert.equal(formatLastSeen(new Date(now.getTime() - 3 * 60 * 60 * 1000), now), 'Active 3h ago');
  assert.equal(formatLastSeen(new Date(now.getTime() - 26 * 60 * 60 * 1000), now), 'Active yesterday');
  assert.equal(formatLastSeen(new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000), now), 'Active 3d ago');
  assert.match(formatLastSeen(new Date('2026-11-01T12:00:00-05:00'), now), /^Active Nov 1$/);
});

test('partnerStatusLabel prefers typing, then Online, then last seen, then hidden', () => {
  assert.deepEqual(partnerStatusLabel({ online: true, typing: true, lastSeen: now.toISOString(), now }), {
    kind: 'typing',
    text: 'typing…',
    showDot: true,
    online: true,
  });
  assert.deepEqual(partnerStatusLabel({ online: true, typing: false, lastSeen: now.toISOString(), now }), {
    kind: 'online',
    text: 'Online',
    showDot: true,
    online: true,
  });
  assert.deepEqual(
    partnerStatusLabel({ online: false, lastSeen: new Date(now.getTime() - 5 * 60 * 1000).toISOString(), now }),
    { kind: 'lastSeen', text: 'Active 5m ago', showDot: true, online: false },
  );
  assert.deepEqual(partnerStatusLabel({ online: false, lastSeen: null, now }), {
    kind: 'hidden',
    text: '',
    showDot: false,
    online: false,
  });
});
