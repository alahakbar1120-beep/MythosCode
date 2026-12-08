export type Provider = 'gemini' | 'nvidia' | 'groq';

export type ModelDef = {
  id: string;
  name: string;
  provider: Provider;
  reasoning: readonly string[];
  defaultReasoning: string;
  dailyCap: number;
  quotaKind: 'requests' | 'tokens';
  context: number;
  images: boolean;
  reasoningKind: 'level' | 'effort' | 'template';
};

export const providers: readonly { id: Provider; name: string; keyLabel: string; hint: string }[] = [
  { id: 'gemini', name: 'Gemini', keyLabel: 'Google AI Studio key', hint: 'aistudio.google.com/apikey' },
  { id: 'nvidia', name: 'NVIDIA', keyLabel: 'NVIDIA NIM key', hint: 'build.nvidia.com/settings' },
  { id: 'groq', name: 'Groq', keyLabel: 'Groq API key', hint: 'console.groq.com/keys' },
] as const;

export const models: readonly ModelDef[] = [
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'gemini', reasoning: ['Low', 'Medium', 'High', 'XHigh'], defaultReasoning: 'High', dailyCap: 20, quotaKind: 'requests', context: 1_000_000, images: true, reasoningKind: 'level' },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'gemini', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 20, quotaKind: 'requests', context: 1_000_000, images: true, reasoningKind: 'level' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', provider: 'gemini', reasoning: ['Minimal', 'Low', 'Medium', 'High'], defaultReasoning: 'Low', dailyCap: 20, quotaKind: 'requests', context: 1_000_000, images: true, reasoningKind: 'level' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', name: 'Nemotron 3 Ultra', provider: 'nvidia', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 0, quotaKind: 'requests', context: 1_000_000, images: false, reasoningKind: 'template' },
  { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', provider: 'nvidia', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 0, quotaKind: 'requests', context: 1_000_000, images: false, reasoningKind: 'effort' },
  { id: 'mistralai/mistral-large-4-1t-a52b', name: 'Mistral Large 4', provider: 'nvidia', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 0, quotaKind: 'requests', context: 256_000, images: true, reasoningKind: 'effort' },
  { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', provider: 'groq', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 200_000, quotaKind: 'tokens', context: 131_072, images: false, reasoningKind: 'effort' },
  { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B', provider: 'groq', reasoning: ['Low', 'Medium', 'High'], defaultReasoning: 'Medium', dailyCap: 200_000, quotaKind: 'tokens', context: 131_072, images: false, reasoningKind: 'effort' },
] as const;

export const outputPresets = [8192, 16384, 32768, 65536] as const;
export const contextPresets = [128_000, 256_000, 512_000, 1_000_000] as const;

export const providerName = (provider: Provider) => providers.find(item => item.id === provider)?.name ?? 'Gemini';
export function modelById(id: string): ModelDef { return models.find(item => item.id === id) ?? models[1]; }
export function modelsOf(provider: Provider) { return models.filter(item => item.provider === provider); }
export function providerOfModel(id: string): Provider { return modelById(id).provider; }
export function reasoningFor(id: string) { return modelById(id).reasoning; }
export function defaultReasoning(id: string) { return modelById(id).defaultReasoning; }
export function dailyCap(id: string) { return modelById(id).dailyCap; }
export function modelImages(id: string) { return modelById(id).images; }
export function modelContext(id: string) { return modelById(id).context; }
export function modelsFor(provider: Provider) { return modelsOf(provider); }

/* ---- Daily request accounting -------------------------------------------
   One record per provider, key, model and Pacific day. Chat and Code share
   the same store, so the counter next to the model is always the truth.    */
export type UsageRecord = { day: string; count: number; tokens: number; minutes: number[] };
const usageStore = 'mythos.gemini.usage';

export const kyivDay = () => {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '00';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  const minutesSinceMidnight = hour * 60 + minute;
  const resetMinutes = 10 * 60;
  if (minutesSinceMidnight < resetMinutes) {
    const previous = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(previous);
  }
  return date;
};
export const pacificDay = kyivDay;
export const usageKey = (provider: Provider, account: string, model: string) => provider + '|' + account + '|' + model;
function readAll(): Record<string, UsageRecord> {
  try { const value = JSON.parse(localStorage.getItem(usageStore) || '{}'); return value && typeof value === 'object' ? value as Record<string, UsageRecord> : {} } catch { return {} }
}
export function readUsage(provider: Provider, account: string, model: string): UsageRecord {
  const record = readAll()[usageKey(provider, account, model)];
  const today = pacificDay();
  return record && record.day === today ? { ...record, tokens: record.tokens ?? 0 } : { day: today, count: 0, tokens: 0, minutes: [] };
}
export function remainingToday(provider: Provider, account: string, model: string) {
  const def = modelById(model);
  const cap = def.dailyCap;
  const record = readUsage(provider, account, model);
  const used = def.quotaKind === 'tokens' ? record.tokens : record.count;
  return { used, cap, left: cap === 0 ? Infinity : Math.max(0, cap - used) };
}
export function reserveUsage(provider: Provider, account: string, model: string): UsageRecord {
  const store = readAll();
  const key = usageKey(provider, account, model);
  const today = pacificDay();
  const previous = store[key];
  const record: UsageRecord = previous && previous.day === today ? { ...previous, tokens: previous.tokens ?? 0 } : { day: today, count: 0, tokens: 0, minutes: [] };
  const def = modelById(model);
  const cap = def.dailyCap;
  if (cap > 0 && def.quotaKind === 'requests' && record.count >= cap) throw Error('Daily request limit reached for ' + def.name + '. Pick another model or wait for the reset at 10:00 Kyiv.');
  if (cap > 0 && def.quotaKind === 'tokens' && record.tokens >= cap) throw Error('Daily token limit reached for Groq. Try again after the reset at 10:00 Kyiv.');
  const next: UsageRecord = { day: today, count: record.count + 1, tokens: record.tokens, minutes: [...record.minutes.filter(stamp => Date.now() - stamp < 60_000), Date.now()] };
  store[key] = next;
  try { localStorage.setItem(usageStore, JSON.stringify(store)) } catch { /* storage full */ }
  return next;
}
export function commitUsage(provider: Provider, account: string, model: string, tokens: number) {
  const store = readAll();
  const key = usageKey(provider, account, model);
  const today = pacificDay();
  const previous = store[key];
  const record: UsageRecord = previous && previous.day === today ? { ...previous, tokens: previous.tokens ?? 0 } : { day: today, count: 0, tokens: 0, minutes: [] };
  const def = modelById(model);
  const next: UsageRecord = { ...record, count: def.quotaKind === 'requests' ? record.count + 1 : record.count, tokens: def.quotaKind === 'tokens' ? record.tokens + Math.max(0, tokens) : record.tokens };
  store[key] = next;
  try { localStorage.setItem(usageStore, JSON.stringify(store)) } catch { /* storage full */ }
}
export function releaseUsage(provider: Provider, account: string, model: string) {
  const store = readAll();
  const key = usageKey(provider, account, model);
  const today = pacificDay();
  const previous = store[key];
  if (!previous || previous.day !== today) return;
  const def = modelById(model);
  const next: UsageRecord = { ...previous, count: Math.max(0, previous.count - 1), tokens: previous.tokens ?? 0 };
  store[key] = next;
  try { localStorage.setItem(usageStore, JSON.stringify(store)) } catch { /* storage full */ }
}

/* ---- Context budget -----------------------------------------------------
   The window choice caps how much history is sent. Approximate one token
   per four characters, which is close enough for budgeting.                */
export function estimateTokens(value: string) { return Math.ceil(value.length / 4); }
export function chatTokens(messages: readonly { text: string }[]) { return messages.reduce((total, message) => total + estimateTokens(message.text) + 4, 0); }

/* ---- Tool routing -------------------------------------------------------
   One request per message: the tool is chosen before the call, never in a
   second model turn.                                                       */
export function autoTools(prompt: string, mode: 'chat' | 'code') {
  const text = prompt.toLowerCase();
  const search = /(\bsearch\b|\blatest\b|\btoday\b|\bnews\b|\bcurrent\b|\bprice\b|\bweather\b|\bwho is\b|\bwhen did\b|\brelease\b|\bresearch\b|\bverify\b|\bfind online\b|найди|поиск|новост|актуальн|сегодня|цена|погода|исследуй|проверь)/.test(text);
  const code = /(\bcode\b|\bfunction\b|\bclass\b|\bscript\b|\bbug\b|\berror\b|\btypescript\b|\bjavascript\b|\bpython\b|\brust\b|\bsql\b|\bregex\b|\balgorithm\b|\bcomponent\b|\bcompile\b|\btest\b|\bcalculate\b|\bcompute\b|код|функци|ошибк|скрипт|апи|посчитай)/.test(text);
  return { search, code: mode === 'code' ? false : code };
}
