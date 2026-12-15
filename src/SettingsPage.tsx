import { CheckCircle2, CircleAlert, FolderCog, LockKeyhole, Palette, RefreshCw, Save, Settings2, ShieldCheck, Sparkles, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import * as api from './api';
import type { AppView, Settings } from './types';
import { ProviderBadge, Spinner, Toggle } from './ui';

interface Props {
  view: AppView;
  preview: boolean;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
}

const themes: { id: Settings['theme']; name: string; hint: string }[] = [
  { id: 'mythos', name: 'Mythos', hint: 'Тёмный графит · фиолетовый акцент' },
  { id: 'claude', name: 'Claude', hint: 'Тёплый графит · PT Serif' },
  { id: 'chatgpt', name: 'ChatGPT', hint: 'Синий графит · системный шрифт' },
];

export default function SettingsPage({ view, preview, onChanged, notify }: Props) {
  const [draft, setDraft] = useState<Settings>(view.settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setDraft(view.settings);
  }, [view.settings]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(view.settings);

  function patch(next: Partial<Settings>) {
    setDraft((old) => ({ ...old, ...next }));
  }

  async function save(checkClis = false) {
    if (preview) {
      notify('Настройки сохраняются в Windows-приложении');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.updateSettings({ ...draft, kiro_path: draft.kiro_path.trim() || 'kiro-cli', agy_path: draft.agy_path.trim() || 'agy' });
      await onChanged();
      notify(checkClis ? 'Настройки сохранены. Статус CLI обновлён.' : 'Настройки сохранены');
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page settings-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Mythos Pool</span>
          <h1>Настройки</h1>
          <p>Оформление, поведение задач и пути к официальным программам провайдеров. Всё хранится только на этом компьютере.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => save(false)} disabled={preview || saving || !dirty}>
            {saving ? <Spinner size={16} /> : <Save size={16} />} {dirty ? 'Сохранить настройки' : 'Сохранено'}
          </button>
        </div>
      </div>

      {error && <div className="inline-error" role="alert"><CircleAlert size={16} /><span>{error}</span></div>}

      <section className="settings-section">
        <div className="settings-title"><Palette size={18} /><div><h2>Оформление</h2><p>Оболочка и темы перенесены из Mythos Code.</p></div></div>
        <div className="settings-card">
          <div className="theme-grid">
            {themes.map((theme) => (
              <button type="button" key={theme.id} className={`theme-card ${draft.theme === theme.id ? 'selected' : ''}`} onClick={() => patch({ theme: theme.id })} aria-pressed={draft.theme === theme.id}>
                <span className={`theme-preview preview-${theme.id}`}><i /><i /><i /><b /></span>
                <strong>{theme.name}</strong>
                <small>{theme.hint}</small>
              </button>
            ))}
          </div>
          <div className="setting-row">
            <div className="setting-row-text"><strong>Цветовая схема</strong><small>Системная следует настройке Windows.</small></div>
            <div className="segmented segment-3" role="group" aria-label="Цветовая схема">
              {(['dark', 'light', 'system'] as const).map((tone) => (
                <button type="button" key={tone} className={draft.tone === tone ? 'active' : ''} onClick={() => patch({ tone })}>{tone === 'dark' ? 'Тёмная' : tone === 'light' ? 'Светлая' : 'Системная'}</button>
              ))}
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-row-text"><strong>Меньше движения</strong><small>Отключить плавные появления и анимации.</small></div>
            <Toggle checked={draft.reduce_motion} onChange={(value) => patch({ reduce_motion: value })} label="Меньше движения" />
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-title"><Wrench size={18} /><div><h2>Задачи</h2><p>Как официальный CLI работает с файлами проекта.</p></div></div>
        <div className="settings-card">
          <div className="setting-row">
            <div className="setting-row-text">
              <strong>Разрешать инструменты CLI без подтверждений</strong>
              <small>Новым задачам будет заранее включён этот режим. CLI сможет менять файлы и запускать команды в выбранной папке. Галочку можно снять в каждой задаче отдельно.</small>
            </div>
            <Toggle checked={draft.allow_tools} onChange={(value) => patch({ allow_tools: value })} label="Разрешать инструменты CLI" />
          </div>
          <div className="setting-row static">
            <div className="setting-row-text">
              <strong>Перенос контекста</strong>
              <small>При переключении аккаунта новый CLI получает журнал задачи, список уже выполненных действий, частичный ответ и сводку изменений Git. Скрытые рассуждения модели и внешние действия, не отражённые в файлах, не переносятся.</small>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-title"><FolderCog size={18} /><div><h2>Программы CLI</h2><p>Укажите имя команды из PATH или полный путь к .exe.</p></div></div>
        <div className="settings-card padded">
          <div className="path-grid">
            <label className="path-field">
              <span><ProviderBadge provider="antigravity" size={24} /> Antigravity CLI</span>
              <input className="text-input" value={draft.agy_path} onChange={(e) => patch({ agy_path: e.target.value })} placeholder="agy" spellCheck={false} />
              <small>Обычно <code>agy</code>, если установщик добавил программу в PATH. Пример пути: <code>C:\Users\Имя\AppData\Local\agy\bin\agy.exe</code></small>
            </label>
            <label className="path-field">
              <span><ProviderBadge provider="kiro" size={24} /> Kiro CLI</span>
              <input className="text-input" value={draft.kiro_path} onChange={(e) => patch({ kiro_path: e.target.value })} placeholder="kiro-cli" spellCheck={false} />
              <small>Обычно <code>kiro-cli</code>. Нужна версия 3.x с режимом <code>--v3</code>.</small>
            </label>
          </div>
          <div className="cli-check-list">
            {view.clis.map((cli) => (
              <div className={`cli-check ${cli.available && cli.min_ok ? 'ok' : cli.available ? 'warn' : 'bad'}`} key={cli.provider}>
                <ProviderBadge provider={cli.provider} size={30} />
                <div>
                  <strong>{cli.name}{cli.version ? ` · ${cli.version}` : ''}</strong>
                  <p>{cli.hint}</p>
                  <small>Команда: <code>{cli.path}</code></small>
                </div>
                {cli.available && cli.min_ok ? <CheckCircle2 size={18} /> : <CircleAlert size={18} />}
              </div>
            ))}
            {preview && <p className="form-hint">В предпросмотре статус CLI не проверяется.</p>}
          </div>
          <div className="settings-inline-actions">
            <button type="button" className="btn btn-secondary" onClick={() => save(true)} disabled={preview || saving}>
              {saving ? <Spinner size={15} /> : <RefreshCw size={15} />} Сохранить и проверить CLI
            </button>
            <span className={`dirty-hint ${dirty ? 'visible' : ''}`}>Есть несохранённые изменения</span>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-title"><ShieldCheck size={18} /><div><h2>Хранение и приватность</h2><p>Границы первой версии обозначены честно.</p></div></div>
        <div className="settings-card privacy-list">
          <div><LockKeyhole size={18} /><span><strong>Локальное шифрование.</strong> Аккаунты, входы, журналы задач и настройки лежат в зашифрованном файле в папке данных приложения. Ключ хранится в Windows Credential Manager и защищён Windows.</span></div>
          <div><ShieldCheck size={18} /><span><strong>Без облака и без своего OAuth-клиента.</strong> Приложение не отправляет токены на свои серверы. Вход выполняет официальный <code>agy</code> или <code>kiro-cli</code>, а Google Cloud Console для этого не нужен.</span></div>
          <div><Settings2 size={18} /><span><strong>Без прокси и без управления IDE.</strong> Mythos Pool запускает официальные CLI как задачи. Он не подменяет HTTP-ответы, не обходит лимиты и не автоматизирует IDE.</span></div>
          <div><Sparkles size={18} /><span><strong>Ограничение Antigravity.</strong> Вход Antigravity хранится в общем системном слоте Windows. Задачи Antigravity выполняются по очереди, а открытый Antigravity App или IDE может увидеть переключённый аккаунт. Адаптер может сломаться после обновления <code>agy</code>.</span></div>
        </div>
      </section>
    </div>
  );
}
