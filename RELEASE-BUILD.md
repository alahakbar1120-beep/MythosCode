# Windows release build

The `Windows native build` workflow builds the desktop app on Windows, runs the frontend and Rust test suites, verifies the NSIS installer and executable, and uploads both as `Mythos-Code-Windows-x64`.

## Run it

Push the branch to GitHub. The workflow runs on pushes to `main` and `mythos-code/**`, or can be started from the repository’s Actions page with **Run workflow**.

## Download

Open the completed **Windows native build** run, expand **Artifacts**, and download `Mythos-Code-Windows-x64`. The archive contains the NSIS installer and the standalone executable. The installer is unsigned.

The build needs no API key. On first launch, add a Gemini API key under **Settings → Gemini API keys**. Chat and Code can use separate keys and models.
