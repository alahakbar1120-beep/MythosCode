import { Check, Globe2, LoaderCircle } from 'lucide-react';
import type { Account, SignInStage } from './provider';

export type AccountStage = 'starting' | SignInStage | 'models' | 'cancelling';

const labels:Record<AccountStage,string> = {
  starting:'Opening your browser…',
  browser:'Waiting for your browser…',
  verify:'Verifying your account…',
  models:'Loading available models…',
  cancelling:'Cancelling sign-in…',
};

export default function AccountPanel({
  account, stage, error, native, modelsReady, onConnect, onCancel,
  onDisconnect, onResetRegistration, onOpenUsage, onCloud, onLoadModels, diagnostic, diagnosticBusy, onTestBrowser, onTestModel,
}:{
  account:Account; stage:AccountStage|null; error:string; native:boolean;
  modelsReady:boolean; onConnect:()=>void; onCancel:()=>void; onDisconnect:()=>void;
  onResetRegistration:()=>void; onOpenUsage:()=>void; onCloud:()=>void; onLoadModels:()=>void; diagnostic:string; diagnosticBusy:boolean; onTestBrowser:()=>void; onTestModel:()=>void;
}) {
  return <div className="provider-options">
    <section className="provider-card">
      <div className="provider-heading">
        <span className="provider-icon"><Globe2 size={22}/></span>
        <div><h3>ChatGPT</h3><p>{account.connected?account.email??'Signed in':'Sign in with your ChatGPT account'}</p></div>
        {modelsReady&&<span className="provider-active"><Check size={14}/> In use</span>}
      </div>
      <p>{!native?'Open the Windows or Android app to sign in.':account.connected&&!account.planUsage
        ?'You’re signed in, but ChatGPT did not grant MythicAI permission to use plan usage. Reconnect and approve it. Free-plan availability and quotas depend on OpenAI’s eligibility and limits.'
        :'Cloud responses require permission to use your ChatGPT plan. Supported open-source and locally run integrations may be available on Free, subject to OpenAI eligibility and usage limits.'}</p>
      {stage&&<div className="provider-progress" role="status">
        <LoaderCircle size={18} className="loader"/><span>{labels[stage]}</span>
      </div>}
      {stage==='browser'&&<p>Complete sign-in with OpenAI, then return here. Keep the active sign-in notification until you return. This attempt expires in 3 minutes.</p>}
      {native&&<div className="provider-actions"><button className="provider-secondary" disabled={!!stage||diagnosticBusy} onClick={onOpenUsage}>Open ChatGPT usage settings</button><button className="provider-secondary" disabled={!!stage||diagnosticBusy} onClick={onResetRegistration}>Reset saved app registration</button></div>}{error&&<p className="provider-error" role="alert">{error}</p>}
      {native&&<div className="provider-actions"><button className="provider-secondary" disabled={!!stage||diagnosticBusy} onClick={onTestBrowser}>Test browser connection</button>{modelsReady&&<button className="provider-secondary" disabled={!!stage||diagnosticBusy} onClick={onTestModel}>Test selected model (uses plan)</button>}</div>}
      {diagnostic&&<p className="sheet-note" role="status">{diagnostic}</p>}
      {native&&<div className="provider-actions">
        {stage&&stage!=='models'?<button className="provider-secondary" disabled={stage==='starting'||stage==='cancelling'} onClick={onCancel}>Cancel sign-in</button>
          :<>
            {account.planUsage?<button className="provider-secondary" disabled={!!stage} onClick={modelsReady?onCloud:onLoadModels}>
              {modelsReady?'Use ChatGPT':'Load models'}
            </button>:<button className="provider-secondary" disabled={!!stage} onClick={onConnect} data-oai-siwc-button="">
              {account.connected?'Enable ChatGPT plan usage':'Continue with ChatGPT'}
            </button>}
            {account.planUsage&&<button className="provider-secondary" disabled={!!stage} onClick={onConnect}>
              Sign in again
            </button>}
            {account.connected&&<button className="provider-secondary" disabled={!!stage} onClick={onDisconnect}>Sign out</button>}
          </>}
      </div>}
    </section>
  </div>;
}
