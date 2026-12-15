import { Check, ChevronLeft, CircleAlert, Clock3, Info, LoaderCircle, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import type { Account, CliInfo, Provider } from './types';
import { ProviderBadge } from './ui';

interface Props {
  initialProvider: Provider | null;
  initialOwner?: string;
  clis: CliInfo[];
  platform: string;
  onClose: () => void;
  onAdded: (account: Account) => void;
}

type Phase = 'form' | 'busy' | 'done' | 'error';

const providerOrder: Provider[] = ['antigravity', 'kiro'];

export default function AddAccountWizard({ initialProvider, initialOwner = '', clis, platform, onClose, onAdded }: Props) {
  const [provider, setProvider] = useState<Provider>(initialProvider ?? 'antigravity');
  const [ownerName, setOwnerName] = useState(initialOwner);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [result, setResult] = useState<Account | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [canceling, setCanceling] = useState(false);
  const cancelRequested = useRef(false);
  const cli = clis.find((item) => item.provider === provider);
  const windows = platform === 'windows';

  useEffect(() => {
    if (phase !== 'busy') return;
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && phase !== 'busy') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onClose]);

  async function startLogin() {
    if (!cli?.available) return;
    cancelRequested.current = false;
    setCanceling(false);
    setError('');
    setPhase('busy');
    try {
      const account = await api.addAccount(provider, ownerName.trim() || 'Аккаунт');
      setResult(account);
      setPhase('done');
      onAdded(account);
    } catch (e) {
      if (cancelRequested.current) {
        setPhase('form');
        setCanceling(false);
        return;
      }
      setError(String(e));
      setPhase('error');
    }
  }

  async function cancelLogin() {
    cancelRequested.current = true;
    setCanceling(true);
    try {
      await api.cancelLogin();
    } catch {
      /* the login poll still ends on its own timeout */
    }
  }

  const heading = provider === 'antigravity' ? 'Antigravity' : 'Kiro';
  return (
    <div className="modal-layer" role="presentation">
      <div className="modal-scrim" onClick={() => phase !== 'busy' && onClose()} />
      <section className="modal wizard" role="dialog" aria-modal="true" aria-label="Добавление аккаунта">
        <header className="modal-head">
          <div>
            <span className="eyebrow">Новый аккаунт</span>
            <h2>{phase === 'done' ? 'Аккаунт добавлен' : phase === 'busy' ? 'Вход в браузере' : 'Добавить аккаунт в пул'}</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Закрыть мастер" onClick={onClose} disabled={phase === 'busy'}>
            <X size={20} />
          </button>
        </header>

        {phase === 'form' && (
          <div className="wizard-body">
            <p className="wizard-lead">Аккаунт добавляет сам владелец или родственник. Приложение не создаёт аккаунты, не просит пароль и не обходит капчу. Вход выполняет официальная программа провайдера.</p>

            <div className="field-label">Кому принадлежит аккаунт</div>
            <input className="text-input" value={ownerName} onChange={(e) => setOwnerName(e.target.value.slice(0, 48))} placeholder="Например: я, мама, папа, бабушка" maxLength={48} autoFocus />

            <div className="field-label">Провайдер</div>
            <div className="provider-picker">
              {providerOrder.map((item) => {
                const itemCli = clis.find((c) => c.provider === item);
                const active = provider === item;
                return (
                  <button type="button" key={item} className={`provider-choice ${active ? 'selected' : ''}`} onClick={() => setProvider(item)} aria-pressed={active}>
                    <ProviderBadge provider={item} size={42} />
                    <span className="provider-choice-text">
                      <strong>{item === 'antigravity' ? 'Google Antigravity' : 'Kiro (AWS)'}</strong>
                      <small>{item === 'antigravity' ? 'Официальный CLI agy, бета-переключение входа' : 'Официальный CLI kiro-cli, отдельный профиль на аккаунт'}</small>
                    </span>
                    <span className={`cli-dot ${itemCli?.available ? 'ok' : 'off'}`} title={itemCli?.available ? 'CLI найден' : 'CLI не найден'} />
                  </button>
                );
              })}
            </div>

            {cli && (
              <div className={`cli-note ${cli.available ? (cli.min_ok ? 'ok' : 'warn') : 'bad'}`}>
                {cli.available ? <Info size={18} /> : <CircleAlert size={18} />}
                <div>
                  <strong>{cli.name}{cli.version ? ` · версия ${cli.version}` : ''}</strong>
                  <p>{cli.hint}</p>
                </div>
              </div>
            )}

            <div className="wizard-info">
              {provider === 'antigravity' ? (
                <>
                  <p><strong>Что произойдёт.</strong> Откроется отдельное окно <code>agy</code>. Выберите в нём <strong>Google OAuth</strong> и войдите в браузере под нужным аккаунтом.</p>
                  <p>После входа мастер сам сохранит зашифрованный снимок входа. Прежний вход Antigravity будет возвращён на место. Работает в Windows-сборке.</p>
                  {!windows && <p className="warn-text">Сейчас открыт предпросмотр вне Windows: кнопка входа проверит CLI, но бета-вход Antigravity доступен только в Windows-приложении.</p>}
                </>
              ) : (
                <>
                  <p><strong>Что произойдёт.</strong> Запустится <code>kiro-cli login</code> в отдельном профиле. Kiro сам откроет браузер и предложит войти через Google, GitHub или AWS Builder ID.</p>
                  <p>Пароль в приложение не попадает. Сохраняется только сессия, которую CLI записал после вашего входа.</p>
                </>
              )}
            </div>

            <div className="wizard-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Отмена</button>
              <button type="button" className="btn btn-primary" disabled={!cli?.available} onClick={startLogin}>
                {provider === 'antigravity' ? 'Открыть вход Antigravity' : 'Войти через Kiro CLI'}
              </button>
            </div>
            {!cli?.available && <p className="form-hint">Установите CLI и нажмите «Проверить снова» в настройках или перезапустите приложение.</p>}
          </div>
        )}

        {phase === 'busy' && (
          <div className="wizard-body">
            <div className="busy-illustration"><LoaderCircle size={34} className="spin" /></div>
            <h3 className="busy-title">Ожидаем вход в аккаунт {heading}</h3>
            <p className="wizard-lead center">Окно входа уже открыто. Завершите вход сами — мастер продолжит автоматически.</p>
            <ol className="steps">
              {provider === 'antigravity' ? (
                <>
                  <li>В открывшемся чёрном окне <code>agy</code> выберите <strong>Google OAuth</strong> и нажмите Enter.</li>
                  <li>В браузере войдите в Google под нужным аккаунтом и разрешите вход.</li>
                  <li>Вернитесь в Mythos Pool. Мастер сам считает новый вход, закроет окно <code>agy</code> и зашифрует сессию.</li>
                </>
              ) : (
                <>
                  <li>В браузере выберите способ входа: Google, GitHub или AWS Builder ID.</li>
                  <li>Войдите сами и завершите подтверждение в браузере.</li>
                  <li>Вернитесь в Mythos Pool. Мастер сам проверит аккаунт, загрузит модели и остаток лимита.</li>
                </>
              )}
            </ol>
            <div className="busy-meta"><Clock3 size={15} /> Прошло {elapsed} с · ожидание до 5 минут</div>
            <div className="wizard-actions">
              <button type="button" className="btn btn-ghost" onClick={cancelLogin} disabled={canceling}>
                {canceling ? 'Отменяем…' : 'Отменить вход'}
              </button>
            </div>
            <p className="form-hint center">Пароль и код подтверждения вводятся только на сайте провайдера. Приложение их не видит.</p>
          </div>
        )}

        {phase === 'done' && result && (
          <div className="wizard-body">
            <div className="done-illustration"><Check size={34} /></div>
            <h3 className="busy-title">Готово: {result.owner_name}{result.email ? ` · ${result.email}` : ''}</h3>
            <p className="wizard-lead center">Вход сохранён локально в зашифрованном виде. Аккаунт добавлен в конец очереди приоритета.</p>
            <div className="done-grid">
              <div><small>Владелец</small><strong>{result.owner_name}</strong></div>
              <div><small>Почта</small><strong>{result.email ?? 'CLI не сообщил почту'}</strong></div>
              <div><small>Моделей получено</small><strong>{result.models.length}</strong></div>
              <div><small>Остаток лимита</small><strong>{result.quota.length ? 'загружен' : 'CLI пока не отдал данные'}</strong></div>
            </div>
            {result.models.length === 0 && (
              <div className="cli-note warn"><Info size={18} /><div><p>Вход выполнен, но список моделей пуст. Нажмите «Обновить» в списке аккаунтов или проверьте версию CLI.</p></div></div>
            )}
            <div className="security-strip"><ShieldCheck size={17} /><span>Токены хранятся только на этом компьютере. В сеть их отправляет лишь официальный CLI провайдера.</span></div>
            <div className="wizard-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>Готово</button>
            </div>
          </div>
        )}

        {phase === 'error' && (
          <div className="wizard-body">
            <div className="error-illustration"><CircleAlert size={32} /></div>
            <h3 className="busy-title">Вход не завершён</h3>
            <pre className="error-box" role="alert">{error}</pre>
            <p className="wizard-lead center">Проверьте установку CLI, интернет и окно браузера. Можно попробовать снова или вернуться назад.</p>
            <div className="wizard-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setPhase('form')}><ChevronLeft size={16} /> Назад</button>
              <button type="button" className="btn btn-primary" onClick={startLogin}>Попробовать снова</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
