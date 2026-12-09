import { useState } from 'react';
import { Check, CheckCircle2, Eye, EyeOff, KeyRound, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import * as provider from './provider';
import { modelsOf, providers } from './models';
import type { Provider } from './models';

type Status = { kind: 'ok' | 'error'; text: string } | null;

export default function AccountPanel({
  providerId, accounts, selected, model, onProvider, onSelect, onAccountsChange,
}: {
  providerId: Provider; accounts: string[]; selected: string; model: string;
  onProvider: (provider: Provider) => void; onSelect: (name: string) => void;
  onAccountsChange: (accounts: string[]) => void;
}) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState<Status>(null);
  const [pendingRemove, setPendingRemove] = useState('');

  const meta = providers.find(item => item.id === providerId) ?? providers[0];
  const testModel = modelsOf(providerId)[0]?.id ?? model;
  const cleanName = name.trim();
  const cleanKey = key.trim();
  const atLimit = accounts.length >= provider.MAX_ACCOUNTS;
  const canAdd = Boolean(cleanName && cleanKey) && !busy && !atLimit;

  async function refresh() {
    const list = await provider.listAccounts(providerId);
    onAccountsChange(list);
    if (!list.includes(selected)) onSelect(list[0] ?? '');
    return list;
  }
  async function addKey() {
    if (!canAdd) return;
    setBusy('add'); setStatus(null);
    try {
      const store = await provider.saveAccount(providerId, cleanName, cleanKey);
      setKey(''); setName(''); setReveal(false);
      await refresh(); onSelect(cleanName);
      setStatus({ kind: 'ok', text: store === 'keyring' ? 'Key saved in the Windows credential store.' : store === 'local' ? 'Key saved on this device. Windows did not accept the credential store, so Mythos keeps one local copy.' : 'Key saved on this device.' });
    } catch (e) {
      setStatus({ kind: 'error', text: provider.friendlyError(e) });
    } finally { setBusy(''); }
  }
  async function testKey(account: string) {
    if (!account || busy) return;
    setBusy('test:' + account); setStatus(null);
    try {
      const result = await Promise.race([
        provider.testKey(providerId, account, testModel),
        new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('The key check took too long. Check the connection and retry.')),20000))
      ]);
      setStatus({ kind: 'ok', text: result.note ? `${account} works · ${result.note}` : `${account} works · ${result.model}` });
    } catch (e) {
      setStatus({ kind: 'error', text: provider.friendlyError(e) });
    } finally { setBusy(''); }
  }
  async function removeKey(account: string) {
    if (pendingRemove !== account) { setPendingRemove(account); return; }
    setBusy('remove:' + account); setStatus(null); setPendingRemove('');
    try {
      await provider.deleteAccount(providerId, account);
      await refresh();
      setStatus({ kind: 'ok', text: `Key “${account}” removed.` });
    } catch (e) {
      setStatus({ kind: 'error', text: provider.friendlyError(e) });
    } finally { setBusy(''); }
  }

  return <div className="provider-options">
    <div className="provider-tabs" role="tablist" aria-label="Provider">
      {providers.map(item => <button key={item.id} role="tab" aria-selected={providerId === item.id}
        className={'provider-tab' + (providerId === item.id ? ' picked' : '')}
        onClick={() => { setStatus(null); setPendingRemove(''); onProvider(item.id) }}>
        {item.name}<small>{providerId === item.id ? accounts.length : ''}</small>
      </button>)}
    </div>

    <section className="provider-card">
      <div className="provider-heading">
        <span className="provider-icon"><KeyRound size={21} /></span>
        <div>
          <h3>{meta.name} keys</h3>
          <p>{providerId === 'gemini' && provider.native ? 'Saved in the Windows credential store.' : 'Saved on this device.'} Chat picks its key per provider. Up to {provider.MAX_ACCOUNTS} keys. Create one at {meta.hint}.</p>
        </div>
      </div>

      {accounts.length ? <div className="gemini-account-list">{accounts.map(item => {
        const active = selected === item;
        return <div className="setting-row" key={item}>
          <button className="gemini-account-choice" aria-pressed={active} onClick={() => { onSelect(item); setStatus(null); }}>
            <span><strong>{item}</strong><small>{active ? 'In use' : 'Saved key'}</small></span>
            {active && <Check size={16} />}
          </button>
          <button className="icon-btn" aria-label={`Test key ${item}`} title="Test key" disabled={Boolean(busy)} onClick={() => void testKey(item)}>
            {busy === 'test:' + item ? <LoaderCircle className="loader" size={16} /> : <CheckCircle2 size={16} />}
          </button>
          <button className={`icon-btn${pendingRemove === item ? ' danger' : ''}`} aria-label={`Remove key ${item}`} title={pendingRemove === item ? 'Click again to remove' : 'Remove key'} disabled={Boolean(busy)} onClick={() => void removeKey(item)}>
            {busy === 'remove:' + item ? <LoaderCircle className="loader" size={16} /> : <Trash2 size={16} />}
          </button>
        </div>;
      })}</div> : <p className="sheet-note">No {meta.name} key yet.</p>}

      {pendingRemove && <p className="sheet-note" role="status">Click remove again to delete “{pendingRemove}”.</p>}
      <p className="sheet-note">{accounts.length} of {provider.MAX_ACCOUNTS} keys{atLimit ? ' · remove one to add another' : ''}</p>

      <div className="gemini-key-form">
        <label className="field-label">Key name
          <input value={name} maxLength={48} onChange={e => setName(e.target.value)} placeholder="Personal" autoComplete="off" />
        </label>
        <label className="field-label">{meta.keyLabel}
          <span className="key-input">
            <input value={key} onChange={e => setKey(e.target.value)} placeholder={'Paste a key from ' + meta.hint} type={reveal ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} />
            <button type="button" className="icon-btn" aria-label={reveal ? 'Hide key' : 'Show key'} title={reveal ? 'Hide key' : 'Show key'} onClick={() => setReveal(v => !v)}>
              {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </span>
        </label>
        <button className="primary wide" disabled={!canAdd} title={atLimit ? 'Remove a key first' : undefined} onClick={() => void addKey()}>
          {busy === 'add' ? <LoaderCircle className="loader" size={16} /> : <Plus size={17} />} Add key
        </button>
        {!cleanKey && key.length > 0 && <p className="sheet-note">The key field contains only whitespace. Paste the key again.</p>}
      </div>

      {status && <div className={'gemini-key-status ' + (status.kind === 'ok' ? 'success' : 'error')} role={status.kind === 'ok' ? 'status' : 'alert'}>
        <strong>{status.kind === 'ok' ? 'Ready' : 'Failed'}</strong><span>{status.text}</span>
      </div>}
    </section>
  </div>;
}
