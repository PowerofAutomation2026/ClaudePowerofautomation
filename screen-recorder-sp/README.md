<div align="center">

# 🎬 PowerCapture Studio

### Screen & camera recording for Microsoft 365, built as a Power Apps code app. Deploy it with one double-click.

**Record. Trim. Share. Straight to your own OneDrive. No Azure app registration.**

![Version](https://img.shields.io/badge/version-1.3.0-EF7622?style=for-the-badge)
![Power Apps](https://img.shields.io/badge/Power%20Apps-Code%20App-742774?style=for-the-badge&logo=powerapps&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![OneDrive](https://img.shields.io/badge/Storage-OneDrive%20for%20Business-0078D4?style=for-the-badge&logo=microsoftonedrive&logoColor=white)
![Zero Touch](https://img.shields.io/badge/Deploy-Zero%20Touch-2EA043?style=for-the-badge)
![No App Registration](https://img.shields.io/badge/Azure%20App%20Registration-Not%20Required-success?style=for-the-badge)

[✨ Features](#-features) •
[🚀 Zero-touch deploy](#-zero-touch-deployment) •
[🏗️ Architecture](#%EF%B8%8F-architecture) •
[🔐 Security](#-security--privacy) •
[📱 Mobile](#-mobile) •
[🛠️ Development](#%EF%B8%8F-development) •
[🩺 Troubleshooting](#-troubleshooting)

</div>

---

## 💡 Why PowerCapture Studio?

Recording a quick walkthrough, a training clip or a support video inside a Microsoft 365 organization usually
means installing desktop software, asking IT for an Azure app registration, or uploading files by hand.
**PowerCapture Studio runs inside Power Apps** and avoids all three:

| | |
|---|---|
| 🧩 **Native to Power Platform** | A real Power Apps **code app** (React + TypeScript) that opens from `apps.powerapps.com`, the Power Apps mobile app or a desktop shortcut. |
| 🪪 **No app registration** | Every call goes through the signed-in user's **own connector connections**. No client IDs or secrets, and no admin consent for a custom app. |
| ⚡ **Zero-touch provisioning** | Double-click `Deploy.cmd` and type your **Environment ID**. The script does the rest. |
| ☁️ **Your OneDrive, your data** | Recordings, metadata, settings and the activity log live in **each user's own OneDrive**, so nothing is shared by accident. |
| 🎨 **Polished UI** | Glassmorphism cards, light and dark themes, micro-interactions, keyboard shortcuts, a command palette and a guided tour. |

---

## ✨ Features

### 🎥 Record Studio

| Feature | What it does |
|---|---|
| **3 capture modes** | **Camera**, **Screen**, or **Screen + Camera** with a floating camera bubble that you can move to any corner while recording. |
| **Pop-out screen capture** | The Power Apps player blocks screen capture inside its frame. PowerCapture opens a small **pop-out recorder window**, captures there, and hands the video back to the main app for review and upload. It falls back automatically if the pop-out can't load. |
| **Resolution-proof encoding** | Screen recordings pass through a **fixed-size canvas** and are encoded as **WebM (VP9 → VP8)**, so resizing a window mid-recording never corrupts the file. The WebM duration is written into the file. |
| **Self-healing recorder** | If the browser's recorder fails mid-recording, a new one starts and the parts are joined. Nothing is thrown away: unverifiable results get **Save anyway** and **Download raw file**. |
| **Audio mixing** | Microphone and system/tab audio are mixed into one track with WebAudio. Includes a live **mic level meter**, mute and unmute, and **noise suppression / echo cancellation** toggles. |
| **Quality presets** | Compact 720p (~1 Mbps), HD 720p (~2.5 Mbps), Full HD 1080p (~4 Mbps), with a live MB-per-minute estimate. |
| **Countdown & controls** | 3-2-1 countdown, pause and resume, live timer, auto-stop at a maximum length. Stopping the share from the browser bar ends the recording and keeps it. |
| **📍 Bookmarks** | Press **`B`** while recording to drop a chapter marker (optionally labelled). Markers become clickable chapters in the player. |
| **📝 Live captions** | The Web Speech API transcribes as you talk. The transcript is saved with the recording, is searchable, and is shown beside the player. Click a line to jump there. |
| **🖊️ Draw & laser pointer** | Pen, highlighter and a **fading laser-pointer trail** drawn straight onto the recorded picture. |
| **📜 Teleprompter** | A scrolling script overlay with speed, font size and mirror mode. **It is not recorded.** |
| **🎞️ Intro & outro cards** | Optional animated 3-second title cards (title, presenter, date) in your brand colors. |
| **🎭 Camera styles** | Circle, rounded or side-panel camera, with a brand-colored border and filters (warm, B&W, high-contrast) plus a soft-focus edge effect. |
| **🔏 Watermark & consent** | A burned-in watermark (name and timestamp), and an optional **"I have consent to record"** checkbox that must be ticked before recording starts. |

### ✂️ Review & Save

- **Trim** with a frame-strip timeline and start and end handles, re-encoded right in the browser.
- **🧠 Smart suggestions**: titles, 3–5 tags and chapter names worked out from the transcript with local
  **TF-IDF keyword extraction**. Nothing leaves the device and no AI service is called.
- **🖼️ Thumbnail designer**: pick any frame, add a styled title from three templates, and save it as the cover.
- Title, description, tags, collection and category (Meeting, Training, Demo, Support, Other).
- Sharing default: *Private* or *People in my organization*.
- **📅 Record for a meeting**: lists today's Outlook calendar events and fills in the title, tags and attendees
  (needs the optional Outlook connection).

### 📚 Library

- Grid or list view with thumbnails, duration, size, date, tags and a **sync status badge** (Cloud · Local only ·
  Uploading · Failed + Retry).
- Instant **search** across titles, tags, collections and **transcripts**.
- Filters for category, tag, storage status, ⭐ **favorites** and 🔗 **recently shared**. Sort by date, duration or size.
- **Multi-select bulk actions**: delete, add to a collection, download, open in OneDrive.
- **Drag & drop import**: drop any video file onto the library to bring it in.
- **🎶 Playlists**: ordered playlists that play back to back with auto-advance. Share one as a formatted list of links.
- **💬 Video replies**: record a reply to any recording. The player shows the full reply thread.

### ▶️ Player

- Playback speed 0.5×–2×, **picture-in-picture**, fullscreen.
- YouTube-style keys: `Space`/`K` play and pause, `J`/`L` ±10 s, arrows ±5 s, `F` fullscreen, `<` `>` speed.
- Chapter markers, a clickable transcript, and **timestamped notes** shown on the timeline.
- **🎞️ GIF export**: turn a 5–15 second segment into an animated GIF for chats.
- **"Use this frame as thumbnail"** in one click.

### 🔗 Share Sheet

| Action | Details |
|---|---|
| **Share in OneDrive…** | Opens the file in OneDrive on the web, where OneDrive's own **Share** dialog offers the people picker, permissions and expiry. |
| **Copy link** | A OneDrive sharing link created in **your** name: *Can view* or *Can edit*, for your organization. Your tenant's sharing policy always applies. |
| **Share to Teams** | Opens Teams' share window with the link and title. |
| **QR code** | Generated on the device, so you can open the video on a phone by scanning it. |
| **Copy embed code** | An `<iframe>` snippet for pages that support embedding. |
| **Email** | Sends from your own mailbox with the Outlook connector, or opens a `mailto:` draft. |

### ☁️ Open in OneDrive

On every card, list row, in the player and in the bulk-action bar:
**Open file in OneDrive** (OneDrive's web viewer) or **Open folder location**. The OneDrive address is worked out
from your profile's `mySite`, the item's web URL, a share-link host or your UPN, then cached. Diagnostics shows
which source was used.

### 📊 Dashboard

- A personal greeting with **your name and photo**.
- Stat tiles: recordings, total minutes, cloud storage used, this week.
- 📈 **14-day activity chart**, storage budget meter and **top tags**.
- 🔥 **Recording streak**, **weekly goal** ring and milestone badges.
- 🎉 A celebration on the first save, a **What's new** dialog after each update, and a first-run **guided tour**.

### 🧹 Settings & Storage

- OneDrive folder (default `/Apps/Video Recorder`), keep a local copy, local retention days with auto-cleanup.
- Maximum upload size, default share-link scope, consent requirement and watermark.
- **Cleanup assistant**: largest, oldest and **duplicate** recordings, with one-click delete or *keep only in cloud*.
- **Branding studio**: logo upload, color pickers, live preview and reset to defaults.
- **Activity log**: recorded, uploaded, shared, deleted and settings-changed events, with **CSV export**.

### 🩺 Diagnostics

A built-in health screen for admins and support:

- Each connector operation: **bound** or **missing**.
- Camera, microphone and display-capture availability, plus the iframe permissions policy.
- Supported recording formats and the capture strategy in use.
- Upload method and **last upload check** (byte-for-byte size match), plus a **Repair cloud copies** button.
- Current user, data scope, build version, brand source and a live operation log.
- **Copy diagnostics** puts it all on the clipboard for a support ticket.

### ⌨️ Keyboard First

| Key | Action | Key | Action |
|---|---|---|---|
| `R` | Start / stop recording | `Ctrl` + `K` | Command palette |
| `P` | Pause / resume | `1`–`5` | Jump to page |
| `B` | Drop a bookmark | `?` | Show all shortcuts |

---

## 🚀 Zero-Touch Deployment

> **One file. One question. No app registration.**

```text
1. Copy the folder to a Windows PC
2. Double-click  Deploy.cmd
3. Enter your Environment ID   ← that's it
```

The **Environment ID** is the GUID after `/environments/` in the `make.powerapps.com` address bar.

### What the script does for you

```mermaid
flowchart LR
    A[Deploy.cmd] --> B{Node.js & PAC CLI?}
    B -- missing --> C[Install via winget / dotnet]
    B -- present --> D[Sign in: pac auth]
    C --> D
    D --> E[Select environment]
    E --> F[pac code init]
    F --> G{OneDrive connection?}
    G -- missing --> H[Open the browser on the<br/>right Connections page]
    H --> G
    G -- found --> I[pac code add-data-source]
    I --> J[npm install + build]
    J --> K[pac code push]
    K --> L[🖥️ Desktop shortcut<br/>Edge app window]
```

- ✅ Installs **Node.js LTS** and the **Power Platform CLI** if they're missing.
- ✅ Signs you in and selects the environment.
- ✅ Checks your connections and **opens the exact page** to create any that are missing (OAuth sign-in can't be
  scripted, so this is the one click it needs from you).
- ✅ Builds, publishes and **updates the same app in place** on later runs.
- ✅ Recovers from common `pac` problems: `ApplicationDisplayNameIsInUse`, a UTF-8 BOM in `power.config.json`, and
  code-generation type errors.
- ✅ Creates a **"Video Recorder" desktop shortcut** that opens the app in a clean Edge app window.

### Optional parameters

```powershell
.\scripts\Deploy-VideoRecorder.ps1 -EnvironmentId <guid> -DisplayName 'Video Recorder'
.\scripts\Deploy-VideoRecorder.ps1 -SkipPrereqInstall -NoDesktopShortcut
.\scripts\Deploy-VideoRecorder.ps1 -LogoPath C:\Brand\logo.svg -BrandName 'Contoso'
```

> 💾 Keep `power.config.json` and `.deploy-state\` after the first run. They link the folder to the published app, so
> the next run updates it instead of creating a new one. To upgrade, extract a new release **over** the old folder.

### Requirements

- Windows 10/11 with PowerShell 5.1+ for the deploy script.
- A Power Platform environment with **code apps enabled**.
- Power Apps licenses for users. Code apps and their connectors may need **premium** licensing in your tenant.

---

## 🔌 Connectors

| Connector | API name | Required? | Used for |
|---|---|---|---|
| **OneDrive for Business** | `shared_onedriveforbusiness` | ✅ For cloud storage | Upload video and metadata, list, download, delete, share links |
| **Office 365 Users** | `shared_office365users` | Optional | Name, email and photo; `mySite` for *Open in OneDrive* |
| **Office 365 Outlook** | `shared_office365` | Optional | Email sharing; *Record for a meeting* calendar prefill |

Without any connector the app still runs fully in **Local mode**, keeping everything on the device.

---

## 🏗️ Architecture

```mermaid
flowchart TB
    subgraph Browser["Power Apps player (iframe)"]
        UI[React UI<br/>Dashboard · Record · Library · Settings · Diagnostics]
        REC[Recorder engine<br/>MediaRecorder · canvas compositor · WebAudio mixer]
        LIB[Library service<br/>sync · cache · retention]
        CON[Connector layer<br/>operation discovery · binary fix]
        IDB[(IndexedDB<br/>per-user cache)]
    end
    POP[Pop-out capture window<br/>top-level, getDisplayMedia] -- postMessage + nonce --> REC
    UI --> REC --> LIB
    LIB --> IDB
    LIB --> CON
    CON -- "@microsoft/power-apps SDK<br/>user's own connections" --> OD[(OneDrive for Business<br/>/Apps/Video Recorder)]
    CON --> O365[Office 365 Users / Outlook]
```

### Highlights under the hood

- **🔎 Operation discovery.** Connector operations are found by REST path, verb and normalized operation id in the
  generated `dataSourcesInfo`, so differences in generated method names between `pac` versions don't break the app.
- **🧬 The binary upload fix.** The Power Apps SDK sends a request body as raw `application/octet-stream` bytes only
  when the parameter is marked `format: "binary"`, and the generated OneDrive schema doesn't mark it. Without this
  fix, videos would be stored as base64 text, 4/3 of the real size. PowerCapture marks the parameter at runtime and
  then **checks every upload byte for byte**. A test (`npm run test:upload`) runs the **real SDK executor** and
  confirms the WebM header `1A 45 DF A3` goes out unchanged.
- **☁️ OneDrive is the source of truth.** Each recording is stored as `<id>.webm|mp4` plus an `<id>.json`
  sidecar (metadata and thumbnail). Next to them sit `library.json` (a fast index), `settings.json`, `audit.json` and
  `playlists.json`. A browser refresh, a new device or a cleared cache loses nothing. A **Synced / Syncing /
  Offline / Error** pill shows the state.
- **⏱️ A draw loop that keeps running.** The compositor's frame ticker falls back from a Blob worker to a bundled
  worker, then an audio clock, then page timers, so recording continues while the tab is in the background.

### Project layout

```text
video-recorder/
├── Deploy.cmd                      # double-click entry point
├── scripts/Deploy-VideoRecorder.ps1
├── src/
│   ├── App.tsx / CaptureApp.tsx    # main shell / pop-out capture app
│   ├── pages/                      # Dashboard, Record, Library, Settings, Diagnostics
│   ├── components/                 # Player, ShareSheet, Teleprompter, ThumbDesigner, Playlists, ...
│   ├── services/                   # recorder, library, cloud, connector, binaryfix, identity, ...
│   ├── lib/                        # store, settings, audit, smart (TF-IDF), onedriveUrl, qr, brand, ...
│   └── brand/                      # brand.json + logo files, compiled into the bundle
└── tests/                          # unit tests + real-SDK upload proof
```

---

## 🔐 Security & Privacy

- 🪪 **No app registration and no secrets.** The app holds no credentials. It acts only through connections each
  user creates and consents to.
- 👤 **Per-user isolation.** Every recording, sidecar, index entry and audit entry is stamped with the owner's
  object id. Local caches are separate for each user (`vr-<objectId>`), and only your own items are shown.
- ⚠️ **Never share a connection.** When you share the app, every user must sign in with **their own** account. A
  shared connection would put everyone's recordings in one person's OneDrive.
- 🔗 **Links follow your tenant policy.** Sharing links are created in the user's name, so your organization's
  sharing restrictions, DLP and retention policies keep applying.
- ✅ **Consent and watermark** options for regulated recording scenarios.
- 🧾 **An activity log** of every record, upload, share and delete, exportable to CSV.
- 🧹 **Local retention**: device copies are cleaned up automatically once they're safe in the cloud.

---

## 🎨 Branding

Make it yours in minutes. The brand is **compiled into the bundle**, so nothing is fetched at run time:

| File (`src/brand/`) | Purpose |
|---|---|
| `logo.svg` / `logo.png` | Navigation header, dashboard, tour, title cards, pop-out |
| `logo-mark.svg` (optional) | Compact mark for the collapsed navigation and the phone top bar |
| `brand.json` | `orgName`, `appName`, `primary`, `primaryDark`, `accent`, `footerText` |

The theme (navigation, buttons, charts, focus rings, record button) is derived from `brand.json`. Text on the
brand color automatically picks white or dark for **WCAG contrast**. Users can also override the logo and colors in
**Settings → Branding**; their choices are stored in their own OneDrive.

> Only use logos and colors you're authorized to use. The bundled logo files are neutral placeholders.

---

## 📱 Mobile

Works in the **Power Apps mobile app** and in mobile browsers:

- A responsive layout down to **360 px**, with a bottom tab bar, 44 px touch targets and safe-area support.
- **Camera recording** with a front/back switch and portrait support.
- **Record with device camera**: a fallback that uses the phone's camera app when live capture is blocked.
- **Import video** from the gallery.
- Library, player, sharing, QR codes, playlists and settings all work by touch.
- Phones don't allow web apps to capture the screen, so the Screen modes are hidden there.

---

## 🛠️ Development

```bash
npm install
npm run dev          # Local mode in the browser at http://127.0.0.1:3000
npm run build        # type-check + production bundle
npm test             # unit tests + real-SDK binary upload proof
```

Development-only switches, which are **removed from production builds**:

| URL flag | Effect |
|---|---|
| `?fakecloud=1` | An in-memory "fake OneDrive" that behaves like the SDK on the wire |
| `?user=alice` | Simulate different signed-in users to test per-user isolation |
| `?nobinfix=1` | Turn off the binary fix to reproduce the base64-upload bug |

**Tech stack:** React 19 · TypeScript 5 · Vite 7 · `@microsoft/power-apps` SDK · MediaRecorder · Canvas ·
WebAudio · Web Speech API · IndexedDB · `qrcode-generator` · `gifenc`. All the CSS is hand-written: no UI kit and
no icon packages.

---

## 🩺 Troubleshooting

<details>
<summary><b>Screen recording doesn't start</b></summary>

Allow pop-ups for `apps.powerapps.com` and the app's own address. In the browser's share dialog, pick
**Entire screen** or **another window**, not the Power Apps tab itself. As a last resort, record with
`Win`+`Alt`+`R` or the Snipping Tool and use **Import video**.
</details>

<details>
<summary><b>An upload says "Failed"</b></summary>

The recording is safe on the device. Open **Diagnostics** to see the upload method and the last upload check,
then press **Retry**. Recordings uploaded by older builds as base64 text can be fixed with **Repair cloud copies**.
</details>

<details>
<summary><b>I still see the old version after redeploying</b></summary>

Press **Ctrl+F5** or reopen the app. The version badge in the top bar shows the running build.
</details>

<details>
<summary><b>"Open in OneDrive" opens the wrong place</b></summary>

Add the **Office 365 Users** connection so the app can read your `mySite`. Diagnostics shows which source the
OneDrive address came from.
</details>

<details>
<summary><b>Large recordings don't upload</b></summary>

Each file goes up in a single connector request, so very large files may be refused. The **Max upload size**
setting keeps bigger files on the device with a clear message. Use the Compact preset for long sessions.
</details>

<details>
<summary><b>A connector operation shows as "missing"</b></summary>

Re-run `Deploy.cmd` so the connection is added as a data source, then click **Copy diagnostics** and check the
operations listed for that connector.
</details>

---

## 🗺️ Release History

| Version | Highlights |
|---|---|
| **1.3.0** | Open in OneDrive (file and folder), a rebuilt share sheet, smart titles, thumbnail designer, playlists, meeting prefill, video replies, cleanup assistant |
| **1.2.1** | Raw-byte OneDrive uploads (SDK binary fix), byte-for-byte upload check, Repair cloud copies |
| **1.2.0** | Resolution-proof WebM screen recording, built-in branding, teleprompter, title cards, camera styles, QR, GIF export, notes, streaks |
| **1.1.0** | Pop-out screen capture, OneDrive as source of truth, per-user isolation, trim, bookmarks, live captions, drawing, favorites, collections, bulk actions |
| **1.0.0** | First release: camera, screen and screen + camera recording, library, sharing, zero-touch deploy, mobile layout |

---

<div align="center">

### ⭐ If PowerCapture Studio saves you time, give the repo a star!

<br/>

**Created by Power of Automation — Kirolos**

<sub>Built with ❤️ on Microsoft Power Platform</sub>

</div>
