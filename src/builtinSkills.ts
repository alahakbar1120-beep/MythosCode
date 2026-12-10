import type {SkillRef} from './contextTools';

const unslop=`# Unslop

Remove generic AI-generated design from a screen while keeping every feature and every word that carries meaning.

## Order of work
1. Look at the screen as a whole. One bright element per screen; everything around it stays quiet.
2. Spacing first. Everything on a 4px grid. Rows in one list share one height. Navigation rows are 32–36 tall with 2–4 between them. Space inside a group is smaller than space between groups. Icons sit in one column, labels start on one line, numbers align right.
3. Color. One neutral ramp, three text roles (primary, secondary, muted), one accent used rarely. No hue gradients on surfaces, no gradient text, no colored glows, no blobs. Borders are hairlines at 6–10% of the text color. On dark themes depth comes from surface steps, not shadows.
4. Icons. No emoji. One line-icon set at one size (16 or 18) and one stroke (1.5). Icons take the color of their text role.
5. Copy. No exclamation marks, no greeting headlines, no hype words, no unverifiable claims. Short labels: "Search", not "Search anything...". Sentence case everywhere. No trailing periods on short strings.
6. Type. One family for the interface, at most one partner (mono for figures). Two weights, 400 and 500. Hierarchy from size and color, not weight. No 700–900 headings, no italic, no wide-tracked uppercase labels. Numbers use tabular figures in one format.
7. Layout. Keep sections and their order. Real app proportions: shell fills the viewport, sidebar 240–280, fluid content. Everything stacked and centered is the template default. Long headlines align left. One primary action, at most one secondary.
8. Details. Nested radius: inner radius = outer radius − padding, never below 4. Counts and meta become quiet mono text, not pills. Keyboard shortcuts become small keycaps. The active state is a surface step plus a hairline, not a gradient with a glow. Hover and focus states exist and stay in the palette.
9. Motion. Only motion that explains something. Keep hover color changes, a press, a menu fading in from where it opens. Remove loops, shimmer, bouncy springs, hover scale on cards, blanket transition-all. Never animate width, height, top, left or large blurs.

## Check before finishing
- One accent, enough contrast on accent text (4.5:1).
- Every size on the 4px scale; equal things equal.
- No emoji, one icon set, one stroke.
- No gradients on surfaces, no glow, no gradient text.
- Numbers in one format.
- If you swapped the product name for another product's, would the screen still fit? If yes, push toward this product's specifics.`;

const deep=`# Deep

Answer from evidence, not memory. Every statement about the system must trace to code, config, docs, tests or a command you actually ran. When you cannot verify something, say so plainly and list what is missing.

## Phases
1. State the real question, what "done" means, and the constraints (time, environment, compatibility, must-not-break). If the request is vague, inspect the obvious entry points, then restate it.
2. Map the territory: top-level layout, package manifest, README, entry points, build and test runner. Build a one-line dependency map: central modules, leaf modules, where data enters and leaves, where contracts live.
3. Read primary sources. Implementation rather than signatures, the module's tests, config and defaults, error paths and fallbacks. For a library read the installed version, not only its README.
4. Trace the path end to end: input → routing → handler → data access → side effects → response. Note where state changes, where async boundaries are, where errors are caught or swallowed. Note what is missing: dead code, unused config, untested branches.
5. Falsify your hypothesis. Find the evidence that would disprove it. Cross-check two independent sources (code vs tests, code vs docs, code vs runtime). Reproduce when possible. Check empty input, null, large input, concurrency, failure modes.
6. List the unknowns: needed before acting, irrelevant, or unverifiable here. Never cover an unknown with confident wording.
7. Report: question, answer with confidence, evidence with file and line, alternatives rejected, unknowns, the next step in priority order, and the risks of taking it.

## Quality gate
- Design: one coherent system for color, type, spacing, radius; hierarchy and composition checked on real screens.
- Motion: every animation has a purpose; durations and easing consistent; no conflicting transitions; respects reduced motion.
- Code: no duplicated logic, no empty catch, single source of truth for state, predictable updates, no leaks, no unjustified dependencies.
- Functional QA: every control responds, disabled states behave, loading/empty/error states exist for each async screen, settings persist.
- Automated checks: build, typecheck, unit and integration tests that exercise behavior rather than markup.
- Independent audit: after non-trivial changes, re-read the result yourself without trusting your own summary, then re-run the failing check.

## Rules
- Prefer running over reading when the thing is runnable.
- Do not edit before the cause is identified.
- Do not widen scope silently; report a bigger problem and ask.
- Do not declare work complete while an obligation check has not run.`;

/* /compact is handled inside the application: typing it and pressing Enter
   compacts the chat with local rules. No model request is made and the body
   below is never sent to a provider. */
const compact=`# Compact

Reduce the conversation length without losing what matters.

- Runs locally in Mythos. No model request, no waiting state.
- Keeps requirements, decisions, constraints, technical details and unfinished work.
- Drops repeated text, greetings and long code that is no longer needed.
- Keeps the most recent messages unchanged.
- The context indicator updates at once.`;

export const builtinSkills:SkillRef[]=[
 {name:'unslop',body:unslop,enabled:true},
 {name:'deep',body:deep,enabled:true},
 {name:'compact',body:compact,enabled:true}
];
