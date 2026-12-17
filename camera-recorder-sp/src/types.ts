export type Category = 'Meeting' | 'Training' | 'Demo' | 'Support' | 'Other'
export const CATEGORIES: Category[] = ['Meeting', 'Training', 'Demo', 'Support', 'Other']
export type Status = 'cloud' | 'local' | 'uploading' | 'failed'
export type Page = 'dashboard' | 'record' | 'library' | 'settings' | 'diagnostics'

export interface Owner { name: string; email: string }
export interface Bookmark { t: number; label: string }        // t = milliseconds from the start
export interface TranscriptLine { t: number; text: string }
/** A timestamped note or reaction added while watching. Each note is its OWN append-only file next to the record. */
export interface Note { id: string; t: number; text: string; emoji?: string; at: string; by?: string }

export type LinkScope = 'Organization' | 'Anonymous'
export type LinkType = 'View' | 'Edit'
/** Where the record lives in SharePoint. Written once into the sidecar; later additions (links) live in the index. */
export interface CloudRef {
  site: string          // absolute site URL
  library: string       // library title
  path: string          // site-relative path of the video: /<Library>/<user>/<yyyy>/<MM>/<id>.webm
  fileId: string        // connector file identifier
  itemId?: number       // list item id (sharing link, retention label)
  webUrl: string        // direct URL of the file
  verified?: 'sha256' | 'size'      // how the upload was checked
  label?: string        // retention label asked for
  labelState?: 'applied' | 'failed'
  labelNote?: string
  // ---- not part of the record: kept in the user's index ----
  links?: Record<string, string>   // sharing links created so far, keyed `<type>:<scope>`
  sharedAt?: string
}
export interface Playlist { id: string; name: string; items: string[]; updatedAt: string }
export interface MeetingInfo { subject: string; start: string; end: string; attendees: string[]; organizer: string }

/**
 * A recording. Everything except the local-only block is written ONCE to the <id>.json sidecar when the recording
 * is saved; after that the app never changes or removes it (see services/library.ts).
 */
export interface Recording {
  id: string
  title: string
  description: string
  tags: string[]
  category: Category
  createdAt: string     // ISO
  durationMs: number
  size: number
  mime: string
  ext: string
  width: number
  height: number
  thumb?: string        // JPEG data URL, ~320 px wide
  sha256: string        // hex digest of the video bytes ('' only for drafts hashed later)
  sealedAt?: string     // when the record was saved (became permanent)
  owner: Owner
  ownerId: string
  ownerUpn: string
  bookmarks?: Bookmark[]
  transcript?: TranscriptLine[]
  collection?: string
  replyTo?: string      // id of the recording this one answers
  attendees?: string[]
  meeting?: string
  preset?: string       // recording preset that was used
  mode?: RecMode        // recording mode ('standard' when absent)
  requestedBy?: string  // "Request a recording": who asked for it
  consent?: boolean     // the consent box was ticked before recording
  cloud?: CloudRef
  // ---- append-only additions (separate files) and personal markers (index) ----
  notes?: Note[]
  favorite?: boolean
  // ---- local-only ----
  hasLocal: boolean
  status: Status
  note?: string         // why it is local / why the upload failed
  progress?: number     // 0..1 while uploading
}

export type QualityKey = 'compact' | 'hd' | 'fhd'
export const QUALITY: Record<QualityKey, { label: string; hint: string; w: number; h: number; bps: number }> = {
  compact: { label: 'Compact', hint: '720p · ~1 Mbps', w: 1280, h: 720, bps: 1_000_000 },
  hd: { label: 'HD', hint: '720p · ~2.5 Mbps', w: 1280, h: 720, bps: 2_500_000 },
  fhd: { label: 'Full HD', hint: '1080p · ~4 Mbps', w: 1920, h: 1080, bps: 4_000_000 },
}

export type CamFilter = 'none' | 'warm' | 'bw' | 'contrast'
/** Canvas filters for the camera picture. */
export const CAM_FILTERS: Record<CamFilter, string> = { none: 'none', warm: 'sepia(0.28) saturate(1.25) brightness(1.03)', bw: 'grayscale(1) contrast(1.08)', contrast: 'contrast(1.22) saturate(1.12)' }
export const CAM_FILTER_LABEL: Record<CamFilter, string> = { none: 'None', warm: 'Warm', bw: 'B & W', contrast: 'Vivid' }

/** Recording modes: the plain camera, a branded testimonial and a vertical / square social clip. */
export type RecMode = 'standard' | 'testimonial' | 'social'
export const MODE_LABEL: Record<RecMode, string> = { standard: 'Standard', testimonial: 'Testimonial', social: 'Social media' }
export type TestimonialTheme = 'navy' | 'orange' | 'office'
export const THEME_LABEL: Record<TestimonialTheme, string> = { navy: 'Navy Gradient', orange: 'Orange Glow', office: 'Office Blur' }
export type SocialAspect = '9:16' | '1:1' | '4:5'
export const SOCIAL_SIZE: Record<SocialAspect, { w: number; h: number; label: string; hint: string }> = {
  '9:16': { w: 1080, h: 1920, label: '9:16', hint: 'Reels · Shorts · TikTok · Stories' },
  '1:1': { w: 1080, h: 1080, label: '1:1', hint: 'Square feed post' },
  '4:5': { w: 1080, h: 1350, label: '4:5', hint: 'LinkedIn · Instagram feed' },
}
export type CaptionStyle = 'bold' | 'minimal' | 'boxed'
export const SOCIAL_LENGTHS = [15, 30, 60, 90] as const
export interface TestimonialOptions {
  theme: TestimonialTheme
  background: 'auto' | 'frame'     // auto: replace the background when the device can; frame: always the Studio frame
  name: string
  jobTitle: string
  location: string
  questions: string[]              // up to 5 interview questions shown as title cards
}
export interface SocialOptions {
  aspect: SocialAspect
  captions: boolean                // big animated captions burned into the video (Web Speech API)
  captionStyle: CaptionStyle
  guides: boolean                  // safe-zone guides on the preview (never recorded)
  hook: string                     // big title during the first three seconds
  endCard: boolean
  cta: string
  link: string                     // becomes the QR code on the end card
  maxSec: number                   // 15 / 30 / 60 / 90
}

export interface RecordOptions {
  mode: RecMode
  testimonial: TestimonialOptions
  social: SocialOptions
  micId: string
  micOn: boolean
  cameraId: string
  facing: 'user' | 'environment'   // phones / tablets: front or back camera
  camFilter: CamFilter
  softFocus: boolean               // blur the edges of the camera picture
  quality: QualityKey
  captions: boolean                // live captions / transcript (Web Speech API)
  noiseSuppression: boolean
  echoCancellation: boolean
  introCard: boolean               // 3 s branded title card at the start
  outroCard: boolean               // 3 s branded card at the end
  cardTitle: string
  autoPause: boolean               // pause while nobody speaks
  preset: string                   // id of the preset applied last ('' = custom)
  prompter: { on: boolean; text: string; speed: number; size: number; mirror: boolean }   // teleprompter (never recorded)
}

export interface Settings {
  keepLocal: boolean
  retentionDays: number
  maxUploadMb: number
  requireConsent: boolean
  watermark: boolean
  maxMinutes: number
  displayName: string
  storageBudgetGb: number
  brandColors: { primary: string; primaryDark: string; accent: string } | null   // null = the packaged brand.json colours
  watermarkOrg: boolean        // watermark starts with "<orgName> internal"
  toured: boolean
  tourVersion: string
  seenVersion: string
  uiVersion: number
  weeklyGoal: number
  celebrated: boolean
  countdown: boolean
  theme: 'dark' | 'light'
  view: 'grid' | 'list'
  textSize: 90 | 100 | 115 | 130    // whole-app zoom in percent
}

export type AuditAction = 'recorded' | 'saved' | 'shared' | 'settings changed' | 'downloaded' | 'device copy cleared' | 'opened' | 'verified' | 'labelled' | 'note added' | 'certificate' | 'requested' | 'storage'
export interface AuditEntry { at: string; action: AuditAction; user: string; userId: string; target: string; detail: string }
