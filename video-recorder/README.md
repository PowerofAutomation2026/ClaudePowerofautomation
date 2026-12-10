# Video Recorder

A Power Apps **code app** (React 19 + TypeScript + Vite, `@microsoft/power-apps` SDK) for recording the camera,
the screen, or both, and keeping the recordings in the user's own OneDrive for Business.

- **No Azure app registration.** Every cloud call goes through the signed-in user's own connector connections.
- **One-step deploy.** Double-click `Deploy.cmd`; the only thing you type is the Environment ID.
- **Works without a tenant.** `npm run dev` runs everything in *Local mode* (IndexedDB only).
- **Private per user.** Each person uses their own connections and sees only their own recordings.
- **Brandable.** Your organisation's logo and colours live in `src/brand` and are compiled into the app (see [Branding](#branding)).

## What is new in 1.3.0

**Open in OneDrive, a Share that always answers, and a set of new tools.** No new connector and no app registration:
everything still runs on the signed-in user's own connections.

- **Open in OneDrive** - next to Download on every card and list row, in the player and in the multi-select bar:
  *Open file in OneDrive* (web viewer) and *Open folder location*. The address is built without any extra API:
  `https://<tenant>-my.sharepoint.com/personal/<user>/_layouts/15/onedrive.aspx?id=<file>&parent=<folder>` (folder:
  `?id=<folder>&view=0`). The personal-site base is taken from the first source that is available, in this order:
  `mySite` from Office 365 Users, a web URL in a connector answer, the host of a sharing link, and last the sign-in
  name (`*.onmicrosoft.com` only). It is cached per user and Diagnostics shows which source was used ("OneDrive web
  address"). If nothing can be derived, `https://www.office.com/launch/onedrive` opens with a notice.
- **Why Share did nothing before, and the fix.** Three causes were found in the code: (1) `CreateShareLinkV2` takes a
  Graph `createLink` body with lower-case values (`{"type":"view","scope":"organization"}`) but the app sent
  `View` / `Organization`; (2) "Share to Teams" opened its window after waiting for the link, so the browser blocked
  it silently; (3) the share panel was rendered below the fold of the player. Now V1 (query parameters, capitalised)
  and V2 (JSON body, lower-case) are each called in their own shape, the other one is tried on failure, and every
  failure is shown in the share sheet with the operation name, both attempts and the connector's answer (**Copy
  details**).
- **Share sheet.** The main button is **Share in OneDrive...**; below it: copy link (can view / can edit, with the
  scope shown), Share to Teams, e-mail (Outlook connector, else `mailto:`), QR code and **Copy embed code**. Cards
  show a **Shared** badge with the scope, and the library has a **Recently shared** filter (30 days).
  - *What is verified and what is not:* OneDrive's own sharing dialog cannot be embedded or opened by URL without an
    app registration - `sharedialog.aspx` needs list and item ids the connector does not return, and there is no
    documented URL parameter that opens the Share pane. So the button opens the file in the OneDrive web viewer and
    shows the hint "Click Share in OneDrive to invite people". The URL building is unit-tested; how these addresses
    behave in your tenant has **not** been verified. The embed code (`embed.aspx?UniqueId=<guid>`, GUID read from
    the file's ETag) is a best effort too. The connector offers organization and anonymous links only; for specific
    people use the OneDrive dialog.
- **Smart titles, tags and chapters** - suggested on the device from captions and bookmarks (TF-IDF, no service);
  one click applies a chip.
- **Thumbnail designer** - pick a frame, add a title, choose Banner, Bold, Side or Frame only, save as thumbnail or
  download a PNG.
- **Playlists** - ordered lists that play back to back, stored in `<folder>/playlists.json`; share as a list of
  links (copy or e-mail).
- **Record for a meeting** - when the Outlook connector offers a calendar-view operation, today's meetings are listed
  on the Record page; picking one fills in title, tag and attendees (offered again in the share sheet). Hidden when
  the operation is not bound.
- **Video replies** - *Record a reply* in the player; replies are shown as a thread on both recordings.
- **Cleanup assistant** (Settings > Storage) - largest, oldest and duplicates (same size and duration), with Delete
  or *Keep only in cloud*.
- **Polish** - button press, card lift, shimmer loaders and an animated empty state; all of it is switched off by
  `prefers-reduced-motion`.
- **Tests** - `npm run test:unit` (URL builders with dotted, hyphenated, apostrophe and custom-domain sign-in names;
  smart suggestions) and `npm run test:upload`; `npm test` runs both.

## What is new in 1.2.1

**OneDrive uploads are now stored as real video files.** In 1.2.0 OneDrive received the base64 *text* of a recording
(for example 2,410,008 bytes for a 1,807,471-byte file), so the upload check failed.

- **Cause, read from the SDK source** (`@microsoft/power-apps` 1.6.1,
  `dist/internal/data/core/data/executors/connectorDataOperationExecutor.js`): the body of a connector operation is
  only sent as raw bytes when its body parameter in `dataSourcesInfo` says `format: 'binary'` **and** the value is a
  base64 string - `if (bodyParam.format === 'binary' && typeof value === 'string') { return base64ToUint8Array(value); }`
  followed by `return JSON.stringify(value);` for everything else (a Blob, Uint8Array or `{"$content"}` object
  included). The executor then sets `'Content-Type': 'application/octet-stream'` and `runtimeDataClient.js` wraps the
  bytes in `new Blob([config.body], { type: 'application/octet-stream' })`. The schema generated for OneDrive
  `CreateFile` / `UpdateFile` did not carry that marker.
- **Fix:** at start-up the app marks the body parameter of `CreateFile` and `UpdateFile` as `format: 'binary'` in the
  in-memory schema it hands to the SDK (`src/services/binaryfix.ts`) and always sends a base64 string. Nothing changes
  in OneDrive, the connector or the deployment. The SDK dependency is now `^1.6.1`, the first version checked to have
  this path.
- **Proof:** `npm run test:upload` runs the real SDK executor from `node_modules` against a mocked Power Apps host and
  asserts that the request body is an `application/octet-stream` Blob with exactly the bytes of the recording (same
  length, WebM header `1A 45 DF A3`). The same test reproduces the 2,410,008-byte result without the fix.
- **Every upload is still verified** by the size OneDrive reports. If it ever differs, the corrupt cloud file is
  deleted again, the recording stays on the device and **Retry** is offered.
- **Repair cloud copies** (Diagnostics): finds recordings an older version stored as text (about 4/3 of the real size)
  and replaces them - from the local copy when there is one, otherwise by downloading, decoding and uploading again.
  Such files also keep playing inside the app before they are repaired. A repaired file gets a new share link.
- **Diagnostics** shows the upload mechanism in use and the result of the last upload check.
- **Large files:** the OneDrive for Business connector offers no chunked upload operation, so a recording is still
  sent in one request and the maximum upload size setting (default 100 MB) stays in place.

## What is new in 1.2.0

**Fixed**

- *Screen recordings from the pop-out were "not playable".* Root cause, reproduced in Chromium with the old code:
  screen-only recordings fed the display-capture track **directly** into the MP4 (H.264) encoder. A shared screen or
  window changes its resolution while it is being recorded (a window is resized, the capture settles on its real
  size, another monitor is picked). Chrome's MP4 writer stores one picture size for the whole file, so every frame
  after the change is undecodable (`PIPELINE_ERROR_DECODE` at the moment of the change) - the file had bytes but did
  not play. The same recording as WebM plays. What changed:
  - Screen and Screen + Camera **always** go through a fixed-size canvas (the preset size, letterboxed), so the
    encoder never sees a resolution change, an odd frame size or a variable frame rate.
  - Display capture is encoded as **WebM** (VP9, then VP8, with Opus). MP4 is only used for camera-only recordings
    (and as the very last fallback).
  - The WebM duration, which browsers leave out, is written into the file, so players can seek.
  - `MediaRecorder` errors are logged. A recorder that dies mid-recording is replaced by a new one and the parts are
    joined when you stop.
  - **A recording is never thrown away.** If the window cannot verify the file (for example a hidden window that
    defers media loading), it still goes to Review with **Save anyway**, **Download raw file** and **Check again**.
  - The draw loop no longer depends on one timer: inline worker, then a same-origin worker file (`ticker.js`), then
    the audio clock, then page timers. The audio clock keeps full frame rate in hidden and minimised windows even
    when the host's content security policy blocks workers.
  - Microphone and system audio are mixed into one track (verified by a test that finds both tones in the file).
- *The brand did not show.* The organisation name, colours and logo used to be fetched at run time
  (`brand/brand.json`), which the Power Apps host can block. They are now **compiled into the bundle** from
  `src/brand`, so the app and the capture pop-out always show "PNC Video Recorder" and the logo.
- *Updates were easy to miss.* A **What's new** dialog appears once per user after an update, a version badge sits in
  the top bar, and the tour runs once more for existing users. Diagnostics shows the build version, where the brand
  comes from and whether the dialog and the tour have been shown.

**New**

- **Light theme by default**, with the brand colour used boldly (navy navigation and hero, primary-colour buttons,
  active states and charts). The dark theme is one click away; existing users are moved to light once.
- **Teleprompter**: a scrolling script over the picture, never recorded; speed, text size, mirror mode.
- **Branded intro / outro cards**: optional three-second animated cards (title, presenter, date) drawn into the video.
- **Camera styles**: circle, rounded rectangle or a full-height side panel; brand-colour border; filters (warm,
  black-and-white, vivid); noise-suppression and echo-cancellation switches.
- **Laser pointer** next to the pen and highlighter: a glowing trail that fades by itself.
- **QR code** of the organization link in the share panel, generated on the device (`qrcode-generator`, MIT).
- **GIF export**: 5, 10 or 15 seconds from the player position as an animated GIF (`gifenc`, MIT).
- **Notes and reactions** pinned to moments of a video, stored in the sidecar, shown as markers under the player.
- **Streak and weekly goal** on the dashboard, with a few milestone badges.

**If you still see the old version** after deploying: hard refresh (`Ctrl`+`F5`) or close and reopen the app. The
script and stylesheet names contain a content hash, so a fresh `index.html` always loads the new files; only a cached
`index.html` can keep the old ones. The version badge and Diagnostics > Build show what is running.

## What is new in 1.1.0

**Fixed**

- *Screen recording recorded nothing inside Power Apps.* Root cause: the Power Apps player embeds the app in an iframe
  that delegates `camera` and `microphone` but **not** `display-capture`, so `getDisplayMedia()` is refused by the
  browser's permissions policy. Screen and Screen + Camera now record through a small **pop-out window** (see
  [Screen recording inside Power Apps](#screen-recording-inside-power-apps)). The recorder itself was hardened too:
  the display stream is recorded directly when nothing has to be drawn on it, the Web Worker ticker falls back to
  page timers when it is blocked or silent for 500 ms, recording waits for the first real frame, a recorder that
  produces no data is restarted on the next pipeline, the last chunk is flushed on stop, and an empty or undecodable
  result is reported with the reason instead of being saved. Every stage is written to the operation log (`rec:`).
- *Refreshing the app lost the library and the dashboard.* OneDrive is now the source of truth
  (see [Persistence](#persistence-onedrive-is-the-source-of-truth)).

**New**

- Trim before saving (timeline with frame strip and two handles; the kept part is re-encoded with a progress bar).
- Bookmarks: press `B` while recording, add a label; they become clickable chapters in the player.
- Live captions / transcript (Web Speech API; toggle hidden where unsupported), saved with the recording,
  searchable in the library, shown beside the player - click a line to seek.
- Draw on the recording: pen and highlighter with colours, undo and clear (camera and screen + camera).
- Soft-focus camera. This blurs the *edges* of the camera picture; it is **not** person segmentation / real
  background blur (that needs an ML model, which was left out on purpose).
- Library: favourites, collections, multi-select with bulk delete / add to collection / download, drag-and-drop
  import, sort by duration and size.
- Player: speed 0.5-2x, picture-in-picture, keys (`Space`, `J` `K` `L`, arrows, `F`), "Set thumbnail" from the
  current frame.
- Dashboard: 14-day activity chart, storage used against a budget, top tags, greeting with your first name.
- First-run tour and a small celebration on the first save.
- Per-user isolation, profile photo, sync status pill, company branding.

## What it does

| Area | Details |
| --- | --- |
| Record studio | Camera, Screen, or Screen + Camera (camera bubble, pick the corner, movable while recording). Camera and microphone pickers, system/tab audio, mic mute, quality presets (Compact 720p ~1 Mbps, HD 720p ~2.5 Mbps, Full HD 1080p ~4 Mbps), 3-2-1 countdown, pause/resume, live timer, live mic meter, automatic stop after a maximum length. Stopping the share from the browser bar ends and keeps the recording. |
| Review & save | Preview player, title (auto "Recording yyyy-mm-dd HH:mm"), description, tags, category, sharing (Private / My organization). Save, Download or Discard. |
| Library | Grid or list, thumbnail, duration, size, date, tags; search, filter by category / tag / storage status, sort. Status badge per item: Cloud, Local only, Uploading, Failed (with Retry). Player with editable details, Download, Share, Delete. |
| Share | Copy organization link (OneDrive share link), Share to Teams, Email (Outlook connector if added, otherwise a `mailto:` draft). |
| Security & storage | OneDrive folder, keep-local-copy, local retention with clean-up, maximum upload size, required recording consent, burn-in watermark (name + date/time), share-link scope, local audit log with CSV export. |
| Dashboard | Recordings, total minutes, storage used, this week, 14-day activity chart, storage budget, top tags, recent recordings. |
| Diagnostics | Connector operations bound/missing, capture capabilities and permissions, platform, recording formats, current user, operation log, "Copy diagnostics". |
| Import | "Import video" on every platform, "Record with device camera" where live capture is blocked. Both go through the same review / save / upload flow. |

Keyboard: `R` start/stop, `P` pause, `B` bookmark, `Ctrl+K` quick actions, `1`-`5` pages, `?` shortcut list.
In the player: `Space`/`K` play-pause, `J`/`L` 10 s back/forward, arrows 5 s, `F` fullscreen, `<` `>` speed.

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
# branding (both optional): copies the logo to public\brand and sets the organisation name before the build
.\scripts\Deploy-VideoRecorder.ps1 -LogoPath C:\Brand\company-logo.svg -BrandName 'Contoso'
```

Re-running the script updates the same app. Keep `power.config.json` and `.deploy-state\` - they link the folder to
the published app. After deploying, share the app in make.powerapps.com; every user works with their own OneDrive.

> **Never use a shared or service connection.** When you share the app, do **not** give users a shared connection:
> each person must consent with their **own** account on first launch. Recordings, settings and the audit log are
> stored in the OneDrive of whoever owns the connection - a shared connection would put everybody's recordings in one
> person's OneDrive and show them to everyone.

## Connectors

| Connector | API name | Needed | Used for |
| --- | --- | --- | --- |
| OneDrive for Business | `shared_onedriveforbusiness` | Required for cloud storage | Upload video + metadata, list, download, delete, share links |
| Office 365 Users | `shared_office365users` | Optional | Your name and email (owner, watermark); `mySite` for "Open in OneDrive" |
| Office 365 Outlook | `shared_office365` | Optional | E-mail from the share sheet; today's meetings on the Record page |

Without OneDrive the app still works, in Local mode.

### Storage layout

For each recording, in the folder from Settings (default `/Apps/Video Recorder`, created automatically):

- `<id>.webm` or `<id>.mp4` - the video
- `<id>.json` - a sidecar with title, description, tags, category, sharing, duration, size, MIME type, owner, creation
  time, the OneDrive file id and a small base64 JPEG thumbnail

Next to them: `library.json` (index of all recordings, no thumbnails), `settings.json`, `audit.json` and
`brand/logo.<ext>` (only if you upload a logo in Settings).

### Persistence: OneDrive is the source of truth

When the OneDrive connector is bound, nothing important lives only in the browser:

1. On start (and on **Refresh**) the app reads `library.json` by path and shows the library immediately, then lists
   the folder and reconciles it with the `<id>.json` sidecars (new files appear, deleted ones disappear, thumbnails
   come from the sidecars).
2. `library.json` is rewritten after every save, edit and delete. If listing the folder does not work in a tenant
   (operation missing or named differently), the index alone keeps the library complete.
3. Listing tries several routes - folder id from `GetFileMetadataByPath` / `GetFolderMetadataByPath` then
   `ListFolder(V2)`, list-by-path, a walk from the root folder - follows paging and accepts both `{ value: [] }` and
   plain arrays. Diagnostics shows which route was used.
4. Playback and Download fetch the video from OneDrive on demand and cache it (memory, IndexedDB).
5. Settings and the audit log are written to `settings.json` / `audit.json` (debounced) and read back on start.
6. The pill in the top bar shows **Synced / Syncing / Offline / Sync error** (details in the tooltip and in
   Settings). On an error the local copy stays visible - the library is never silently emptied.

In Local mode (no connectors) everything stays in IndexedDB / localStorage as before. Changing the folder in Settings
only affects new recordings; existing files are not moved.

### Each user sees only their own data

The signed-in user comes from the Power Apps context (`getContext().user`: object id, UPN, name), with Office 365
Users `MyProfile` as fallback; the photo comes from `UserPhoto` when that connector is added (initials otherwise).
Every recording, sidecar, index entry and audit entry carries `ownerId` / `ownerUpn`. Local data is separated per
user (IndexedDB database and localStorage keys are named `vr-<objectId>`), and only entries whose owner matches are
shown. Files without an owner (written by v1.0.0) are adopted only when they are found in the user's own OneDrive
folder. Diagnostics shows the current user id and the data scope.

## Screen recording inside Power Apps

The Power Apps player does not let embedded apps capture the screen, so Screen and Screen + Camera use a pop-out:

1. **Start in pop-out window** opens a small window with the app's own address in capture mode (strategy A). Press
   Start there and pick **Entire screen** or **another window** - not the Power Apps tab. On Stop the recording is
   handed back (window message, checked with a one-time code) and the normal Review & save screen opens.
2. If that window does not report ready within 8 seconds (the app address may not load outside the player), a
   plain blank window is used instead (strategy B): the main app draws a small Start / Pause / Stop panel into it and
   records through it. The strategy that worked is remembered, so the wait happens once.
3. If no pop-out can be opened at all, record with the system tool (Windows: `Win`+`Alt`+`R` or the Snipping Tool,
   Mac: `Shift`+`Cmd`+`5`) and use **Import video**.

The main window shows "Recording in pop-out window..." with the live timer and **Bring pop-out to front**. Allow
pop-ups for `apps.powerapps.com` (and the app's own address) if the browser blocks the window. Camera-only
recording never needs the pop-out.

## Branding

The brand is **compiled into the app** - nothing has to be fetched at run time for the right name, colours and logo.
The app contains **no** official company logo; supply your organisation's own artwork:

| File in `src/brand/` | Used for |
| --- | --- |
| `logo.svg` or `logo.png` | Navigation header, dashboard, tour, title cards, Settings preview, capture pop-out |
| `logo-mark.svg` or `logo-mark.png` (optional) | Compact mark: collapsed navigation and the phone top bar (falls back to the logo) |
| `brand.json` | `{ "orgName", "appName", "primary", "primaryDark", "accent", "footerText" }` |

- **Use the official files.** Download the brand-approved logo (SVG preferred) and the exact colour values from your
  company's brand portal. The shipped `logo.svg` / `logo-mark.svg` are **placeholders**: a plain rounded square in the
  brand colour with the letters "PNC" in a generic bold font. They are not the official mark and do not imitate it.
  The colour values in `brand.json` are approximations - replace both.
- **Dropping in the official logo:** replace `src/brand/logo.svg` (or delete it and add `logo.png`), optionally
  `logo-mark.svg`, then redeploy - or run the deploy script with `-LogoPath <file>` and `-BrandName <name>`, which
  does the same before the build. Keep the files small (they are inlined into the script).
- Optional overrides, never required: `public/brand/override.json` (empty by default) may contain any `brand.json`
  key plus `"logo"` / `"logoMark"` file names in the same folder, to change the brand of an already built app; and
  **Settings > Branding** lets a user upload a logo (stored in their own OneDrive under `<folder>/brand/`) and pick
  colours, with *Reset to packaged defaults*. Diagnostics > Branding names the source in use.
- The theme is derived from `brand.json`: navigation, hero, primary buttons, the record button, active states,
  charts and focus rings. Text on the brand colour switches between white and dark by WCAG contrast, and the colours
  are adjusted where they are used as text on the light or the dark theme. Delete `brand.json` for the neutral theme.
- The name appears as "<orgName> Video Recorder" in the navigation, the dashboard, the tour, the pop-out, title
  cards, share emails and the browser title. Optional: start the burn-in watermark with "<orgName> internal".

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

- **Screen recording inside Power Apps.** Uses the pop-out window described above; Diagnostics shows the frame's
  permissions for camera, microphone and screen capture and which capture strategy was used.
- **Still the old version after an update.** Hard refresh (`Ctrl`+`F5`) or close and reopen the app; check the
  version badge in the top bar or Diagnostics > Build.
- **"Nothing was recorded".** The message contains the reason and technical details; the same lines are in the
  operation log (`rec:`). Pick "Entire screen" or another window and try again.
- **"The browser could not check this recording".** The file is kept. Press **Check again** (it is also retried when
  the window becomes visible), **Save anyway**, or **Download raw file** and open it in another player.
- **Library empty or "Sync error" after a refresh.** Open Diagnostics: "Last sync" shows how the folder was read and
  why a route failed. Press **Copy diagnostics** and send the text.
- **Captions do not appear.** Live captions need the browser's speech service (Edge / Chrome, online). The toggle is
  hidden where the browser has none.
- **Camera or microphone blocked inside Power Apps.** The app runs in an iframe of the Power Apps player; if
  that frame does not pass the permission through, the browser never asks. The app detects this and shows
  **Open in its own window**. Note: in that separate window the Power Apps connection bridge may be unavailable, and
  the browser keeps a separate local store for it - record there, press **Download**, and bring the file back with
  **Import video** inside the app. On phones use **Record with device camera**.
- **"Screen sharing was not started".** The share dialog was cancelled. Press Record again and choose a screen, window
  or tab. Tick "Share audio" there to capture system/tab audio.
- **Upload fails or the file is too large.** Recordings over the limit in Settings (default 100 MB) stay on the
  device. Connector uploads send the whole file in one request (the connector has no chunked upload), so very large files can fail or time out;
  lower the quality preset or the maximum length. Failed uploads keep the local copy and show **Retry**.
- **Uploaded file does not play from OneDrive.** It was uploaded by a version before 1.2.1, which stored the base64
  text instead of the video. Open **Diagnostics > Repair cloud copies** once. New uploads are sent as raw bytes and
  checked; "Upload mechanism" and "Last upload check" in Diagnostics show what happened. If a check ever fails, the
  corrupt cloud file is removed and the recording stays on the device - send **Copy diagnostics** to your
  administrator. The mechanism is explained in `src/services/binaryfix.ts` and proven by `npm run test:upload`.
- **Something is "Missing" in Diagnostics.** The connector was not added, or its operation is named differently in
  your tenant. Re-run `Deploy.cmd`; if it stays missing, press **Copy diagnostics** and send the text. Operation
  matching rules live in `OPS` in `src/services/connector.ts`.
- **Share link fails.** Your organization's sharing policy may forbid the chosen scope (Settings > Share-link scope).
- **Recording stutters or stops in a background window.** The draw loop uses a worker timer, or the audio clock when
  workers are blocked, and keeps running; Diagnostics shows which one was used ("ticker ..." in the `rec:` lines). If
  the browser discards the tab entirely (memory saver), exclude the site from tab sleeping.
- **The teleprompter shows up in the video.** It is page content: if you share the window that shows it, it is
  captured like anything else. Share another window or screen.

## Development

```bash
npm install
npm run dev      # http://127.0.0.1:3000 - Local mode, no connectors
npm run build    # tsc --noEmit && vite build
npm test         # unit tests + upload proof (no browser, no tenant)
```

Development-only switches (compiled out of production builds):

- `?fakecloud=1` - an in-memory fake OneDrive served by the Vite dev server replaces the connectors, so sync, reload
  and sharing can be exercised without a tenant (`?fakecloud=nolist` also breaks folder listing, `nosite` hides `mySite`, `noanon` refuses anonymous links).
- `?user=alice` - pretend to be another signed-in user; a user switcher appears in the top bar.

| Path | Purpose |
| --- | --- |
| `src/services/connector.ts` | Discovers connector operations from `.power/schemas/appschemas/dataSourcesInfo.ts`, calls them through the SDK |
| `src/services/cloud.ts` | OneDrive / Office 365 operations, binary encode / decode |
| `src/services/library.ts` | Library state, IndexedDB + OneDrive sync, upload, share, retention |
| `src/lib/onedriveUrl.ts`, `src/services/onedrive.ts` | OneDrive web addresses (pure builders + per-user base cache) |
| `src/lib/smart.ts`, `src/services/playlists.ts` | Smart suggestions (TF-IDF); playlists |
| `src/services/recorder.ts` | Capture, canvas compositing, audio mixing, MediaRecorder, bookmarks, captions, drawing, import |
| `src/services/popout.ts`, `src/CaptureApp.tsx` | Screen capture through a pop-out window (strategies A and B) |
| `src/services/identity.ts`, `src/lib/scope.ts` | Signed-in user, per-user storage scope |
| `src/services/cloudstate.ts` | Settings and audit log in OneDrive |
| `src/services/trim.ts`, `src/services/speech.ts` | Trim re-encode and joining of recording parts, Web Speech captions |
| `src/lib/brand.ts`, `src/brand/*` | Branding: bundled brand.json and logo files, theme variables (`public/brand/override.json` = optional run-time override) |
| `src/services/webm.ts`, `public/ticker.js` | WebM duration fix; same-origin timer worker for the draw loop |
| `src/services/gif.ts`, `src/lib/qr.ts` | GIF export (gifenc), QR codes (qrcode-generator) - both run in the browser |
| `src/components/Teleprompter.tsx`, `src/components/Delight.tsx` | Teleprompter overlay; What's new, tour, confetti |
| `src/pages/*`, `src/components/*` | UI |
| `src/styles.css` | All styling (no UI library, inline SVG icons) |

`src/generated` (created by `pac code add-data-source`) is excluded from type-checking and not imported.
