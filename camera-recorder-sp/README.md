<div align="center">

# PNC Camera Recorder

### Video recording for Microsoft 365 that saves straight to SharePoint as a permanent record.

**Record with your camera - on a computer or a phone. Save once. It stays. No Azure app registration.**

![Version](https://img.shields.io/badge/version-1.1.0-EF7622?style=for-the-badge)
![Power Apps](https://img.shields.io/badge/Power%20Apps-Code%20App-1F2B3D?style=for-the-badge&logo=powerapps&logoColor=white)
![Storage](https://img.shields.io/badge/Storage-SharePoint-EF7622?style=for-the-badge)
![Records](https://img.shields.io/badge/Records-Write%20Once-1F2B3D?style=for-the-badge)
![Integrity](https://img.shields.io/badge/Integrity-SHA--256-2EA043?style=for-the-badge)
![Deploy](https://img.shields.io/badge/Deploy-Zero%20Touch-2EA043?style=for-the-badge)
![App registration](https://img.shields.io/badge/Azure%20App%20Registration-Not%20Required-success?style=for-the-badge)

[Features](#features) |
[Where recordings go](#where-recordings-go-sharepoint-setup) |
[Compliance design](#compliance-design-immutable-records) |
[Zero-touch deploy](#zero-touch-deployment) |
[Troubleshooting](#troubleshooting) |
[Development](#development)

*Internal tool. Camera-only edition (no screen capture of any kind). It can live in the same environment as the Screen Recorder: separate app, separate environment variables, separate library.*

</div>

---

## Why this app

| | |
|---|---|
| **Built for records** | A saved recording cannot be deleted, edited, renamed, trimmed or re-thumbnailed from the app. The code has no operation that could do it. |
| **Dead simple to save** | After Stop there is one screen: a title, one big **Save to SharePoint** button, a progress ring, then **Open in SharePoint** and **Copy link**. |
| **Proves itself** | Every recording gets a SHA-256 checksum at save time. The player re-hashes the file and shows **Verified** or **Integrity mismatch**. A printable **record certificate** carries the hash. |
| **No app registration** | Every call uses the signed-in user's **own** SharePoint connection. No client IDs, no secrets, no service account. |
| **One double-click** | `Deploy.cmd`, type the Environment ID, done. |

> **Branding.** The app uses the PNC orange (`#EF7622`) and navy palette and the name "PNC Camera Recorder". The logo
> in `src/brand/logo.svg` is a **neutral placeholder** - it is not PNC's mark. Replace the file with the official
> artwork from Brand (or deploy with `-LogoPath`). Nothing in this repository draws or downloads the real logo.

---

## Features

### Recording (camera only)

| Feature | What it does |
|---|---|
| **Camera recording** | Your camera with your microphone. There is no screen capture in this edition - the code contains no `getDisplayMedia` (a unit test checks source and bundle). |
| **Works inside Power Apps** | The camera is recorded directly in the app, on computers and phones. No pop-out window. |
| **Pick your devices** | Camera and microphone lists on a computer; **Front / Back** switch on phones. The live preview is mirrored like a mirror; the recording is not. |
| **Portrait and landscape** | The recording follows the shape the camera delivers. |
| **MP4 first** | MP4 (H.264) where the browser supports it, otherwise WebM (VP9, then VP8). WebM files get their duration written into the file. |
| **Stop, then save** | After Stop you are on the save screen: title and **Save to SharePoint**. The app checks the file silently in the background; it never shows a warning about it. Only a truly empty recording says "Nothing was recorded - please try again". |
| **Self-healing** | A recorder that produces no data is restarted on the next pipeline; one that fails mid-recording is replaced and the parts are joined. |
| **Record with device camera** | When the live camera is not available, the camera app of the device records and the video comes back for saving. **Import video** brings in an existing file. |
| **Filters and soft focus** | Warm, black and white, high contrast; soft-focus edges. Off by default. |
| **Pen, highlighter, laser** | Draw on the picture while recording. |
| **Presets** | **Quick message**, **Training**, **Interview** - one click sets quality, cards, captions and length. |
| **Sound** | Noise suppression and echo cancellation switches, mute while recording, live level meter. |
| **Scheduled start, auto-pause** | Start at a chosen time; optionally pause after four quiet seconds and resume with your voice. |
| **Recording health** | Live meter: frames per second, bitrate, late frames. |
| **Also** | Bookmarks (`B`), live captions and transcript, teleprompter (never recorded), intro / outro cards, burnt-in watermark with name and time, countdown, pause, auto-stop. |

Everything optional is **off** by default and lives under **More options**. Recording consent is required by default,
but it never disables Start: pressing Start without the tick highlights the box.

### Recording modes (new in 1.1)

The Record page starts with three cards. Every mode records through the same pipeline (MP4 / H.264 where the browser
can, else WebM) and is saved exactly like any other recording: written once, SHA-256 sealed, no warning after Stop.
The mode is stored in the record's details file and shown as a badge in the library (with a filter).

| Mode | What you get |
| --- | --- |
| **Standard** (default) | The camera exactly as before. |
| **Testimonial** | 1920x1080 or 1280x720. The person on a brand background - **Navy Gradient**, **Orange Glow** or **Office Blur** (an abstract light-bokeh pattern, drawn by the app). An animated name bar (name, job title, location) slides in at 2 s and stays 8 s; **Show name again** repeats it. Up to five **question cards** (2 s title card, also a chapter). Optional intro / outro card. A consent statement, and the consent box is **always required** in this mode. |
| **Social media** | 9:16 (1080x1920), 1:1 (1080x1080) or 4:5 (1080x1350), camera centre-cropped. Big word-by-word **captions** from live speech (Bold / Minimal / Boxed - hidden where the browser has no speech recognition), logo bug, orange progress bar, optional **hook title** (first 3 s), optional **end card** with call to action and a QR code, lengths 15 / 30 / 60 / 90 s with a countdown ring, safe-zone guides (on screen only). After saving: **Download for social** and **Copy caption text** (transcript plus hashtags). |

**Background replacement (Testimonial).** "Replace my background" cuts the person out with MediaPipe Selfie
Segmentation (`@mediapipe/tasks-vision`, Apache-2.0). The WebAssembly program and the model are files of this app
(`dist/mediapipe/`, about 10 MB, 3 MB compressed); **nothing is loaded from a CDN and no picture leaves the device**.
If the host page forbids WebAssembly (a Content-Security-Policy without `wasm-unsafe-eval`), the files cannot be loaded
or it is too slow to start, the app notices and uses the **Studio frame** automatically: the camera in a large rounded
frame with a soft shadow on the same animated brand background. The setup panel says which one will be used.
Deploy with `-NoBackgroundRemoval` (or build with `CR_NO_MEDIAPIPE=1`) to leave the 10 MB out.

**Branding.** The modes draw with the brand colours, the brand name and the logo file in `src/brand/` only. The
packaged logo is a placeholder (a rounded square with the letters); replace it with the brand-approved file
(`-LogoPath`). No trademark is drawn by code.

### Save, library, player

| Feature | What it does |
|---|---|
| **One-screen save** | Title (prefilled), optional tags and category, **Save to SharePoint**. Trim and thumbnail live under **More options** and are only possible **before** saving. |
| **Library** | Grid or list, search (titles, tags, transcript), filters, favourites, playlists, replies. No delete, no edit. |
| **Player** | Chapters, transcript, notes, speed, GIF export, download, integrity badge, retention label, **Open in SharePoint**. |
| **Share** | Direct link, organisation link, Teams, e-mail, QR code. Links are view-only. |
| **Request a recording** | Create a link or e-mail that opens the recorder prefilled with what you need (`?request=...`). |
| **Record certificate** | A printable page: title, owner, time, duration, SHA-256, SharePoint path, retention label. |
| **Phones and tablets** | Fully supported, including recording: front / back camera switch, upright or sideways, in the Power Apps mobile app or a browser. If the app view does not expose the live camera, **Record with device camera** opens the camera app and brings the video back. |

---

## Where recordings go (SharePoint setup)

The app decides in this order, so most people never choose anything:

1. **Administrator preset.** The deploy script asks one optional question - *SharePoint site URL to store recordings
   (press Enter to let the app find or create it)* - or takes `-SiteUrl` / `-LibraryName`. The answer is written to
   `src/config/storage.json` and baked into the build. If the library is missing, the first user with site-owner rights creates it by opening the app.
2. **Auto-discovery.** Without a preset the app scans the sites the user's connection offers for a library called
   **Camera Recordings** that holds the marker file `_camerarecorder.json`. If exactly one is found, it is used.
3. **Three-step wizard.** "Where should recordings be saved?" - pick a site (search, recent sites, or paste an address), then
   **Use an existing library** or one click on **Create a Camera Recordings library for me**. Creating needs site-owner
   rights; when SharePoint refuses, the wizard says so and suggests asking the site owner or picking an existing library.

The choice is remembered per user on the device and in the marker file, and can be changed in **Settings > Storage**
(not when an administrator preset is in place).

### Layout in the library

```
/Camera Recordings/
  _camerarecorder.json                      marker: "the app saves here"
  jane_doe_pnc_com/                         one folder per user (sign-in name, letters and digits only)
    _index.json  _settings.json  _playlists.json      helper files (the only files the app ever overwrites)
    _audit/2026-12-16T09-30-00-000Z-ab12.json         append-only audit batches
    2026/12/
      rec-20261216-093000-x7k2p1.webm       the recording
      rec-20261216-093000-x7k2p1.json       sidecar: metadata, thumbnail, SHA-256
      rec-20261216-093000-x7k2p1.note-<time>.json     a note added later (a NEW file)
```

The library lists only the signed-in user's folder. What other people can see is decided by SharePoint permissions on
the library, not by the app.

**Permissions to grant:** users need to **add** items to the library. For real write-once behaviour create a
permission level with *Add Items* + *View Items* (no *Edit*, no *Delete*) and use it on this library.

---

## Compliance design: immutable records

| Rule | How the app implements it |
|---|---|
| **A saved recording cannot be changed or deleted** | There is no delete, bulk delete, edit, rename, trim-after-save, thumbnail-after-save, repair or replace. The connector layer has **no** update / delete operation in its table and refuses any operation whose name or verb would change content (`src/services/connector.ts`). |
| **REST calls are allow-listed** | "Send an HTTP request to SharePoint" goes through `src/lib/spguard.ts`: GET, create library, create folder, write a helper file whose name starts with `_`, apply a label, create a share link. Everything else is refused before it leaves the app. |
| **Tested** | `npm test` checks the operation table, every source file and the built bundle for delete / update operations and changing verbs. The dev fake SharePoint also counts violations; the end-to-end tests assert zero. |
| **Decide before saving** | Title, tags, trim and thumbnail are set on the review screen, which states: *After saving, this recording becomes a permanent record and can't be changed or deleted from the app.* A confirmation follows. |
| **Integrity** | SHA-256 of the video is stored in the sidecar. After upload the file is read back and compared (up to 32 MB; larger files are checked by size). The player re-hashes on open. |
| **Audit log** | Append-only: every batch of events is a new file `_audit/<timestamp>-<id>.json`. Nothing is rewritten. The Settings page shows the log and exports CSV; there is no "clear". |
| **Notes and replies** | New, separate items. A note is its own file next to the recording; a reply is a new recording linked to its parent. The original never changes. |
| **Retention label** | Deploy with `-RetentionLabel 'Name'`: after each upload the app applies that label through SharePoint REST (`SetComplianceTag`) and shows it on the card. **Best effort** - see below. |

**What may still change, by design**

- **Per-user helper files** (`_index.json`, `_settings.json`, `_playlists.json`): the library index, preferences, favourites and playlists. They are conveniences, not records, and can be rebuilt from the sidecars.
- **Copies on this device** are caches. "Clear device copies" removes only those; the SharePoint record stays.
- **Unsaved takes** can be discarded on the review screen. Nothing has been saved at that point.

> **Important - where enforcement really lives.** An app cannot make SharePoint immutable. A user with edit rights can
> still change or delete a file in the SharePoint web UI. Real enforcement belongs in **Microsoft Purview retention
> policies or retention labels** (ideally a label that marks items as a *record*) applied to the library, and in
> **SharePoint permissions** (add-only for users). The app is built so that it cannot be the tool that breaks a record,
> and so that tampering is visible (checksum, certificate, audit trail).

---

## Zero-touch deployment

1. Download or clone this folder to a Windows PC.
2. Double-click **`Deploy.cmd`**.
3. Enter the **Environment ID** (the GUID after `/environments/` in make.powerapps.com). That is the only required input.
4. Optional question: the SharePoint site URL. Press Enter to skip.

The script (`scripts/Deploy-CameraRecorder.ps1`, Windows PowerShell 5.1) installs Node.js and the Power Platform CLI if
missing, signs you in, runs `pac code init`, finds your connections (and opens the browser once to create missing
ones), adds the data sources, writes the storage preset, builds, publishes with `pac code push` as **Camera Recorder**
and puts a shortcut on the desktop. It deploys next to the older "Video Recorder" app and does not touch it.

| Parameter | Meaning |
|---|---|
| `-EnvironmentId <guid>` | Target environment. Prompted if omitted. |
| `-SiteUrl <url>` | Optional. **Not baked into the app.** Only pre-selects this address in the one-time Admin setup and is used to attach SharePoint. |
| `-SolutionName <name>` | Solution to publish into (default `CameraRecorder`). Best effort: needs a pac version with `pac code push --solutionName` and an existing solution; otherwise add the app to a solution by hand (see below). |
| `-LibraryName <name>` | Document library. Default `Camera Recordings`. |
| `-RetentionLabel <name>` | Published Purview retention label to apply after each save (best effort). |
| `-DisplayName <name>` | App name. Default `Camera Recorder`. |
| `-LogoPath <file>` / `-BrandName <name>` | Official logo (.svg / .png) and organisation name. |
| `-SkipPrereqInstall`, `-NoDesktopShortcut` | As named. |
| `-NoBackgroundRemoval` | Leave the background-replacement files (about 10 MB) out of the app. Testimonial mode then always uses the Studio frame. |

### Connectors

| Connector | API | Needed | Used for |
|---|---|---|---|
| SharePoint | `shared_sharepointonline` | **Required** | Create file, get file content, list sites and libraries, send an HTTP request to SharePoint |
| Office 365 Users | `shared_office365users` | Optional | Name, sign-in name and photo of the user |
| Office 365 Outlook | `shared_office365` | Optional | E-mail a link, "Record for a meeting" |

> **Each user uses their own connection. Never use a shared or service connection.** When you share the app, do **not**
> share a connection with it: every user consents with their own account on first launch. SharePoint then records the
> real author of each file and applies that person's permissions. A shared connection would make every recording look
> like it came from one account.

---

## One setting for everyone (Admin setup)

Where recordings are saved is **one setting of the environment**, not part of the app package and not a per-user choice:

| Environment variable (Dataverse) | Meaning |
|---|---|
| `vr_CameraRecorderSiteUrl` | SharePoint site that holds the recordings |
| `vr_CameraRecorderLibrary` | Document library (default `Camera Recordings`) |
| `vr_CameraRecorderRetentionLabel` | Optional Purview retention label |

- The app reads them at every start: **current value, then default value**. (`src/config/storage.json` is only a development fallback.)
- **Nothing set yet:** the first user with the *System Administrator* or *System Customizer* role sees the one-time
  **Admin setup**: pick the site, pick or create the library, optional retention label. The app writes a test file to
  prove access and then stores the values. If the variables do not exist (the app was not imported with a solution),
  the setup creates them.
- **Everyone else** sees "Setup not finished - ask your Power Platform administrator to open the app once". They can
  record; recordings stay on the device and upload by themselves once the setup is done.
- **After that nobody is asked again.** Admins change it in **Settings > Storage > Admin** (with a confirmation);
  for everyone else it is read-only. Diagnostics shows where the setting came from.
- If the Dataverse tables are not part of the app, a banner says so and each user chooses a place as before.

## Move to another tenant (solution export / import)

1. **Put everything into one solution** (make.powerapps.com > Solutions). The deploy script publishes into the solution
   `CameraRecorder` when it can; otherwise open your solution > **Add existing > App > Code app** > *Camera Recorder*.
   Then **Add existing > More > Environment variable** and add the three `vr_CameraRecorder...` variables
   (they exist after the Admin setup has run once in the source environment; or create them by hand as *Text* with exactly these names).
   Before exporting, remove the *current value* from the variables in the solution, so that your site does not travel along.
2. **Export** the solution, managed or unmanaged.
3. **Import** it in the target environment. The import dialog asks you to **map the connection references**
   (SharePoint, Office 365 Users, Office 365 Outlook) and for the **environment variable values**:
   enter the SharePoint site there, or leave it empty.
4. **Open the app as an administrator.** If the site was left empty, the one-time Admin setup appears. Done once.
5. **Share the app.** Users are never asked for a site.

Each user still approves **their own** SharePoint / Office 365 connections on first launch - never give users a shared connection.
Not verified in a real tenant from here: `pac code push --solutionName`, and how the import dialog presents a code app's connection references.

## Troubleshooting

| Symptom | What to do |
|---|---|
| **No camera picture / "The Power Apps frame is blocking the camera"** | Allow camera and microphone for the site (lock icon in the address bar, or the app permissions on a phone). If the host frame blocks the camera, use **Open in its own window** or **Record with device camera** - both are offered on the Record page. |
| **"Nothing was recorded - please try again"** | The recorder got no data at all (camera covered, taken by another app, or stopped). This is the only message that can appear after Stop; the details are in Diagnostics. |
| **Wizard: "could not create the library"** | Creating a library needs site-owner rights. Ask the owner to create a document library named *Camera Recordings*, then choose **Use an existing library**. |
| **Nothing found automatically** | Auto-discovery only sees sites the connector lists (followed and frequent sites) and only libraries with the marker file. Use the wizard and paste the site address. |
| **Watch does not play a saved recording** | Fixed in 1.0.1. The player now hands the video over as a `data:` URL when the host page blocks `blob:` media (Content Security Policy `media-src`), and reads the file from SharePoint three ways (by path, by id, HTTP `$value`). If it still cannot play, the player says why and offers **Watch in SharePoint** (opens the file in SharePoint's own viewer), **Try again** and **Download**. Diagnostics > *Video player source* and the log lines starting with `playback:` show what happened. An administrator can also allow `blob:` under *media-src* in the Power Platform admin center (environment > Settings > Privacy + Security > Content security policy). |
| **"Saved on this device, not in SharePoint yet"** | The upload failed or the file is over the size limit (Settings). Open the recording and press **Try again**; the local copy is kept until the upload is verified. |
| **Integrity mismatch** | The file in SharePoint is not the file that was saved. Print the certificate, keep the audit log and involve Records Management. |
| **Retention label not shown** | The label must be published to the site and the user needs rights to apply it. Diagnostics shows the SharePoint answer. Apply labels by Purview policy instead. |
| **Deploy: SharePoint could not be added** | Run the script again and answer the site question: it then adds SharePoint in tabular form (site + library). |
| **Banner "SharePoint is connected but its actions were not added to this app"** or **"SharePoint is not connected to this app"** | The deployment attached no usable SharePoint data source. Recording still works; recordings stay on the device. Run `Deploy.cmd` again: the script now checks the generated schema and, when the SharePoint actions are missing, asks for the address of **any** SharePoint site (used only to attach the connector, not as the storage place) and adds it in tabular form. Manual form: `pac code add-data-source -a shared_sharepointonline -c <connection id> -d <site url> -t Documents`, then `npm run build` and `pac code push`. |
| **"Local mode" in a deployed app** | Local mode now means only "no connectors at all" (for example `npm run dev`). In a deployed app, open **Diagnostics > Data sources in this app** and send us **Copy diagnostics**. |
| **Start does nothing** | Tick *Everyone being recorded has been informed and agrees*. Start points at the box ("Tick this box to start"). The check can be turned off in Settings > Security. |
| **"Nothing was recorded because the camera stopped before recording began"** | The camera was unplugged or taken away during the countdown or a scheduled wait. Press Start again. |
| **Everything looks tiny or huge** | Settings > Display > **Text size** (90 / 100 / 115 / 130 %). If it is still tiny, reset the browser zoom with Ctrl+0. |
| **Anything else** | **Diagnostics** shows connector operations found, the storage location, the write-once guard, REST calls and a full log. Use **Copy diagnostics**. |

### Verified here, and best effort

Verified in this repository (`npm test`, Playwright against the dev fake SharePoint): camera recording with a fake camera and microphone
(desktop and a 390x844 phone profile, front/back switch, device-camera fallback, a failed playability check), raw-byte upload through the real SDK executor, checksum round-trip, the write-once guard, wizard / preset / auto-discovery flows.

Also verified (1.1): Testimonial with background replacement on and off (and with the WebAssembly files blocked, and
under a CSP without `wasm-unsafe-eval`), lower third and question card by pixel checks on the recorded file; Social
media at 1080x1920 / 1080x1080 / 1080x1350 with captions from stubbed speech events, hook, progress bar, end card and QR.
Not verifiable here: whether the Power Apps host allows WebAssembly (if not, the Studio frame is what users get),
whether `pac code push` accepts the 9.4 MB `.wasm` file (use `-NoBackgroundRemoval` if it does not), the quality of the
browser's speech recognition, and the speed on real phones.

**Best effort until tried on a real tenant** (the REST shapes are the documented ones, but no tenant was available):
creating the library (`POST _api/web/lists`, BaseTemplate 101), applying the retention label
(`items(<id>)/SetComplianceTag`), auto-discovery through `GetDataSets`, organisation sharing links, and the exact
operation names `pac code add-data-source` generates for SharePoint. Diagnostics reports each of them on first run.

---

## Development

```bash
npm install
npm run dev          # http://localhost:5173 - "Local mode", recordings stay in the browser
npm test             # build + unit tests (guard, SHA-256, paths) + upload and download proof with the real SDK executor
```

Dev-only switches (compiled out of production builds):

| URL | Effect |
|---|---|
| `?fakecloud=1` | An in-memory fake SharePoint in the Vite dev server (sites Compliance, Engineering, TeamAlpha). |
| `?fakecloud=noowner` / `strictfolders` / `nolabel` / `nohttp` | No owner rights / folders must exist / label refused / no "Send an HTTP request" action. |
| `?fakecloud=infer` / `respinfo` | File content comes back as `video/mp4` / `video/webm` instead of `application/octet-stream`; `respinfo` also declares response types in the schema (the case the SDK refuses unless the app removes them). |
| `?user=alice` | Pretend to be another signed-in user. |

```
src/services/recorder.ts    camera capture, canvas compositor (filters, soft focus, drawing, cards, watermark), MP4 / WebM
src/services/connector.ts   connector operations (discovery, binary bodies, write-once refusal)
src/services/sp.ts          SharePoint: files, folders, libraries, REST through the guard
src/services/location.ts    preset -> remembered -> auto-discovery -> wizard
src/services/library.ts     save (hash, upload, verify, label, sidecar, index), notes, integrity
src/lib/spguard.ts          the REST allow-list and forbidden operations
src/config/storage.json     storage preset written by the deploy script
tests/                      unit.mjs, upload-proof.mjs
```

Release 1.1.0: recording modes - **Testimonial** and **Social media** next to Standard (see "Recording modes").
New files: `src/services/modes.ts` (all drawing), `src/services/segment.ts` (background replacement, local),
`src/components/Modes.tsx` (picker, panels, preview, live controls), `public/mediapipe/selfie_segmenter.tflite`.

Release 1.0.1 (playback fix): **Watch** in the library plays the video. Most probable cause in the field: the Power
Apps host page does not allow `blob:` URLs for media, so a `<video>` fed with a blob URL shows nothing (the same reason
the earlier "could not check this recording" notice appeared after Stop). The player, the silent check, the trimmer and
the GIF export now fall back to a `data:` URL. Also: three ways to read a file from SharePoint, every response shape of
the SDK decoded (`tests/download-proof.mjs` runs the real SDK executor), declared response types removed from the
read operations in memory, MIME type taken from the file header, a loading state, a clear error with **Watch in
SharePoint**, and `playback:` lines in Diagnostics. Not confirmed on a tenant from here.

Release 1.0.0 (camera edition of Screen Recorder 2.1.0): camera recording replaces screen recording; full phone and
tablet support; no warning after Stop; own environment variables (`vr_CameraRecorderSiteUrl`, `vr_CameraRecorderLibrary`,
`vr_CameraRecorderRetentionLabel`), own marker file (`_camerarecorder.json`), own local storage prefix (`cr-`), own
default library (*Camera Recordings*). Storage, admin setup, write-once guard, checksums, audit, certificate, requests
and solution ALM are unchanged.

If SharePoint is still not detected, send: `power.config.json`; `.power\schemas\appschemas\dataSourcesInfo.ts` and a
file listing of `.power` and `src\generated`; the output of `pac --version` and `pac code add-data-source --help`;
the deploy script's console output; and **Copy diagnostics** from the app. Remove tenant names if you prefer.
