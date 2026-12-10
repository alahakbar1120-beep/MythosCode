import {estimateTokens} from './models.ts';

/* Everything that leaves this device in one request must count towards the
   context meter: system prompt, history, project context, attachments, skills
   and memory. The figures here are estimates (about four characters per
   token), so the UI must not present them as exact provider counts. */

export type BudgetPart={text:string;extraTokens?:number};

export function budgetTokens(parts:BudgetPart[]){
 let total=0;
 for(const part of parts)total+=estimateTokens(part.text??'')+(part.extraTokens??0);
 return total;
}

/* The configured window is a user preference. Models may support less. The
   effective window is the smallest of the two, and the request never sends a
   value above what the model reports. */
export function effectiveWindow(configured:number,modelLimit:number){
 const limit=Math.max(1,Math.min(configured||modelLimit,modelLimit));
 return {limit,clamped:limit<configured};
}

export function meterLabel(used:number,effective:number,configured:number,clamped:boolean){
 const percent=Math.round(Math.min(1,used/Math.max(1,effective))*100);
 const base=`About ${percent}% of the context window. Estimated ${used.toLocaleString()} of ${effective.toLocaleString()} tokens.`;
 return clamped?base+` Your setting of ${configured.toLocaleString()} is above the model limit, so the model limit is used.`:base;
}
