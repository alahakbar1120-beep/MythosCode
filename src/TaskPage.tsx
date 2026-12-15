import { AlertTriangle, ArrowRight, CircleStop, Clock3, FolderOpen, History, Info, Play, Plus, RefreshCw, RotateCcw, Send, ShieldAlert, Square, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api';
import type { AppView, LiveState, Provider, StartRequest, Task, TaskEvent } from './types';
import { accountsForModel, formatRelative, kindLabel, modelPool, taskStatusLabel } from './pool';
import { Mark, ProviderBadge, Spinner } from './ui';

interface Props {
  view: AppView;
  activeTaskId: string | null;
  setActiveTaskId: (id: string | null) => void;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
  onNeedAccounts: () => void;
  onRunningChange: (running: boolean) => void;
  preview: boolean;
}

function baseName(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.at(-1) ?? path;
}

function shortText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max) + '…';
}

export default function TaskPage({ view, activeTaskId, setActiveTaskId, onChanged, notify, onNeedAccounts, onRunningChange, preview }: Props) {
  const [provider, setProvider] = useState<Provider>('antigravity');
  const [model, setModel] = useState('');
  const [pinned, setPinned] = useState('auto');
  const [project, setProject] = useState('');
  const [allowTools, setAllowTools] = useState(view.settings.allow_tools);
  const [prompt, setPrompt] = useState('');
  const [live, setLive] = useState<LiveState | null>(null);
  const [running, setRunning] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const activeTask: Task | undefined = view.tasks.find((task) => task.id === activeTaskId);
  const pool = useMemo(() => modelPool(view.accounts, provider), [view.accounts, provider]);
  const poolKey = pool.map((item) => `${item.id}:${item.ready}:${item.total}`).join('|');

  useEffect(() => {
    try {
      const savedProvider = localStorage.getItem('mythos.lastProvider');
      if (savedProvider === 'kiro' || savedProvider === 'antigravity') setProvider(savedProvider);
      const savedProject = localStorage.getItem('mythos.lastProject');
      if (savedProject) setProject(savedProject);
    } catch {
      /* localStorage can be unavailable in restricted webviews */
    }
  }, []);

  // Load controls from a selected task once; later manual changes are not overwritten by background refreshes.
  useEffect(() => {
    const task = view.tasks.find((item) => item.id === activeTaskId);
    if (!task) return;
    setProvider(task.provider);
    setModel(task.model);
    setPinned(task.pinned_account_id ?? 'auto');
    setProject(task.project_path);
    setAllowTools(task.allow_tools);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTaskId]);

  useEffect(() => {
    if (!model || !pool.some((item) => item.id === model)) {
      if (!activeTaskId) setModel(pool[0]?.id ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey, provider, activeTaskId]);

  useEffect(() => {
    localStorage.setItem('mythos.lastProvider', provider);
  }, [provider]);

  useEffect(() => {
    if (!feedRef.current) return;
    const el = feedRef.current;
    const nearBottom = el.scrollHeight - el.clientHeight - el.scrollTop < 180;
    if (nearBottom || live) el.scrollTop = el.scrollHeight;
  }, [live?.text, live?.notices.length, live?.activities.length, activeTask?.turns.length, activeTask?.attempts.length, activeTaskId]);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 170) + 'px';
  }, [prompt]);

  const pinOptions = useMemo(
    () => view.accounts.filter((a) => a.provider === provider && a.models.some((m) => m.id === model)).sort((a, b) => a.priority - b.priority),
    [view.accounts, provider, model],
  );
  const readyForModel = accountsForModel(view.accounts, provider, model);
  const providerAccounts = view.accounts.filter((a) => a.provider === provider);
  const pinnedAccount = pinned !== 'auto' ? pinOptions.find((a) => a.id === pinned) : undefined;
  const canRun = !running && !!model && !!project && !!prompt.trim() && (pinned === 'auto' ? readyForModel.length > 0 : pinnedAccount?.status === 'active');

  function chooseProvider(next: Provider) {
    setProvider(next);
    const nextPool = modelPool(view.accounts, next);
    setModel(nextPool[0]?.id ?? '');
    setPinned('auto');
    setError('');
  }

  function chooseModel(next: string) {
    setModel(next);
    if (pinned !== 'auto') {
      const stillThere = view.accounts.some((a) => a.id === pinned && a.provider === provider && a.models.some((m) => m.id === next));
      if (!stillThere) setPinned('auto');
    }
    setError('');
  }

  async function pickProject() {
    if (preview) {
      notify('Выбор папки доступен в Windows-приложении');
      return;
    }
    setChoosing(true);
    try {
      const chosen = await api.chooseProject();
      if (chosen) {
        setProject(chosen);
        localStorage.setItem('mythos.lastProject', chosen);
        setError('');
      }
    } catch (e) {
      notify(String(e));
    } finally {
      setChoosing(false);
    }
  }

  async function refreshModels() {
    if (preview || running || refreshingModels) return;
    setRefreshingModels(true);
    try {
      await api.refreshAllAccounts();
      await onChanged();
      notify('Модели и лимиты обновлены');
    } catch (e) {
      notify(String(e));
      await onChanged();
    } finally {
      setRefreshingModels(false);
    }
  }

  async function run(request: StartRequest) {
    if (running) return;
    setError('');
    setRunning(true);
    onRunningChange(true);
    setLive({ taskId: request.taskId, accountLabel: '', model: request.model, attempt: 0, status: 'Готовим запуск…', text: '', activities: [], notices: [] });
    const handleEvent = (event: TaskEvent) => {
      switch (event.type) {
        case 'task_started':
          setLive((prev) => (prev ? { ...prev, taskId: event.taskId ?? prev.taskId } : prev));
          break;
        case 'attempt_started':
          setLive((prev) => {
            if (!prev) return prev;
            const switchedAttempt = (event.attempt ?? 1) > 1;
            return {
              ...prev,
              taskId: event.taskId ?? prev.taskId,
              accountLabel: event.accountLabel ?? 'Аккаунт',
              model: event.model ?? prev.model,
              attempt: event.attempt ?? prev.attempt,
              status: 'Работает…',
              text: switchedAttempt ? '' : prev.text,
              activities: switchedAttempt ? [] : prev.activities,
            };
          });
          break;
        case 'switched':
          setLive((prev) => {
            if (!prev) return prev;
            const notice = `Аккаунт «${event.from}» исключён (${event.reason}). Задача передана аккаунту «${event.to}». Журнал задачи и изменения файлов сохранены.`;
            return { ...prev, notices: [...prev.notices, notice], accountLabel: event.to ?? prev.accountLabel, text: '', activities: [], status: 'Переключение аккаунта…' };
          });
          break;
        case 'text_delta':
          setLive((prev) => (prev ? { ...prev, text: prev.text + (event.text ?? '') } : prev));
          break;
        case 'activity':
          setLive((prev) => {
            if (!prev) return prev;
            const row = `${event.title ?? 'Действие'}${event.detail ? `: ${event.detail}` : ''}`;
            return { ...prev, status: event.title ?? prev.status, activities: [...prev.activities, row].slice(-7) };
          });
          break;
        case 'attempt_failed':
          setLive((prev) => (prev ? { ...prev, status: `Аккаунт «${event.accountLabel ?? ''}»: ${kindLabel(event.kind ?? 'other')}…` } : prev));
          break;
        case 'task_finished':
          setLive((prev) => (prev ? { ...prev, status: 'Готово' } : prev));
          break;
        case 'task_paused':
          setLive((prev) => (prev ? { ...prev, status: 'Пауза' } : prev));
          break;
        case 'task_error':
          setError(event.message ?? 'Ошибка задачи');
          break;
        default:
          break;
      }
    };
    try {
      const finalTask = await api.startTask(request, handleEvent);
      await onChanged();
      setActiveTaskId(finalTask.id);
      if (!request.resume) setPrompt('');
      if (finalTask.status === 'completed') notify('Задача выполнена');
      else if (finalTask.status === 'paused') notify('Задача на паузе: ' + shortText(finalTask.pending_reason ?? 'нужно ваше действие', 160));
    } catch (e) {
      setError(String(e));
      await onChanged();
    } finally {
      setRunning(false);
      onRunningChange(false);
      setLive(null);
    }
  }

  function submit() {
    if (!canRun) return;
    const request: StartRequest = {
      taskId: activeTask?.id ?? null,
      resume: false,
      prompt: prompt.trim(),
      provider,
      model,
      projectPath: project,
      pinnedAccountId: pinned === 'auto' ? null : pinned,
      allowTools,
    };
    void run(request);
  }

  function retry() {
    if (!activeTask || running) return;
    const request: StartRequest = {
      taskId: activeTask.id,
      resume: true,
      prompt: '',
      provider: activeTask.provider,
      model: activeTask.model,
      projectPath: activeTask.project_path,
      pinnedAccountId: activeTask.pinned_account_id,
      allowTools: activeTask.allow_tools,
    };
    void run(request);
  }

  async function stop() {
    if (!live) return;
    setLive({ ...live, status: 'Останавливаем…' });
    try {
      await api.stopTask(live.taskId);
    } catch (e) {
      notify(String(e));
    }
  }

  function newTask() {
    if (running) return;
    setActiveTaskId(null);
    setPrompt('');
    setPinned('auto');
    setError('');
  }

  function selectHistory(id: string) {
    if (running) return;
    setLive(null);
    setError('');
    if (!id) {
      newTask();
      return;
    }
    setActiveTaskId(id);
  }

  function onComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canRun) submit();
    }
  }

  const history = useMemo(() => [...view.tasks].sort((a, b) => b.updated_at - a.updated_at), [view.tasks]);
  const lastTurn = activeTask?.turns.at(-1);
  const showAttempts = !!activeTask && activeTask.attempts.length > 0 && lastTurn?.role === 'user' && !running;

  return (
    <div className="page task-page">
      <div className="task-top">
        <div className="task-title-row">
          <div>
            <span className="eyebrow">Рабочая область</span>
            <h1>{activeTask ? activeTask.title : 'Новая задача'}</h1>
          </div>
          <div className="task-top-actions">
            <label className="history-select">
              <History size={15} />
              <select value={activeTaskId ?? ''} onChange={(e) => selectHistory(e.target.value)} disabled={running || preview} aria-label="История задач">
                <option value="">Новая задача</option>
                {history.map((task) => (
                  <option key={task.id} value={task.id}>{taskStatusLabel(task.status)} · {task.title}</option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-ghost" onClick={newTask} disabled={running || !activeTaskId}><Plus size={16} /> Новая</button>
          </div>
        </div>

        <div className="task-toolbar">
          <div className="toolbar-row toolbar-main">
            <div className="segmented provider-segment" role="group" aria-label="Провайдер">
              <button type="button" className={provider === 'antigravity' ? 'active' : ''} onClick={() => chooseProvider('antigravity')} disabled={running}>
                <ProviderBadge provider="antigravity" size={22} /> Antigravity
              </button>
              <button type="button" className={provider === 'kiro' ? 'active' : ''} onClick={() => chooseProvider('kiro')} disabled={running}>
                <ProviderBadge provider="kiro" size={22} /> Kiro
              </button>
            </div>
            <label className="select-field grow">
              <span>Модель из пула</span>
              <select value={model} onChange={(e) => chooseModel(e.target.value)} disabled={running || pool.length === 0}>
                {pool.length === 0 && <option value="">Нет моделей — добавьте аккаунт или обновите данные</option>}
                {model && !pool.some((item) => item.id === model) && <option value={model}>{model} (нет в пуле)</option>}
                {pool.map((item) => (
                  <option key={item.id} value={item.id} disabled={item.ready === 0}>
                    {item.label || item.id} — готово {item.ready} из {item.total}
                  </option>
                ))}
              </select>
            </label>
            <label className="select-field grow">
              <span>Аккаунт</span>
              <select value={pinned} onChange={(e) => setPinned(e.target.value)} disabled={running}>
                <option value="auto">Авто по приоритету{readyForModel.length ? ` (${readyForModel.length} готово)` : ''}</option>
                {pinOptions.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.owner_name}{account.email ? ` · ${account.email}` : ''} · {account.status === 'active' ? 'активен' : account.status === 'cooldown' ? 'лимит' : account.status === 'auth_error' ? 'нужен вход' : account.status === 'error' ? 'ошибка' : account.enabled ? 'пауза' : 'выключен'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="toolbar-row toolbar-secondary">
            <button type="button" className={`folder-button ${project ? 'has-path' : ''}`} onClick={pickProject} disabled={running || choosing} title={project || 'Папка проекта не выбрана'}>
              {choosing ? <Spinner size={16} /> : <FolderOpen size={17} />}
              <span className="folder-text">
                <small>Папка проекта</small>
                <strong>{project ? baseName(project) : 'Выбрать папку…'}</strong>
              </span>
              {project && <span className="folder-full" title={project}>{project}</span>}
            </button>
            <button type="button" className="btn btn-ghost" onClick={refreshModels} disabled={preview || running || refreshingModels}>
              {refreshingModels ? <Spinner size={15} /> : <RefreshCw size={15} />} Обновить модели
            </button>
            <label className="check-field" title="CLI сможет без отдельного подтверждения менять файлы и запускать команды в выбранной папке">
              <input type="checkbox" checked={allowTools} onChange={(e) => setAllowTools(e.target.checked)} disabled={running} />
              <span>Инструменты CLI без подтверждений</span>
            </label>
          </div>
        </div>

        {activeTask && (
          <div className={`task-status-strip task-${activeTask.status}`}>
            <span className="status-dot-ui" />
            <span>
              {running ? 'Выполняется…' : activeTask.status === 'paused' ? 'Задача на паузе' : activeTask.status === 'completed' ? 'Последний запрос выполнен' : 'Ошибка'}
              {' · '}{activeTask.provider === 'kiro' ? 'Kiro' : 'Antigravity'} · {activeTask.model} · {pinned === 'auto' ? 'авто-переключение' : 'закреплённый аккаунт'}
            </span>
          </div>
        )}
      </div>

      {view.accounts.length === 0 && (
        <div className="notice notice-warn">
          <Info size={19} />
          <div><strong>В пуле пока нет аккаунтов.</strong><p>Выберите папку и модель можно уже сейчас, но запуск станет доступен после первого входа.</p></div>
          <button type="button" className="btn btn-secondary" onClick={onNeedAccounts}>Добавить аккаунт</button>
        </div>
      )}
      {view.accounts.length > 0 && providerAccounts.length === 0 && (
        <div className="notice notice-warn">
          <Info size={19} />
          <div><strong>Нет аккаунтов {provider === 'kiro' ? 'Kiro' : 'Antigravity'}.</strong><p>Добавьте аккаунт этого провайдера или переключитесь на другого.</p></div>
          <button type="button" className="btn btn-secondary" onClick={onNeedAccounts}>К аккаунтам</button>
        </div>
      )}
      {providerAccounts.length > 0 && readyForModel.length === 0 && (
        <div className="notice notice-warn">
          <Info size={19} />
          <div><strong>Для модели {model || '…'} нет готового аккаунта.</strong><p>Все подходящие аккаунты на паузе, требуют входа или не имеют этой модели. Обновите данные или выберите другую модель.</p></div>
        </div>
      )}
      {allowTools && (
        <div className="tool-warning"><ShieldAlert size={15} /><span>Инструменты CLI разрешены: агент может менять файлы и запускать команды в выбранной папке без отдельного подтверждения. Снимите галочку, чтобы CLI спрашивал разрешение и мягко отклонял опасные действия.</span></div>
      )}

      <div className="task-feed" ref={feedRef}>
        {!activeTask && !live && (
          <div className="task-intro">
            <div className="task-intro-art"><Mark size={42} /></div>
            <h2>Одна задача — несколько аккаунтов</h2>
            <p>Выберите папку проекта, модель и аккаунт. Если у аккаунта закончится лимит или сломается вход, Mythos Pool сам передаст задачу следующему аккаунту того же провайдера. Журнал, уже сделанные правки и текущее состояние файлов сохранятся.</p>
            <div className="intro-grid">
              <div><Play size={17} /><span><strong>Запуск.</strong> Задача уходит в официальный CLI в выбранной папке. Приложение не проксирует запросы и не подменяет API.</span></div>
              <div><RotateCcw size={17} /><span><strong>Переключение.</strong> При лимите или ошибке входа аккаунт исключается из пула. Следующий получает пакет передачи задачи.</span></div>
              <div><Clock3 size={17} /><span><strong>Возврат.</strong> После сброса лимита аккаунт снова доступен. Нажмите «Повторить» на приостановленной задаче.</span></div>
            </div>
            <p className="intro-foot">Начните с сообщения внизу. Первый запуск создаст задачу и покажет ход работы.</p>
          </div>
        )}

        {activeTask && activeTask.turns.map((turn) =>
          turn.role === 'user' ? (
            <article className="msg msg-user" key={turn.id}>
              <div className="msg-user-bubble">
                <p>{turn.text}</p>
              </div>
              <div className="msg-user-meta"><UserRound size={13} /> {new Date(turn.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</div>
            </article>
          ) : (
            <article className="msg msg-assistant" key={turn.id}>
              <header className="msg-head">
                <Mark size={22} />
                <div><strong>Mythos Pool</strong><small>{turn.account_label ?? 'Аккаунт'} · модель {turn.model ?? activeTask.model}</small></div>
                <span className="msg-badge">Ответ CLI</span>
              </header>
              <div className="msg-text">{turn.text}</div>
            </article>
          ),
        )}

        {showAttempts && activeTask && (
          <div className="attempt-list">
            <div className="attempt-title"><History size={15} /> Прерванные попытки этого запроса</div>
            {activeTask.attempts.map((attempt) => (
              <details className="attempt-row" key={attempt.id}>
                <summary>
                  <span className={`attempt-kind kind-${attempt.kind}`}>{kindLabel(attempt.kind)}</span>
                  <strong>{attempt.account_label}</strong>
                  <span className="attempt-msg">{shortText(attempt.message, 160)}</span>
                </summary>
                <div className="attempt-body">
                  <p>{attempt.message}</p>
                  {attempt.actions.length > 0 && (
                    <><div className="attempt-sub">Действия, которые могли успеть выполниться:</div><ul>{attempt.actions.slice(0, 14).map((action, i) => <li key={i}>{action}</li>)}</ul></>
                  )}
                  {attempt.partial_text && <><div className="attempt-sub">Частичный ответ до остановки:</div><pre>{attempt.partial_text}</pre></>}
                </div>
              </details>
            ))}
          </div>
        )}

        {activeTask?.status === 'paused' && !running && (
          <div className="paused-banner" role="status">
            <div className="paused-icon"><AlertTriangle size={20} /></div>
            <div className="paused-text">
              <strong>Задача остановлена</strong>
              <p>{activeTask.pending_reason ?? 'Нет доступного аккаунта.'}</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={retry}><RotateCcw size={16} /> Повторить</button>
          </div>
        )}

        {live && (
          <div className="live-block">
            {live.notices.map((notice, i) => (
              <div className="switch-notice" key={i}><ArrowRight size={16} /><span>{notice}</span></div>
            ))}
            <div className="live-status">
              <span className="live-dot" />
              <span className="live-status-text">
                <strong>{live.status}</strong>
                {live.accountLabel && <small>{live.accountLabel} · модель {live.model}{live.attempt > 1 ? ` · попытка ${live.attempt}` : ''}</small>}
              </span>
              <button type="button" className="btn btn-small btn-danger-ghost" onClick={stop}><CircleStop size={15} /> Остановить</button>
            </div>
            {live.activities.length > 0 && (
              <div className="live-activities">
                {live.activities.map((activity, i) => <div key={i}><span /><span>{activity}</span></div>)}
              </div>
            )}
            {live.text && (
              <article className="msg msg-assistant live-answer">
                <header className="msg-head">
                  <Mark size={22} />
                  <div><strong>Mythos Pool</strong><small>{live.accountLabel || 'Аккаунт'} · модель {live.model}</small></div>
                  <span className="msg-badge live-badge">{live.status === 'Работает…' ? 'Поток ответа' : live.status}</span>
                </header>
                <div className="msg-text">{live.text}<span className="stream-caret" /></div>
              </article>
            )}
          </div>
        )}
      </div>

      {error && <div className="inline-error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}

      <div className="task-composer-wrap">
        <div className={`task-composer ${running ? 'is-running' : ''}`}>
          <textarea
            ref={textareaRef}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={onComposerKeyDown}
            placeholder={running ? 'Задача выполняется…' : activeTask ? 'Что сделать дальше? Задача продолжится в том же проекте' : 'Опишите задачу для агента в выбранной папке…'}
            rows={1}
            disabled={running}
            aria-label="Текст задачи"
          />
          <div className="composer-row">
            <div className="composer-hint">
              {project ? <span title={project}>Проект: <strong>{baseName(project)}</strong></span> : <span>Папка не выбрана</span>}
              <span className="composer-dot">·</span>
              <span>{pinned === 'auto' ? 'Авто-переключение' : 'Закреплённый аккаунт'}</span>
              <span className="composer-dot">·</span>
              <span>{allowTools ? 'инструменты разрешены' : 'инструменты с подтверждением'}</span>
            </div>
            {running ? (
              <button type="button" className="btn btn-stop" onClick={stop}><Square size={14} fill="currentColor" /> Остановить</button>
            ) : (
              <button type="button" className="btn btn-primary send-btn" onClick={submit} disabled={!canRun || preview}>
                <Send size={16} /> {activeTask ? 'Отправить' : 'Запустить задачу'}
              </button>
            )}
          </div>
        </div>
        <p className="composer-foot">Enter — отправить, Shift+Enter — новая строка. Контекст переносится через журнал задачи и файлы проекта, а не через сессию провайдера.</p>
      </div>
    </div>
  );
}
