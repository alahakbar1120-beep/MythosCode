# Mythic Code

Mythic Code is a Windows-first Gemini coding workspace. Chat and Code use separately selected Google AI Studio API keys. Keys are stored in the operating-system credential store.

## How it works

- **Chat:** one Gemini `generateContent` request for each Send. Chat keeps local history, attachments, instructions and selectable model settings.
- **Code:** one structured Gemini response for each task. Mythic Code validates the response, applies approved file operations inside the selected project, and runs only its predefined build recipes. Clarification answers are a new Send and use a new model request.
- **Project access:** files are limited to the selected folder. Permission mode controls changes and build execution. The model has no direct filesystem or shell access.
- **API keys:** add multiple named keys, select different keys for Chat and Code, test access, or remove a saved key in settings.

The app uses named Gemini API key profiles stored in the operating system credential vault.

## Run locally

Install Node.js 22 and the Rust toolchain required by Tauri 2. Then run:

```bash
npm install
npm run build
npm test
npm run tauri -- dev
```

On first use, add an API key from Google AI Studio in **Settings → Gemini API keys**. Chat and Code each have their own selected key and model settings.

## Windows build

The **Windows native build** GitHub Actions workflow builds the Windows app, runs frontend and Rust tests, and uploads the NSIS installer and executable as the `Mythos-Code-Windows-x64` artifact.

See [README-MYTHOS.md](README-MYTHOS.md) for the Code workflow and [RELEASE-BUILD.md](RELEASE-BUILD.md) for release steps.
