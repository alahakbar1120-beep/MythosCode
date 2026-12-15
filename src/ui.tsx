import { Ghost, LoaderCircle, Orbit } from 'lucide-react';
import type { Account, Provider } from './types';
import { statusInfo } from './pool';

export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" role="img" aria-label="Mythos Pool">
      <path d="M50 5 94 50 50 95 6 50 50 5Z" fill="var(--accent)" />
      <path d="M64 27C51 31 43 42 43 55C43 68 52 79 65 82C57 76 53 67 54 57C55 45 59 35 64 27Z" fill="var(--onaccent)" />
    </svg>
  );
}

export function ProviderBadge({ provider, size = 38 }: { provider: Provider | string; size?: number }) {
  const isKiro = provider === 'kiro';
  return (
    <span className={`provider-badge ${isKiro ? 'provider-kiro' : 'provider-ag'}`} style={{ width: size, height: size }} aria-hidden="true">
      {isKiro ? <Ghost size={Math.round(size * 0.52)} /> : <Orbit size={Math.round(size * 0.55)} />}
    </span>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <LoaderCircle size={size} className="spin" aria-hidden="true" />;
}

export function ProviderName({ provider }: { provider: Provider | string }) {
  return <>{provider === 'kiro' ? 'Kiro' : 'Antigravity'}</>;
}

export function StatusPill({ account, now = Date.now() }: { account: Account; now?: number }) {
  const status = statusInfo(account, now);
  return <span className={`status-pill status-${status.key}`} title={status.detail}>{status.label}</span>;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function QuotaMeter({ percent, label, text, reset }: { percent: number | null; label: string; text: string; reset: string | null }) {
  const safe = percent === null ? null : Math.max(0, Math.min(100, percent));
  const tone = safe === null ? 'unknown' : safe <= 10 ? 'low' : safe <= 35 ? 'mid' : 'good';
  return (
    <div className="quota-meter">
      <div className="quota-head">
        <span className="quota-label">{label}</span>
        <span className={`quota-value quota-${tone}`}>{text}</span>
      </div>
      <div className={`quota-track quota-${tone}`} role="presentation">
        <span style={{ width: `${safe ?? 0}%` }} />
      </div>
      {reset && <small className="quota-reset">Сброс: {reset}</small>}
    </div>
  );
}
