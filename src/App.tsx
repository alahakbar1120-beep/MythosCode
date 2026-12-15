import { CircleAlert, Layers3, Settings2, ShieldCheck, SquareTerminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api';
import AccountsPage from './AccountsPage';
import AddAccountWizard from './AddAccountWizard';
import SettingsPage from './SettingsPage';
import TaskPage from './TaskPage';
import type { Account, AppView, Provider, Settings } from './types';
import { Mark, Spinner } from './ui';

type Page = 'accounts' | 'task' | 'settings';

const defaultSettings: Settings = {
  theme: 'mythos', tone: 'dark', reduce_motion: false, allow_tools: true, kiro_path: 'kiro-cli', agy_path: 'agy',
};

const previewView: AppView = {
  accounts: [], tasks: [], settings: defaultSettings, clis: [], vault_error: null, platform: 'web',
};

export default function App() {
  const [view, setView] = useState<AppView | null>(api.native ? null : previewView);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(api.native);
  const [page, setPage] = useState<Page>(() => {
    try {
      const saved = localStorage.getItem('mythos.page');
      return saved === 'task' || saved === 'settings' ? saved : 'accounts';
    } catch {
      return 'accounts';
    }
  });
  const [wizard, setWizard] = useState<{ provider: Provider | null; ownerName: string; key: number } | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const reload = useCallback(async () => {
    if (!api.native) return;
    try {
      const next = await api.getState();
      setView(next);
      setLoadError('');
    } catch (e) {
      setLoadError(String(e));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!api.native) return;
    (async () => {
      try {
        const next = await api.getState();
        if (!cancelled) setView(next);
      } catch (e) {
        if (!cancelled) setLoadError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('mythos.page', page);
    } catch {
      /* ignore */
    }
    if (page !== 'task') setRunning(false);
  }, [page]);

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  const settings = view?.settings ?? defaultSettings;
  const effectiveTone = settings.tone === 'system' ? (systemDark ? 'dark' : 'light') : settings.tone;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.tone = effectiveTone;
    root.style.colorScheme = effectiveTone;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', settings.theme === 'claude' ? '#151515' : settings.theme === 'chatgpt' ? '#0b0d12' : '#19171e');
  }, [settings.theme, effectiveTone]);

  useEffect(() => {
    if (!wizard) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [wizard]);

  function openWizard(provider?: Provider, ownerName = '') {
    if (running) return;
    setWizard({ provider: provider ?? 'antigravity', ownerName, key: Date.now() });
  }

  async function relogin(account: Account) {
    if (!window.confirm(`Войти заново в аккаунт ${account.owner_name}? Сохранённый вход будет удалён, история задач останется.`)) return;
    try {
      await api.removeAccount(account.id);
      await reload();
      setWizard({ provider: account.provider, ownerName: account.owner_name, key: Date.now() });
    } catch (e) {
      notify(String(e));
    }
  }

  function navigate(next: Page) {
    if (running && next !== 'task' && page === 'task') {
      notify('Дождитесь завершения задачи или остановите её');
      return;
    }
    setPage(next);
    setWizard(null);
  }

  if (loading) {
    return (
      <div className="app loading-screen" data-theme="mythos" data-tone="dark">
        <Mark size={44} />
        <Spinner size={22} />
        <span>Открываем локальное хранилище…</span>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="app fatal-screen" data-theme="mythos" data-tone="dark">
        <div className="fatal-card">
          <CircleAlert size={34} />
          <h1>Не удалось открыть Mythos Pool</h1>
          <p>{loadError || 'Неизвестная ошибка запуска.'}</p>
          <div className="fatal-actions">
            <button type="button" className="btn btn-primary" onClick={() => { setLoadError(''); setLoading(true); api.getState().then((next) => { setView(next); setLoading(false); }).catch((e) => { setLoadError(String(e)); setLoading(false); }); }}>Попробовать снова</button>
          </div>
        </div>
      </div>
    );
  }

  if (view.vault_error) {
    return (
      <div className="app fatal-screen" data-theme={settings.theme} data-tone={effectiveTone}>
        <div className="fatal-card">
          <CircleAlert size={34} />
          <h1>Локальное хранилище недоступно</h1>
          <p>{view.vault_error}</p>
          <p className="fatal-note">Данные не удалены. Проверьте доступ к Windows Credential Manager и файлу хранилища в папке данных приложения, затем нажмите «Повторить». Если ключ утерян, восстановить зашифрованные входы нельзя — их придётся добавить заново.</p>
          <div className="fatal-actions">
            <button type="button" className="btn btn-primary" onClick={() => { setLoading(true); window.location.reload(); }}>Повторить</button>
          </div>
        </div>
      </div>
    );
  }

  const accountCount = view.accounts.length;
  const isPreview = view.platform === 'web';

  return (
    <div className={`app ${settings.reduce_motion ? 'reduce-motion' : ''}`} data-theme={settings.theme} data-tone={effectiveTone}>
      <aside className="sidebar">
        <div className="brand">
          <Mark size={34} />
          <div className="brand-text"><strong>Mythos Pool</strong><span>Пул аккаунтов</span></div>
        </div>
        <nav className="side-nav" aria-label="Разделы">
          <span className="side-label">Работа</span>
          <button type="button" className={page === 'accounts' ? 'active' : ''} onClick={() => navigate('accounts')} disabled={running && page === 'task'}>
            <Layers3 size={18} /><span>Аккаунты</span>{accountCount > 0 && <span className="nav-badge">{accountCount}</span>}
          </button>
          <button type="button" className={page === 'task' ? 'active' : ''} onClick={() => navigate('task')}>
            <SquareTerminal size={18} /><span>Задача</span>{running && <span className="running-dot" title="Задача выполняется" />}
          </button>
          <span className="side-label side-label-second">Система</span>
          <button type="button" className={page === 'settings' ? 'active' : ''} onClick={() => navigate('settings')} disabled={running && page === 'task'}>
            <Settings2 size={18} /><span>Настройки</span>
          </button>
        </nav>
        <div className="side-note">
          <div className="local-pill"><ShieldCheck size={15} /><span>Только локально</span></div>
          <p>Входы хранятся зашифрованно. Токены не уходят на сторонние серверы.</p>
        </div>
        <div className="sidebar-foot"><span>Mythos Pool</span><span>v1.1.0</span></div>
      </aside>

      <main className="main">
        <div className={`content-scroll ${page === 'task' ? 'task-scroll' : ''}`}>
          {page === 'accounts' && (
            <AccountsPage view={view} preview={isPreview} onAdd={(provider, ownerName) => openWizard(provider, ownerName)} onRelogin={relogin} onChanged={reload} notify={notify} goTask={() => navigate('task')} />
          )}
          {page === 'task' && (
            <TaskPage view={view} activeTaskId={activeTaskId} setActiveTaskId={setActiveTaskId} onChanged={reload} notify={notify} onNeedAccounts={() => navigate('accounts')} onRunningChange={setRunning} preview={isPreview} />
          )}
          {page === 'settings' && <SettingsPage view={view} preview={isPreview} onChanged={reload} notify={notify} />}
        </div>
      </main>

      {wizard && (
        <AddAccountWizard key={wizard.key} initialProvider={wizard.provider} initialOwner={wizard.ownerName} clis={view.clis} platform={view.platform} onClose={() => { setWizard(null); void reload(); }} onAdded={() => { void reload(); }} />
      )}

      {toast && <div className="toast" key={toast.id} role="status">{toast.text}</div>}
    </div>
  );
}
