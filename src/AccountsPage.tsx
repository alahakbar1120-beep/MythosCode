import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, Clock3, KeyRound, Pencil, Plus, Power, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import * as api from './api';
import type { Account, AppView, Provider } from './types';
import { formatRelative, formatUntil, statusInfo } from './pool';
import { ProviderBadge, QuotaMeter, Spinner, StatusPill } from './ui';

interface Props {
  view: AppView;
  preview: boolean;
  onAdd: (provider?: Provider, ownerName?: string) => void;
  onRelogin: (account: Account) => void;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
  goTask: () => void;
}

export default function AccountsPage({ view, preview, onAdd, onRelogin, onChanged, notify, goTask }: Props) {
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  async function refreshAll() {
    if (preview || refreshing) return;
    setRefreshing('all');
    try {
      await api.refreshAllAccounts();
      await onChanged();
      notify('Данные аккаунтов обновлены');
    } catch (e) {
      notify(String(e));
      await onChanged();
    } finally {
      setRefreshing(null);
    }
  }

  async function refreshOne(account: Account) {
    if (preview || refreshing) return;
    setRefreshing(account.id);
    try {
      const updated = await api.refreshAccount(account.id);
      await onChanged();
      if (updated.status === 'auth_error') notify('Нужно войти заново: ' + updated.status_detail);
      else notify(`Аккаунт ${updated.owner_name} обновлён`);
    } catch (e) {
      notify(String(e));
      await onChanged();
    } finally {
      setRefreshing(null);
    }
  }

  async function move(account: Account, direction: 'up' | 'down') {
    if (preview) return;
    try {
      await api.moveAccount(account.id, direction);
      await onChanged();
    } catch (e) {
      notify(String(e));
    }
  }

  async function toggle(account: Account) {
    if (preview) return;
    try {
      await api.setAccountEnabled(account.id, !account.enabled);
      await onChanged();
      notify(account.enabled ? 'Аккаунт поставлен на паузу' : 'Аккаунт снова в пуле');
    } catch (e) {
      notify(String(e));
    }
  }

  async function remove(account: Account) {
    if (preview) return;
    if (!window.confirm(`Удалить аккаунт ${account.owner_name} из пула? Сохранённый вход будет стёрт с этого компьютера. История задач останется.`)) return;
    setRemoving(account.id);
    try {
      await api.removeAccount(account.id);
      await onChanged();
      notify('Аккаунт удалён');
    } catch (e) {
      notify(String(e));
    } finally {
      setRemoving(null);
    }
  }

  const grouped: Record<Provider, Account[]> = { antigravity: [], kiro: [] };
  for (const account of view.accounts) {
    if (grouped[account.provider]) grouped[account.provider].push(account);
  }
  grouped.antigravity.sort((a, b) => a.priority - b.priority || a.created_at - b.created_at);
  grouped.kiro.sort((a, b) => a.priority - b.priority || a.created_at - b.created_at);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Локальный пул</span>
          <h1>Аккаунты</h1>
          <p>Реальные аккаунты Antigravity и Kiro. Вход хранится зашифрованно на этом компьютере. Приоритет задаёт порядок, в котором задачи берут аккаунты.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={refreshAll} disabled={preview || !view.accounts.length || !!refreshing}>
            {refreshing === 'all' ? <Spinner size={16} /> : <RefreshCw size={16} />} Обновить всё
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onAdd()} disabled={preview}>
            <Plus size={17} /> Добавить аккаунт
          </button>
        </div>
      </div>

      {preview && (
        <div className="notice notice-info">
          <ShieldCheck size={19} />
          <div><strong>Это предпросмотр интерфейса.</strong><p>Вход в аккаунты, хранение ключей Windows и запуск задач работают только в Windows-приложении Mythos Pool.</p></div>
        </div>
      )}

      <div className="cli-grid">
        {view.clis.length === 0 && preview && (
          <>
            <CliCard name="Google Antigravity" provider="antigravity" available={false} hint="В Windows-приложении здесь появится статус agy. Установка: https://antigravity.google/download/" version={null} minOk={false} />
            <CliCard name="Kiro CLI" provider="kiro" available={false} hint="В Windows-приложении здесь появится статус kiro-cli. Установка: https://kiro.dev/docs/cli/setup/" version={null} minOk={false} />
          </>
        )}
        {view.clis.map((cli) => (
          <CliCard key={cli.provider} name={cli.name} provider={cli.provider} available={cli.available} hint={cli.hint} version={cli.version} minOk={cli.min_ok} />
        ))}
      </div>

      {view.accounts.length === 0 ? (
        <section className="empty-pool">
          <div className="empty-art">
            <ProviderBadge provider="antigravity" size={56} />
            <ProviderBadge provider="kiro" size={56} />
          </div>
          <h2>Пока нет ни одного аккаунта</h2>
          <p>Добавьте первый аккаунт через официальный вход. Приложение не создаёт аккаунты само: войти должен владелец аккаунта.</p>
          <ol className="empty-steps">
            <li><span>1</span><div><strong>Установите CLI</strong><small>Antigravity CLI (<code>agy</code>) и/или Kiro CLI 3.x (<code>kiro-cli</code>). Ссылки — в карточках выше.</small></div></li>
            <li><span>2</span><div><strong>Нажмите «Добавить аккаунт»</strong><small>Выберите провайдера и владельца: я, мама, папа, бабушка или дедушка.</small></div></li>
            <li><span>3</span><div><strong>Войдите в браузере сами</strong><small>Мастер сохранит только сессию, которую CLI записал после входа. Пароль приложение не видит.</small></div></li>
          </ol>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => onAdd('antigravity')} disabled={preview}><Plus size={17} /> Добавить Antigravity</button>
            <button type="button" className="btn btn-secondary" onClick={() => onAdd('kiro')} disabled={preview}><Plus size={17} /> Добавить Kiro</button>
          </div>
          <p className="empty-foot">Без аккаунтов приложение уже работает: можно изучить интерфейс и настройки. Задачи станут доступны после первого входа.</p>
        </section>
      ) : (
        <>
          {(['antigravity', 'kiro'] as Provider[]).map((provider) => (
            <section className="account-section" key={provider}>
              <div className="section-head">
                <div className="section-title">
                  <ProviderBadge provider={provider} size={32} />
                  <div>
                    <h2>{provider === 'antigravity' ? 'Google Antigravity' : 'Kiro (AWS)'}</h2>
                    <p>{provider === 'antigravity' ? 'Один активный вход в системе. Задачи Antigravity выполняются по очереди.' : 'У каждого аккаунта отдельный профиль CLI. Аккаунты могут работать независимо.'}</p>
                  </div>
                </div>
                <span className="count-chip">{grouped[provider].length} акк.</span>
              </div>
              {grouped[provider].length === 0 ? (
                <button type="button" className="add-inline" onClick={() => onAdd(provider)} disabled={preview}>
                  <Plus size={17} /> Добавить аккаунт {provider === 'antigravity' ? 'Antigravity' : 'Kiro'}
                </button>
              ) : (
                <div className="account-list">
                  {grouped[provider].map((account, index) => {
                    const status = statusInfo(account, now);
                    const list = grouped[provider];
                    const groups = [...new Set(account.quota.map((q) => q.group))];
                    return (
                      <article className={`account-card status-border-${status.key}`} key={account.id}>
                        <div className="account-main">
                          <div className="account-head">
                            <ProviderBadge provider={account.provider} size={40} />
                            <div className="account-identity">
                              <div className="account-name-row">
                                <h3>{account.owner_name}</h3>
                                <span className="priority-chip" title="Приоритет в пуле">#{account.priority}</span>
                              </div>
                              <p className="account-email">{account.email ?? 'Почта не указана CLI'}</p>
                            </div>
                            <StatusPill account={account} now={now} />
                          </div>

                          <div className="account-status-line">
                            <span className={`status-dot-ui dot-${status.key}`} />
                            <span>{status.detail}</span>
                          </div>

                          <div className="account-meta-row">
                            <span title="Последнее использование"><Clock3 size={14} /> {formatRelative(account.last_used_at, now)}</span>
                            <span><KeyRound size={14} /> Вход сохранён шифрованно</span>
                            {account.cli_version && <span className="mono-dim">CLI {account.cli_version}</span>}
                          </div>

                          {account.quota.length > 0 ? (
                            <div className="quota-grid">
                              {groups.map((group) => (
                                <div className="quota-group" key={group}>
                                  {groups.length > 1 && <div className="quota-group-label">{group}</div>}
                                  {account.quota.filter((q) => q.group === group).map((q, qi) => (
                                    <QuotaMeter key={`${q.label}-${qi}`} percent={q.remaining_percent} label={q.label} text={q.remaining_text} reset={q.resets_at && q.resets_at > now ? formatUntil(q.resets_at) : null} />
                                  ))}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="quota-empty">
                              <CircleAlert size={15} /> Остаток лимита не получен. Нажмите «Обновить» — CLI мог не отдать данные или вход устарел.
                            </div>
                          )}

                          {account.models.length > 0 && (
                            <details className="model-details">
                              <summary>Модели этого аккаунта: {account.models.length}</summary>
                              <div className="model-chips">
                                {account.models.map((model) => (
                                  <span className="model-chip" key={model.id} title={model.id}>{model.label || model.id}</span>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>

                        <footer className="account-actions">
                          <div className="priority-actions">
                            <button type="button" className="icon-btn small" title="Выше в приоритете" aria-label="Поднять приоритет" disabled={preview || index === 0} onClick={() => move(account, 'up')}><ArrowUp size={16} /></button>
                            <button type="button" className="icon-btn small" title="Ниже в приоритете" aria-label="Опустить приоритет" disabled={preview || index === list.length - 1} onClick={() => move(account, 'down')}><ArrowDown size={16} /></button>
                          </div>
                          <div className="account-actions-right">
                            {(account.status === 'auth_error' || account.status === 'error') && (
                              <button type="button" className="btn btn-small btn-warn" disabled={preview} onClick={() => onRelogin(account)} title="Удалить сохранённый вход и пройти вход заново. История задач останется.">
                                <Pencil size={14} /> Войти заново
                              </button>
                            )}
                            <button type="button" className="btn btn-small btn-ghost" disabled={preview || !!refreshing} onClick={() => refreshOne(account)}>
                              {refreshing === account.id ? <Spinner size={14} /> : <RefreshCw size={14} />} Обновить
                            </button>
                            <button type="button" className="btn btn-small btn-ghost" disabled={preview} onClick={() => toggle(account)} title={account.enabled ? 'Временно исключить из пула' : 'Вернуть в пул'}>
                              <Power size={14} /> {account.enabled ? 'Пауза' : 'Включить'}
                            </button>
                            <button type="button" className="icon-btn small danger" title="Удалить аккаунт" aria-label="Удалить аккаунт" disabled={preview || removing === account.id} onClick={() => remove(account)}>
                              {removing === account.id ? <Spinner size={15} /> : <Trash2 size={15} />}
                            </button>
                          </div>
                        </footer>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
          <div className="accounts-foot">
            <ShieldCheck size={17} />
            <p>Никаких автоматических регистраций, обхода капчи или подделки отпечатков. Приложение только хранит входы, которые вы выполнили сами, и переключает реальные аккаунты.</p>
            <button type="button" className="btn btn-secondary" onClick={goTask}>Перейти к задаче</button>
          </div>
        </>
      )}
    </div>
  );
}

function CliCard({ name, provider, available, hint, version, minOk }: { name: string; provider: Provider; available: boolean; hint: string; version: string | null; minOk: boolean }) {
  const good = available && minOk;
  return (
    <div className={`cli-card ${good ? 'cli-ok' : available ? 'cli-warn' : 'cli-bad'}`}>
      <ProviderBadge provider={provider} size={34} />
      <div className="cli-card-text">
        <div className="cli-card-head">
          <strong>{name}</strong>
          <span className={`cli-state ${good ? 'ok' : available ? 'warn' : 'bad'}`}>{good ? <CheckCircle2 size={13} /> : <X size={13} />}{version ? ` ${version}` : available ? ' найден' : ' не найден'}</span>
        </div>
        <p>{hint}</p>
      </div>
    </div>
  );
}
