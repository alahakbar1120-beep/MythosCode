# Mythos Code 1.2.0 — Windows desktop coding workspace

Mythos Code is a separate desktop-oriented coding workspace in the MythicAI repository. It uses one Gemini text-model request per task and a local, allowlisted Runner for builds and tests.

## Main workflow

1. Open a native project directory.
2. Attach an optional folder with task descriptions, source modules or references. Attached files are imported under \`attachments/<folder-name>/\` as drafts.
3. Save attached files into the project when ready. Existing paths are not overwritten by folder import.
4. Write a Markdown task such as \`task1.md\`, then ask Code Chat: \`выполни task1.md\`.
5. Mythos Code resolves the task file, includes it in one Gemini request, and receives a structured response containing explanation, file changes and an optional recommended local check.
6. Review the changes, apply them to drafts and use **Save all**. Backups are created for each file.
7. Run the suggested or selected Build & Test recipe. The Runner displays live stdout/stderr, elapsed time and final status.

## Request and quota model

- Each Code Send makes exactly one Gemini `generateContent` call. The UI locks before context preparation; a one-use request ID is also consumed by the native backend, so duplicate invocations with the same ID are rejected. There are no automatic retries or agent/tool loops.
- Interactive questions are an optional setting. They are returned inside the original response without a second call. Sending your answers is a new Send and consumes one additional request from the same account/model allowance.
- Local file reads, project search, summary updates, applying changes and local build recipes do not call Gemini.
- A compact project summary is saved in `.mythos/project-summary.md` inside the selected folder and loaded when that project is opened. It is shared by all Code chats for that project.
- The project file tree is sent as paths only. The app searches source files locally within the selected project and sends only selected, @-referenced or search-ranked file contents.
- Local counters are keyed by account and model. Default editable protective caps are Hydrogen 20, Flash 3.8 20 and Flash-Lite 200 per Pacific calendar day. These are Mythos Code safeguards, not guaranteed Google quotas; actual Google limits vary by project and tier.
- Thinking menus are model-specific: Hydrogen Default/Low/Medium/High/XHigh; Flash 3.8 Default/Low/Medium/High; Flash-Lite Default/Minimal/Low/Medium/High. The selected level is sent as Gemini `thinkingConfig.thinkingLevel`. The Models API confirms whether the key lists `generateContent` for that model, but it does not return a per-key list of thinking-level entitlements. Thinking levels follow the published model documentation; if a provider rejects a level, the API error is shown and the request is never retried.

## Local Runner

Recipes are built into the application; arbitrary shell commands from a task file are never executed.

Available recipe families:
- Node: npm install/build/test
- Rust: Cargo build/test
- Flutter: analyze and release APK
- Godot: headless project check
- Python: pytest
- Maven: package
- Gradle: APK/JAR
- Tauri: Windows/Android build

Three permission modes are available:
- **Ask everything:** confirm workspace reads, searches, writes, deletes, undo and build/test operations.
- **Ask important:** routine reads and create/update operations are automatic; deletes, builds and undo require approval.
- **Full access:** one explicit opt-in enables allowlisted file operations and build recipes without repeated prompts. Clarification questions are disabled, and Gemini is instructed to make reasonable assumptions. Arbitrary shell commands remain unavailable.

Builds run as the current OS user, with the project's normal file and network permissions; this is not an OS sandbox. The npm install recipe disables lifecycle scripts. Output is streamed to the UI and capped at 128 KiB per stream. A build has a five-minute timeout; process-tree cancellation is not yet implemented.

## File safety

- Paths are relative to the selected project. Traversal, symbolic links and common secret paths are blocked.
- The model has no direct file tools. The app validates its structured proposals and applies them locally according to the selected permission policy.
- Create/update/delete changes are saved with per-file backups. Undo restores the last saved operation batch.
- Attached files are drafts until saved. The app never silently overwrites a same-path project file during folder import.

## Privacy

The project tree (paths only), relevant file contents found by local project search, explicit @-referenced files, selected editor file, project summary, enabled memory and selected skills may be sent to Google Gemini. Search and file reads happen only inside the selected project folder; the app does not upload the entire directory. Local builds run on the user's computer; project code may still be processed by the project's own build tools and package managers.

## Mythos Code 1.2.0 release

This release targets Windows x64 and is built as a native Tauri desktop application. The GitHub release workflow runs frontend tests, TypeScript/Vite production build, Rust tests, and creates the NSIS installer plus the application executable. The installer is unsigned; Windows SmartScreen may show an unknown-publisher warning.

### First launch

1. Install and open Mythos Code on Windows 10/11 x64.
2. Open Code → settings → Gemini API & Code Policy.
3. Add a Google Gemini API key under a local account name. The key is stored in the operating-system credential store, not in the project or Git repository.
4. Run **Refresh model access**, then **Run live test on all 3 models**. The live test makes one model-list request and up to three small generation requests; it consumes provider quota.
5. Open a project folder, choose the permission mode, and send a coding task.

### API compatibility and verification

The app currently calls the Google Gemini Developer API directly using the `x-goog-api-key` header. The configured model IDs are `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.5-flash-lite`. A key can be saved successfully even if its project cannot access one or more models; use the live diagnostic to verify actual generation access. Model availability and thinking-level support are separate checks. No API key is bundled with the installer.

The live diagnostic is not the same as a full coding-task smoke test. A successful model test confirms authentication and text generation, but not every workspace operation or every build recipe.

### Known release limitations

- The Windows installer is unsigned.
- A successful CI build does not replace a real Windows install-and-launch check.
- Build recipes depend on the relevant toolchain being installed on the user's computer. Maven/Gradle projects may produce library JARs rather than executable/fat JARs.
- Local builds run with the current Windows user's permissions and are not an OS sandbox.
- The app's Gemini model availability depends on the provider account, region, model rollout and quota. Run the built-in live test before relying on a model.


## Chat memory import

Open **Memory Vault → Chat** to import a memory profile from another assistant. Copy the extraction prompt, paste it into the other AI, then paste its Markdown response into MythicAI. Imported entries are stored locally as editable memory cards. Each chat request receives a short memory catalog plus only relevant full entries; communication-style entries are included by default. Use `@memory` to ask for a bounded set of saved entries explicitly.

## Dynamic system prompt

Mythos Code builds its system prompt locally for every Send from the selected permission mode, clarification setting and optional user-written additions. The prompt describes the one-shot text-model contract, file path constraints, local Runner allowlist, workspace behavior and whether questions are permitted. Changing these settings does not make a Gemini request by itself.


## Build and Releases workflow

Gemini may recommend one allowlisted build recipe in the same response. Mythos Code starts it after proposed changes are safely saved; Ask Everything and Ask Important show the OS approval dialog, while Full Access allows the recommended recipe without a repeated prompt. This local build does not make another Gemini request.

Before every build, `Releases/` is created if needed. Successful build artifacts (JAR/APK/AAB/EXE/MSI/ZIP) are copied there using unique names; earlier releases are never overwritten. Gradle and Maven wrappers are preferred when present.

Optional Build Monitor, Releases, Project Health, Problems and Activity windows can be shown or hidden from Workspace layout. Their visibility is saved locally. In Code Chat, Enter inserts a new line; Shift+Enter sends. When a build fails, press Tab in the composer to insert the error output into the message.
