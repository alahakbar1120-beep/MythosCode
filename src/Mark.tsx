/* The Mythos Kiro mark: a plain white ghost on a rounded grey square.
   No gradients, no glow, readable at 16 px. */
export default function Mark({size=36}:{size?:number}){
 return <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Mythos Kiro">
  <rect width="32" height="32" rx="8" fill="#5b6068"/>
  <path d="M11 9.6c0-1.4 1.6-2.1 2.6-1.1l.7.7c.9.9 2.3.9 3.2 0l.7-.7c1-1 2.6-.3 2.6 1.1V22.4c0 .9-1 1.3-1.7.8l-1.1-.8a1.2 1.2 0 0 0-1.4 0l-.7.5a1.2 1.2 0 0 1-1.4 0l-.7-.5a1.2 1.2 0 0 0-1.4 0l-1.1.8c-.7.5-1.7.1-1.7-.8Z" fill="#ffffff"/>
  <circle cx="14.1" cy="15.3" r="1.35" fill="#5b6068"/>
  <circle cx="18.1" cy="15.3" r="1.35" fill="#5b6068"/>
 </svg>
}
