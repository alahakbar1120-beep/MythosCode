import { useState } from 'react';
import { Check, KeyRound, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import * as provider from './provider';

export default function AccountPanel({
  accounts, selected, model, onSelect, onAccountsChange,
}: {
  accounts: string[]; selected: string; model:string; onSelect: (name: string) => void;
  onAccountsChange: (accounts: string[]) => void;
}) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  async function refresh() { const list = await provider.listGeminiAccounts(); onAccountsChange(list); if (!list.includes(selected)) onSelect(list[0] ?? ''); }
  async function addKey() {
    if (!name.trim() || !key.trim() || busy) return;
    setBusy(true); setStatus(null);
    try { await provider.saveGeminiAccount(name.trim(), key.trim()); setKey(''); const list = await provider.listGeminiAccounts(); onAccountsChange(list); onSelect(name.trim()); setStatus({ok:true,text:'Ключ сохранён в системном хранилище.'}); }
    catch (e) { setStatus({ok:false,text:provider.friendlyError(e)}); }
    finally { setBusy(false); }
  }
  async function testKey() {
    if (!selected || busy) return;
    setBusy(true); setStatus(null);
    try { const result = await provider.testGeminiKey(selected, model); setStatus({ok:true,text:`Ключ работает · ${result.model}`}); }
    catch (e) { setStatus({ok:false,text:provider.friendlyError(e)}); }
    finally { setBusy(false); }
  }
  async function remove(name: string) {
    if (busy) return;
    setBusy(true); setStatus(null);
    try { await provider.deleteGeminiAccount(name); await refresh(); setStatus({ok:true,text:`Ключ «${name}» удалён.`}); }
    catch (e) { setStatus({ok:false,text:provider.friendlyError(e)}); }
    finally { setBusy(false); }
  }
  return <div className="provider-options">
    <section className="provider-card">
      <div className="provider-heading"><span className="provider-icon"><KeyRound size={21}/></span><div><h3>Ключи Gemini</h3><p>Ключи хранятся в системном хранилище Windows.</p></div></div>
      {accounts.length ? <div className="gemini-account-list">{accounts.map(item => <div className="setting-row" key={item}><button className="gemini-account-choice" aria-pressed={selected===item} onClick={()=>onSelect(item)}><span><strong>{item}</strong><small>{selected===item?'Выбран для чата':'Gemini API'}</small></span>{selected===item&&<Check size={16}/>}</button><button className="icon-btn" aria-label={`Удалить ключ ${item}`} title={`Удалить ${item}`} onClick={()=>void remove(item)}><Trash2 size={16}/></button></div>)}</div> : <p className="sheet-note">Добавьте API key из Google AI Studio, чтобы начать чат.</p>}
      <button className="provider-secondary" disabled={!selected||busy} onClick={()=>void testKey()}>{busy?<LoaderCircle className="loader" size={16}/>:<Check size={16}/>}Проверить ключ</button>
      <div className="gemini-key-form"><label className="field-label">Название<input value={name} maxLength={48} onChange={e=>setName(e.target.value)} placeholder="Например, Личный" autoComplete="off"/></label><label className="field-label">Gemini API key<input value={key} onChange={e=>setKey(e.target.value)} placeholder="Вставьте ключ из Google AI Studio" type="password" autoComplete="new-password"/></label><button className="primary wide" disabled={!name.trim()||!key.trim()||busy} onClick={()=>void addKey()}><Plus size={17}/>Добавить ключ</button></div>
      {status&&<div className={'gemini-key-status '+(status.ok?'success':'error')} role={status.ok?'status':'alert'}><strong>{status.ok?'Готово':'Не удалось'}</strong><span>{status.text}</span></div>}
    </section>
  </div>;
}
