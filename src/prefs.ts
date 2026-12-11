export type Theme='Mythos'|'Claude'|'Codex';
export type FontChoice='System'|'Serif'|'Mono';
export type Tone='Dark'|'Light'|'System';

export type Prefs={
 theme:Theme;tone:Tone;motion:boolean;
 fontSize:number;fontFamily:FontChoice;uiScale:number;
 enterSend:boolean;autoScroll:boolean;showActivity:boolean;showFiles:boolean;
 replyNotifications:boolean;soundReply:boolean;soundPermission:boolean;
 kiroPath:string;
};

export const defaultPrefs:Prefs={
 theme:'Mythos',tone:'Dark',motion:true,
 fontSize:16,fontFamily:'System',uiScale:100,
 enterSend:false,autoScroll:true,showActivity:true,showFiles:true,
 replyNotifications:false,soundReply:true,soundPermission:true,
 kiroPath:''
};

/* Old names from earlier builds migrate to the current theme set. */
export const themeAliases:Record<string,Theme>={mythos:'Mythos',graphite:'Mythos',solune:'Mythos',chatgpt:'Codex',codex:'Codex',claude:'Claude',stone:'Claude'};
export function migrateTheme(value:unknown):Theme{return themeAliases[String(value??'').toLowerCase()]??'Mythos'}

export const themePalettes:Record<Theme,string[]>={Mythos:['#101114','#23262e','#8fb2e8'],Claude:['#1c1c1c','#2f2e2c','#d97757'],Codex:['#0c0c0e','#1f1f22','#4d8bff']};
export const uiScales=[80,90,100,110,120] as const;
