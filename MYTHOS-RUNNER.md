# Mythos Code — task files and local runner

## Intended workflow

1. Open a real project folder in the desktop app.
2. When prompted, attach an additional folder containing task specifications, design references or source modules. You can attach more folders later.
3. Attached text files are imported as local drafts under \`attachments/<folder-name>/...\`; they do not overwrite project files. Use **Save all** to copy them into the selected project. Existing paths are preserved and conflicts are skipped.
4. Write a Markdown task file, for example \`task1.md\`.
5. In Code Chat, send \`выполни task1.md\`. If several files share that name, send the full relative path.
6. Mythos Code reads the task file and sends one request to the selected Gemini model. Gemini returns a summary and proposed file changes.
7. Review the proposals, apply them to drafts, then use **Save all**. Every disk write has a local backup.
8. Select a predefined Build & Test recipe and press **Run build**. The local runner asks for OS approval and shows the running/completed state and captured output.

## Local runner contract (1.4)

- The Runner is a Rust module. The model requests actions; the application validates and performs them inside the selected project folder. Supported operations: read, create, edit, delete, move/rename, make folder, list, search, run command, install dependencies, run tests, build, download and unpack archive.
- Commands run from the project root through `cmd.exe /D /S /C` on Windows or `/bin/sh -c` elsewhere. Timeouts stop the process tree, each output stream is capped at 128 KiB, and Stop cancels the running command.
- Downloads check the HTTP status, the size and the saved file. A downloaded executable is never started. Archives are unpacked only inside the project, without links, with a size limit.
- Every operation writes a line to `runner-audit.jsonl` in the app data folder and sends real events to the Activity Log.
- A normal Code Send makes exactly one model request. Agent Mode, when a key opts in, makes one real request per adaptive step and the reply shows the real count. Local Runner actions make no model request.
- Each Code Send uses a one-use request ID in the native backend; duplicate calls with the same ID are rejected and there are no automatic retries.
- A clarification card is returned in that same response. Sending the answers is a new Send and consumes one additional request from the same account/model cap.
- Project search, file reads, project summary reads/writes, apply/delete operations and build/test recipes are local and do not call Gemini.
- Only application-defined recipes can be run. A task file cannot add shell commands or grant execution permission.
- Build and test processes run as the current OS user, with the project's normal file and network permissions. They are not a hardened sandbox.
- **Ask everything** confirms reads, searches, writes, deletes, undo and builds.
- **Ask important** performs routine reads and creates/updates automatically; deletes, builds and undo require approval.
- **Full access** requires one explicit opt-in, then applies allowlisted writes, deletes and builds without repeated prompts. It disables clarification questions.
- The current npm install recipe uses \`--ignore-scripts\` to disable package lifecycle scripts.
- Captured stdout/stderr is capped; long-running builds have a five-minute timeout.
- Build status and stdout/stderr stream live. A five-minute timeout stops the direct process; child processes may need to be stopped manually.

## Available recipes

- Node: \`npm_install\`, \`npm_build\`, \`npm_test\`
- Rust: \`cargo_build\`, \`cargo_test\`
- Flutter: \`flutter_analyze\`, \`flutter_build_apk\`
- Godot: \`godot_check\`
- Python: \`python_test\`
- Maven: \`maven_build\`
- Gradle: \`gradle_apk\`, \`gradle_jar\`
- Tauri: \`tauri_windows\`, \`tauri_android\`

A recipe is available only when its required project manifest and platform wrapper are present.


## Model controls and quotas

The Code model selector uses these model-specific thinking levels:
- Hydrogen: Default, Low, Medium, High, XHigh
- Flash 3.8: Default, Low, Medium, High
- Flash-Lite 3.5: Default, Minimal, Low, Medium, High

Thinking selection maps to Gemini `thinkingConfig.thinkingLevel`; Default omits the explicit level. API model discovery verifies that the chosen key lists `generateContent` for the model. It cannot independently report support for each thinking level.

Default local protective daily caps are 20 for Hydrogen, 20 for Flash 3.8 and 200 for Flash-Lite 3.5. They are editable and separate by account/model. These are local app limits, not guaranteed Google quotas; check the Google AI Studio project rate limits for the actual provider allowance.

## Interactive clarification and system prompt

The clarification toggle is in Code settings. When disabled, the system prompt tells Gemini to proceed with reasonable assumptions. Full Access always disables questions. The system prompt is rebuilt locally for each Send based on permissions, the toggle and optional custom instructions. This does not create any extra model calls.


## Build and chat workflow additions

Gemini may return a recommended recipe in the same response. The app starts that allowlisted recipe after safe changes are saved; Ask Everything and Ask Important require OS approval, while Full Access can run it without another prompt. This is still one Gemini request; the local build consumes none.

`Releases/` is created before each build. Successful JAR, APK, AAB, EXE, MSI and ZIP outputs are copied there without replacing earlier versions. Gradle/Maven wrappers are preferred.

Optional Build Monitor, Releases, Project Health, Problems and Activity windows are independently hideable and their visibility is persisted. In Code Chat, Enter inserts a newline, Shift+Enter sends, and Tab inserts the latest build error when the error suggestion is visible.
