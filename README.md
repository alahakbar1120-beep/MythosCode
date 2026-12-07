# MythicAI

Mobile-first AI workspace for Android and Windows. Private project.

## Stage 6 / 6 — Technical preview

MythicAI uses React, TypeScript, Vite and Tauri 2. Chat supports streamed answers, conversation branches and HTML artifacts.

### Choose a chat provider

- **ChatGPT.** In the native app, choose **Continue with ChatGPT** and finish signing in with OpenAI in your browser. The app reports browser, verification and model-loading stages. You can cancel sign-in. If the browser does not return in three minutes, close that tab before retrying. A verified identity can be signed in without model access. Cloud responses require explicit ChatGPT plan-usage permission. Supported open-source and locally run integrations may be eligible on Free; account eligibility and usage limits still apply. The app keeps credentials in memory for the current session.

The web preview is an interface preview only. Use the Windows or Android build for ChatGPT authorization. See [Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart).

### Windows Code mode
- Native selection of one project directory.
- List, read, create and replace bounded UTF-8 project files, including nested folders.
- Always ask: approve each file operation.
- Ask for important actions: reads are automatic, writes require confirmation.
- Full workspace access: automatic project file reads and writes, not unrestricted machine access.
- Builds and dependency installation require separate native approval in all modes. Supported recipes include npm, Cargo, Gradle APK/JAR and Tauri builds, when the project and installed toolchain support them.
- Approved build scripts run as the current OS user, outside a true OS sandbox. Only run trusted projects. No administrator escalation or unrestricted model-generated shell commands. Stop prevents further agent rounds but an already-approved build may finish.
- Agent is limited to 12 model/tool rounds per task. Native activity log reflects requests and real tool results. Text files sent to the model may leave the device. Common secret paths and symbolic links are blocked, but review sensitive source files before approving reads.

### Stage 4
- Import individual text files, folders or ZIP archives into chat. ChatGPT receives extracted text up to 512 KiB per message. Local chat has a smaller context window and keeps the text on the device.
- Code workspace: drag/drop and import supported text into a local copy or as drafts in a native project. Existing paths are preserved, no disk writes on drop. Export loaded files to ZIP. Local draft rename and removal do not alter original files.
- ZIP limits: 8 MiB compressed and accepted uncompressed content, 512 KiB per file, 250 files; protected paths and common secrets are skipped. Binary assets and empty folders are not preserved.
- Editable HTML artifact source with preview and ZIP export. Conversation settings, custom instructions, skill editing/activation, chat/project renaming.
- Build recipe selector, scoped permissions unchanged. Native build and OAuth remain unverified.

### Stage 5
- Render Markdown, GFM tables, math and fenced code in chat and agent responses; copy and download code snippets. Raw HTML and automatic external images are not rendered as messages.
- Chat branching for editing a prompt or regenerating an answer without deleting the existing conversation. Reattach original files if needed when editing a prompt.
- Preserve streamed text when stopping, recover interrupted responses after restart, and avoid forced scrolling when the user reads earlier messages.
- Save edited HTML artifacts locally, and confirm before discarding unsaved edits.
- Refined theme typography and controls, live agent action labels based on tool events, and Ctrl+S in the editor.
- Native build/OAuth/device verification is still pending; these are UI and frontend refinements.

### Stage 5.1 — reference design and phone-to-PC Work
- Mobile Claude and ChatGPT-inspired layouts use the provided screenshot palettes, a centered greeting, compact/expanded composer, bottom navigation hidden during typing, activity summary, model/reasoning picker and grouped searchable settings. English only.
- Work link is an experimental WebRTC data channel with manually exchanged offer/answer codes. No signaling server or TURN relay is configured. Pair privately with a trusted device; pairing shares recent Code sessions, notes and skills, but not normal Chat history or credentials.
- Phone can view recent Code turns and send a task request to the PC. Each remote task must be approved on the PC and stays within its selected project and existing file/build permission rules. No unattended remote shell, screen control or administrator access. Disconnect stops new remote requests; an already approved task may continue on the PC.
- Code conversations and user-authored per-session memory persist separately from normal Chat and its own memory. Recent history is bounded; older sessions and long answers may be omitted or truncated in phone snapshots.
- Shared skills are manually synchronized with review. On Windows, choose a native project in Code, then use Skills > Save to PC project to write actual .mythic/skills/<name>/SKILL.md files. Imported instructions are disabled until reviewed. Skills and project copies are not automatically deleted or reconciled.
- WebRTC pairing, native disk operations, physical device UX, authentication and native builds are not yet validated end-to-end. This is an additional design/integration iteration before Stage 6, not the final release.

### Stage 6
- Type /name to invoke an enabled shared skill; suggestions appear in Chat, Code and paired Work. Only explicitly invoked skills are sent. The actual SKILL.md project import/export remains available.
- Type @name to include an enabled read-only source. Connectors currently support local text document collections and public GitHub README files. Sharing requires explicit confirmation. Hosted ChatGPT connectors and private-service OAuth are not implemented.
- Memory vault: editable, pausable and removable user-authored cards separated into Chat and Code scopes. Code retains per-session notes. No automatic memory extraction or ChatGPT account-memory access.
- In-memory OAuth renewal, response size bounds and improved cancellation. The issued ChatGPT client registration is saved locally and reused across launches; access and refresh tokens remain in memory only. Direct plan access remains restricted to eligible accounts; no Codex or unofficial endpoints.
- Native builds run in GitHub Actions; Windows EXE is unsigned, Android ARM64 debug APK is a test package. Successful compilation does not prove sign-in or pairing on real devices.
- Native build status and physical-device validation should be checked before treating 0.6.0 as a release.

### Run
Web UI preview:
```sh
npm install
npm run dev
npm run build
```

Native Windows development (requires Rust and Tauri system prerequisites):
```sh
npm install
npm run tauri -- icon assets/icon.svg
npm run tauri -- dev
```

Manual Windows build is configured in GitHub Actions as **Windows native build**. It produces an unsigned executable when the workflow succeeds. Android native packaging and Android-specific file access are still pending. Text and ZIP attachments are supported locally; image generation remains unavailable. Native folder drop and mobile export must still be verified. Builds and OAuth must be tested before describing the app as production-ready.

## Roadmap
1. Mobile design and interactions.
2. Windows design and Chat / Code workspace.
3. Native provider and bounded tool integration prototype.
4. Functional refinements, file/folder management, settings.
5. Visual and functional polish across platforms.
6. Agent hardening, technical fixes, native build validation.

Official references: https://developers.openai.com/siwc/token-sharing-open-source and https://v2.tauri.app/


## 0.6.4 Android background behavior
Cloud-only chat. Android uses an opt-out foreground service while a response is active and during browser sign-in. Completion alerts are opt-in and omit the response text. Force-stop, device shutdown, and Android process eviction can interrupt work; live device testing is required. Dynamic registration still uses the required loopback callback; a separate verified HTTPS App Link and registered public client are prerequisites for a direct mobile OAuth integration.
