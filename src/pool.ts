import type { Account, PoolModel, Provider } from './types';

export function providerName(provider: Provider | string): string {
  return provider === 'kiro' ? 'Kiro' : 'Antigravity';
}

export function providerShort(provider: Provider | string): string {
  return provider === 'kiro' ? 'K' : 'A';
}

export function formatRelative(ms: number | null, now = Date.now()): string {
  if (!ms) return 'ещё не использовался';
  const diff = Math.max(0, now - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return 'только что';
  if (diff < hour) return `${Math.floor(diff / minute)} мин назад`;
  if (diff < day) return `${Math.floor(diff / hour)} ч назад`;
  if (diff < 2 * day) return 'вчера';
  return new Date(ms).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatUntil(ms: number | null): string {
  if (!ms) return 'срок не указан';
  return new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export type StatusKey = 'active' | 'cooldown' | 'auth' | 'error' | 'paused';

export function statusInfo(account: Account, now = Date.now()): { key: StatusKey; label: string; detail: string } {
  if (!account.enabled) return { key: 'paused', label: 'На паузе', detail: account.status_detail || 'Аккаунт выключен владельцем.' };
  if (account.status === 'cooldown') {
    if (account.cooldown_until && account.cooldown_until <= now) {
      return { key: 'active', label: 'Активен', detail: 'Пауза закончилась. Аккаунт снова доступен.' };
    }
    return { key: 'cooldown', label: `Лимит до ${formatUntil(account.cooldown_until)}`, detail: account.status_detail || 'Аккаунт временно исключён из пула.' };
  }
  if (account.status === 'auth_error') return { key: 'auth', label: 'Нужен вход', detail: account.status_detail || 'Войдите в аккаунт заново.' };
  if (account.status === 'error') return { key: 'error', label: 'Ошибка', detail: account.status_detail || 'CLI завершился с ошибкой.' };
  return { key: 'active', label: 'Активен', detail: account.status_detail || 'Готов к работе.' };
}

export function modelPool(accounts: Account[], provider?: Provider, now = Date.now()): PoolModel[] {
  const map = new Map<string, PoolModel>();
  for (const account of accounts) {
    if (!account.enabled) continue;
    if (provider && account.provider !== provider) continue;
    const cooling = account.status === 'cooldown' && !!account.cooldown_until && account.cooldown_until > now;
    const ready = account.status === 'active' || (account.status === 'cooldown' && !cooling);
    for (const model of account.models) {
      const existing = map.get(model.id) ?? { id: model.id, label: model.label, providers: [], ready: 0, total: 0 };
      if (!existing.providers.includes(account.provider)) existing.providers.push(account.provider);
      existing.total += 1;
      if (ready) existing.ready += 1;
      if (!existing.label || existing.label === existing.id) existing.label = model.label;
      map.set(model.id, existing);
    }
  }
  return [...map.values()].sort((a, b) => b.ready - a.ready || a.label.localeCompare(b.label));
}

export function accountsForModel(accounts: Account[], provider: Provider, model: string, now = Date.now()): Account[] {
  return accounts
    .filter((a) => a.enabled && a.provider === provider && a.models.some((m) => m.id === model))
    .filter((a) => (a.status === 'active') || (a.status === 'cooldown' && !!a.cooldown_until && a.cooldown_until <= now))
    .sort((a, b) => a.priority - b.priority);
}

export function kindLabel(kind: string): string {
  if (kind === 'rate_limit') return 'временное ограничение';
  if (kind === 'quota') return 'лимит исчерпан';
  if (kind === 'auth') return 'ошибка входа';
  return 'ошибка выполнения';
}

export function taskStatusLabel(status: string): string {
  if (status === 'completed') return 'Готово';
  if (status === 'running') return 'Выполняется';
  if (status === 'paused') return 'Пауза';
  return 'Ошибка';
}
