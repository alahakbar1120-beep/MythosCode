import test from 'node:test';
import assert from 'node:assert/strict';
import { modelPool, statusInfo, accountsForModel, formatRelative, kindLabel } from '../src/pool.ts';

const NOW = 1_700_000_000_000;

function account(overrides = {}) {
  return {
    id: 'a', provider: 'kiro', owner_name: 'Я', email: 'me@example.com', status: 'active', status_detail: '',
    cooldown_until: null, last_used_at: null, quota: [], quota_updated_at: null, created_at: 1,
    enabled: true, priority: 1, cli_version: null,
    models: [{ id: 'm1', label: 'Model 1' }],
    ...overrides,
  };
}

test('status shows cooldown until reset and activates after it', () => {
  const accountInCooldown = account({ status: 'cooldown', cooldown_until: NOW + 60_000, status_detail: 'Лимит' });
  assert.equal(statusInfo(accountInCooldown, NOW).key, 'cooldown');
  assert.equal(statusInfo({ ...accountInCooldown, cooldown_until: NOW - 1 }, NOW).key, 'active');
  assert.equal(statusInfo(account({ enabled: false }), NOW).key, 'paused');
  assert.equal(statusInfo(account({ status: 'auth_error' }), NOW).key, 'auth');
});

test('model pool counts only ready accounts and merges providers', () => {
  const accounts = [
    account({ id: 'a', priority: 1 }),
    account({ id: 'b', priority: 2, provider: 'antigravity' }),
    account({ id: 'c', priority: 3, status: 'cooldown', cooldown_until: NOW + 10_000, models: [{ id: 'm1', label: 'Model 1' }, { id: 'm2', label: 'Model 2' }] }),
    account({ id: 'd', priority: 4, enabled: false }),
  ];
  const pool = modelPool(accounts, 'kiro', NOW);
  assert.equal(pool.length, 2);
  assert.equal(pool[0].id, 'm1');
  assert.equal(pool[0].ready, 1);
  assert.equal(pool[0].total, 2);
});

test('pinned account list contains only accounts with the model and available status', () => {
  const accounts = [
    account({ id: 'a', priority: 2 }),
    account({ id: 'b', priority: 1 }),
    account({ id: 'c', status: 'cooldown', cooldown_until: NOW + 1000 }),
    account({ id: 'd', status: 'auth_error' }),
  ];
  const ready = accountsForModel(accounts, 'kiro', 'm1', NOW);
  assert.deepEqual(ready.map((a) => a.id), ['b', 'a']);
  assert.equal(accountsForModel(accounts, 'kiro', 'missing', NOW).length, 0);
});

test('relative formatting and error labels are readable', () => {
  assert.equal(formatRelative(NOW - 30_000, NOW), 'только что');
  assert.equal(formatRelative(NOW - 5 * 60_000, NOW), '5 мин назад');
  assert.equal(formatRelative(null, NOW), 'ещё не использовался');
  assert.equal(kindLabel('quota'), 'лимит исчерпан');
});
