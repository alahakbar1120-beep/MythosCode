import type {Provider} from './models';

export type Theme='Mythos'|'Claude'|'Codex';
export type FontChoice='System'|'Serif'|'Mono';
export type Tone='Dark'|'Light'|'System';

export type Prefs={
 theme:Theme;tone:Tone;motion:boolean;
 providerAccounts:Record<Provider,string>;
 chatModel:string;chatEffort:string;
 outputLength:number;contextWindow:number;
 fontSize:number;enterSend:boolean;autoScroll:boolean;
 instructions:string;memoryEnabled:boolean;
 replyNotifications:boolean;soundReply:boolean;soundPermission:boolean;
 fontFamily:FontChoice;
 personalStyle:string;personalFriendliness:string;personalEnthusiasm:string;
 personalEmoji:string;personalVisual:string;personalHeadings:string;
 uiScale:number;
};

export const defaultPrefs:Prefs={
 theme:'Mythos',tone:'Dark',motion:true,
 providerAccounts:{gemini:'',nvidia:'',groq:''},
 chatModel:'gemini-3.8-flash',chatEffort:'Medium',
 outputLength:16384,contextWindow:256000,
 fontSize:16,enterSend:false,autoScroll:true,
 instructions:'',memoryEnabled:true,
 replyNotifications:false,soundReply:true,soundPermission:true,
 fontFamily:'System',
 personalStyle:'Default',personalFriendliness:'Default',personalEnthusiasm:'Default',
 personalEmoji:'Sometimes',personalVisual:'Standard',personalHeadings:'Default',
 uiScale:100
};

/* Old names from earlier builds migrate to the current theme set. */
export const themeAliases:Record<string,Theme>={mythos:'Mythos',graphite:'Mythos',solune:'Mythos',chatgpt:'Codex',codex:'Codex',claude:'Claude',stone:'Claude'};
export function migrateTheme(value:unknown):Theme{return themeAliases[String(value??'').toLowerCase()]??'Mythos'}

export const themePalettes:Record<Theme,string[]>={Mythos:['#101114','#23262e','#8fb2e8'],Claude:['#1c1c1c','#2f2e2c','#d97757'],Codex:['#0c0c0e','#1f1f22','#4d8bff']};
export const uiScales=[80,90,100,110,120] as const;
