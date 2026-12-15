import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import type { Account, AppView, Provider, Settings, StartRequest, Task, TaskEvent } from './types';

export const native = isTauri();

const call = <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

export const getState = () => call<AppView>('get_state');
export const addAccount = (provider: Provider, ownerName: string) => call<Account>('add_account', { provider, ownerName });
export const cancelLogin = () => call<void>('cancel_login');
export const refreshAccount = (id: string) => call<Account>('refresh_account', { id });
export const refreshAllAccounts = () => call<Account[]>('refresh_all_accounts');
export const removeAccount = (id: string) => call<void>('remove_account', { id });
export const moveAccount = (id: string, direction: 'up' | 'down') => call<void>('move_account', { id, direction });
export const setAccountEnabled = (id: string, enabled: boolean) => call<void>('set_account_enabled', { id, enabled });
export const updateSettings = (settings: Settings) => call<void>('update_settings', { settings });
export const chooseProject = () => call<string | null>('choose_project');
export const stopTask = (taskId: string | null) => call<void>('stop_task', { taskId });

export function startTask(request: StartRequest, onEvent: (event: TaskEvent) => void) {
  const channel = new Channel<TaskEvent>();
  channel.onmessage = onEvent;
  return call<Task>('start_task', { request, onEvent: channel });
}
