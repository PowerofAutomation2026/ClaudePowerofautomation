# Video Recorder

A Power Apps **code app** (React 19 + TypeScript + Vite, `@microsoft/power-apps` SDK) for recording the camera,
the screen, or both, and keeping the recordings in the user's own OneDrive for Business.

- **No Azure app registration.** Every cloud call goes through the signed-in user's own connector connections.
- **One-step deploy.** Double-click `Deploy.cmd`; the only thing you type is the Environment ID.
- **Works without a tenant.** `npm run dev` runs everything in *Local mode* (IndexedDB only).

## What it does

| Area | Details |
| --- | --- |
| Record studio | Camera, Screen, or Screen + Camera (camera bubble, pick the corner, movable while recording). Camera and microphone pickers, system/tab audio, mic mute, quality presets (Compact 720p ~1 Mbps, HD 720p ~2.5 Mbps, Full HD 1080p ~4 Mbps), 3-2-1 countdown, pause/resume, live timer, live mic meter, automatic stop after a maximum length. Stopping the share from the browser bar ends and keeps the recording. |
| Review & save | Preview player, title (auto "Recording yyyy-mm-dd HH:mm"), description, tags, category, sharing (Private / My organization). Save, Download or Discard. |
| Library | Grid or list, thumbnail, duration, size, date, tags; search, filter by category / tag / storage status, sort. Status badge per item: Cloud, Local only, Uploading, Failed (with Retry). Player with editable details, Download, Share, Delete. |
| Share | Copy organization link (OneDrive share link), Share to Teams, Email (Outlook connector if added, otherwise a `mailto:` draft). |
| Security & storage | OneDrive folder, keep-local-copy, local retention with clean-up, maximum upload size, required recording consent, burn-in watermark (name + date/time), share-link scope, local audit log with CSV export. |
| Dashboard | Recordings, total minutes, storage used, this week, recent recordings. |
| Diagnostics | Connector operations bound/missing, capture capabilities and permissions, platform, recording formats, current user, operation log, "Copy diagnostics". |
| Import | "Import video" on every platform, "Record with device camera" where live capture is blocked. Both go through the same review / save / upload flow. |

Keyboard: `R` start/stop, `P` pause, `Ctrl+K` quick actions, `1`-`5` pages, `?` shortcut list.

## Deploy (one step)

1. Copy the `video-recorder` folder to a Windows PC.
2. Double-click **`Deploy.cmd`**.
3. Sign in when the browser opens, then paste the **Environment ID** (the GUID after `/environments/` in the
   make.powerapps.com URL).

The script installs Node.js and the Power Platform CLI if they are missing, creates the code app, checks your
connections (and opens the browser on the right page if the OneDrive connection does not exist yet), adds the data
sources, builds, publishes, and puts a **"Video Recorder" shortcut on the desktop** (Edge app window when Edge is
installed, otherwise a normal link).

```powershell
# optional parameters
.\scripts\Deploy-VideoRecorder.ps1 -EnvironmentId <guid> -DisplayName 'Video Recorder' -SkipPrereqInstall -NoDesktopShortcut
```

Re-running the script updates the same app. Keep `power.config.json` and `.deploy-state\` - they link the folder to
the published app. After deploying, share the app in make.powerapps.com; every user works with their own OneDrive.

## Connectors

| Connector | API name | Needed | Used for |
| --- | --- | --- | --- |
| OneDrive for Business | `shared_onedriveforbusiness` | Required for cloud storage | Upload video + metadata, list, download, delete, share links |
| Office 365 Users | `shared_office365users` | Optional | Your name and email (owner, watermark) |
| Office 365 Outlook | `shared_office365` | Optional | "Send email" from the Share panel |

Without OneDrive the app still works, in Local mode.

### Storage layout

For each recording, in the folder from Settings (default `/Apps/Video Recorder`, created automatically):

- `<id>.webm` or `<id>.mp4` - the video
- `<id>.json` - a sidecar with title, description, tags, category, sharing, duration, size, MIME type, owner, creation
  time, the OneDrive file id and a small base64 JPEG thumbnail

The library lists the folder, reads the sidecars and caches them in IndexedDB. Changing the folder in Settings only
affects new recordings; existing files are not moved.

## Mobile (Power Apps mobile app, phones and tablets)

The layout adapts down to 360 px: below 768 px the navigation rail becomes a bottom tab bar, tap targets are at least
44 px, safe areas (notch / home indicator) are respected, and nothing depends on hover.

| Feature | Phone / tablet |
| --- | --- |
| Camera recording | Yes, when the webview exposes `getUserMedia`. Front / Back switch, portrait and landscape. |
| Screen and Screen + Camera | **No.** iOS, Android and the mobile webviews have no `getDisplayMedia`. The two modes are hidden and a note explains why. |
| Record with device camera | Yes. Opens the phone's own camera app (`<input type="file" accept="video/*" capture>`); use it when live recording is blocked. Duration and thumbnail are read from the returned file. |
| Import video | Yes, any video from the device. |
| Review, save, upload | Yes. The maximum-upload setting is enforced: larger videos stay on the device with a clear message. Phone videos are often 100+ MB per minute - use the device camera's lower quality setting or raise the limit. |
| Library, playback, edit, delete | Yes (playback inline). |
| Share | Copy link and Email as on desktop. Teams share is shown as a normal link (pop-ups are blocked on phones). |
| Settings, audit log, diagnostics | Yes. Diagnostics shows the platform and whether screen recording is available. |

Platform limits to know:

- No screen recording on phones and tablets (operating-system restriction).
- Phones pause the camera when the app goes to the background or the screen locks. Keep the app open while recording.
- System/tab audio capture does not exist on mobile.
- Local copies live in the webview's storage; the operating system may clear it when the device runs low on space.
  The cloud copy is the durable one.
- Keyboard shortcuts need a hardware keyboard.

## Requirement assumptions - please confirm

The original requirements email ("Request: Video Recording Application for T...") was **only partly readable**.
Five bullets were visible; only some lead-ins could be read. Everything below is an interpretation:

| Bullet in the email | Readable? | What was built |
| --- | --- | --- |
| 1. **Video Recording** | Lead-in readable, text not | Camera / screen / screen + camera recording with device selection and quality presets |
| 2. **Recording ...** | Partly ("Recording" + unreadable word) | Assumed "Recording controls / management": countdown, pause, resume, stop, timer, max length, review and save |
| 3. (unreadable) | No | **Inferred:** a searchable library with playback and metadata |
| 4. (unreadable) | No | **Inferred:** sharing (organization link, Teams, email) |
| 5. **Security & Storage** | Lead-in readable, text not | OneDrive storage in the user's own account, consent, watermark, retention, upload limit, share scope, audit log |

The audience ("for T...") could not be read either; the app is not tied to a specific team or product. Bullets 3 and 4
are guesses and bullet 2 is half a guess - if the email asked for something else (for example transcription,
Teams-meeting recording, SharePoint storage, approval steps or a retention policy enforced by IT), that is **not** in
this version. Mobile support, zero-touch deployment and "no app registration" were stated separately and are covered.

## Troubleshooting

- **Camera, microphone or screen blocked inside Power Apps.** The app runs in an iframe of the Power Apps player; if
  that frame does not pass the permission through, the browser never asks. The app detects this and shows
  **Open in its own window**. Note: in that separate window the Power Apps connection bridge may be unavailable, and
  the browser keeps a separate local store for it - record there, press **Download**, and bring the file back with
  **Import video** inside the app. On phones use **Record with device camera**.
- **"Screen sharing was not started".** The share dialog was cancelled. Press Record again and choose a screen, window
  or tab. Tick "Share audio" there to capture system/tab audio.
- **Upload fails or the file is too large.** Recordings over the limit in Settings (default 100 MB) stay on the
  device. Connector uploads send the whole file in one request (base64), so very large files can fail or time out;
  lower the quality preset or the maximum length. Failed uploads keep the local copy and show **Retry**.
- **Uploaded file does not play from OneDrive.** The upload body shape did not match what the connector runtime
  expects. The app checks the stored size after every upload and switches shape automatically; you can also switch it
  by hand in Diagnostics ("Switch shape"). The single function to change is `encodeBinary` in `src/services/cloud.ts`.
- **Something is "Missing" in Diagnostics.** The connector was not added, or its operation is named differently in
  your tenant. Re-run `Deploy.cmd`; if it stays missing, press **Copy diagnostics** and send the text. Operation
  matching rules live in `OPS` in `src/services/connector.ts`.
- **Share link fails.** Your organization's sharing policy may forbid the chosen scope (Settings > Share-link scope).
- **Recording stops in a background tab.** Screen + camera and watermark recordings are driven by a Web Worker timer
  and keep running; if the browser discards the tab entirely (memory saver), exclude the site from tab sleeping.

## Development

```bash
npm install
npm run dev      # http://127.0.0.1:3000 - Local mode, no connectors
npm run build    # tsc --noEmit && vite build
```

| Path | Purpose |
| --- | --- |
| `src/services/connector.ts` | Discovers connector operations from `.power/schemas/appschemas/dataSourcesInfo.ts`, calls them through the SDK |
| `src/services/cloud.ts` | OneDrive / Office 365 operations, binary encode / decode |
| `src/services/library.ts` | Library state, IndexedDB + OneDrive sync, upload, share, retention |
| `src/services/recorder.ts` | Capture, canvas compositing, audio mixing, MediaRecorder, import |
| `src/pages/*`, `src/components/*` | UI |
| `src/styles.css` | All styling (no UI library, inline SVG icons) |

`src/generated` (created by `pac code add-data-source`) is excluded from type-checking and not imported.
