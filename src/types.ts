export type Provider = 'kiro' | 'antigravity';

export interface Settings {
  theme: 'mythos' | 'claude' | 'chatgpt';
  tone: 'dark' | 'light' | 'system';
  reduce_motion: boolean;
  allow_tools: boolean;
  kiro_path: string;
  agy_path: string;
}

export interface QuotaWindow {
  group: string;
  label: string;
  remaining_percent: number | null;
  remaining_text: string;
  resets_at: number | null;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface Account {
  id: string;
  provider: Provider;
  owner_name: string;
  email: string | null;
  status: 'active' | 'cooldown' | 'auth_error' | 'error' | 'paused' | string;
  status_detail: string;
  cooldown_until: number | null;
  last_used_at: number | null;
  quota: QuotaWindow[];
  quota_updated_at: number | null;
  models: ModelInfo[];
  models_updated_at: number | null;
  created_at: number;
  enabled: boolean;
  priority: number;
  cli_version: string | null;
}

export interface Turn {
  id: string;
  role: 'user' | 'assistant' | string;
  text: string;
  created_at: number;
  account_id: string | null;
  account_label: string | null;
  model: string | null;
}

export interface Attempt {
  id: string;
  account_id: string;
  account_label: string;
  kind: string;
  message: string;
  partial_text: string;
  actions: string[];
  created_at: number;
}

export interface Task {
  id: string;
  title: string;
  provider: Provider;
  model: string;
  project_path: string;
  pinned_account_id: string | null;
  allow_tools: boolean;
  status: 'running' | 'paused' | 'completed' | 'failed' | string;
  pending_reason: string | null;
  created_at: number;
  updated_at: number;
  turns: Turn[];
  attempts: Attempt[];
  last_account_id: string | null;
}

export interface CliInfo {
  provider: Provider;
  name: string;
  available: boolean;
  version: string | null;
  path: string;
  hint: string;
  min_ok: boolean;
}

export interface AppView {
  accounts: Account[];
  tasks: Task[];
  settings: Settings;
  clis: CliInfo[];
  vault_error: string | null;
  platform: string;
}

export interface StartRequest {
  taskId: string | null;
  resume: boolean;
  prompt: string;
  provider: Provider;
  model: string;
  projectPath: string;
  pinnedAccountId: string | null;
  allowTools: boolean;
}

export interface PoolModel extends ModelInfo {
  providers: Provider[];
  ready: number;
  total: number;
}

export interface TaskEvent {
  type: string;
  taskId?: string;
  task?: Task;
  accountId?: string;
  accountLabel?: string;
  ownerName?: string;
  email?: string | null;
  provider?: Provider;
  model?: string;
  attempt?: number;
  from?: string;
  to?: string;
  toAccountId?: string;
  reason?: string;
  kind?: string;
  message?: string;
  accountStatus?: string;
  cooldownUntil?: number | null;
  detail?: string;
  title?: string;
  text?: string;
}

export interface LiveState {
  taskId: string | null;
  accountLabel: string;
  model: string;
  attempt: number;
  status: string;
  text: string;
  activities: string[];
  notices: string[];
}
