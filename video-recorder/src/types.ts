export type Category = 'Meeting' | 'Training' | 'Demo' | 'Support' | 'Other'
export const CATEGORIES: Category[] = ['Meeting', 'Training', 'Demo', 'Support', 'Other']
export type Sharing = 'private' | 'org'
export type Status = 'cloud' | 'local' | 'uploading' | 'failed'
export type Page = 'dashboard' | 'record' | 'library' | 'settings' | 'diagnostics'

export interface Owner { name: string; email: string }
export interface Bookmark { t: number; label: string }        // t = milliseconds from the start
export interface TranscriptLine { t: number; text: string }

export interface CloudRef {
  fileId: string        // OneDrive id of the video file
  path: string          // <folder>/<id>.<ext>
  sidecarId?: string    // OneDrive id of the <id>.json sidecar
  shareUrl?: string     // organization link, once created
}

/** Everything in here except the local-only block is what gets written to the <id>.json sidecar. */
export interface Recording {
  id: string
  title: string
  description: string
  tags: string[]
  category: Category
  sharing: Sharing
  createdAt: string     // ISO
  durationMs: number
  size: number
  mime: string
  ext: string
  width: number
  height: number
  thumb?: string        // JPEG data URL, ~320 px wide
  owner: Owner
  ownerId: string       // Entra object id of the person who recorded it ('' only for legacy items, adopted on first sync)
  ownerUpn: string
  bookmarks?: Bookmark[]
  transcript?: TranscriptLine[]
  favorite?: boolean
  collection?: string
  cloud?: CloudRef
  // ---- local-only ----
  hasLocal: boolean
  status: Status
  note?: string         // why it is local / why the upload failed
}

export type QualityKey = 'compact' | 'hd' | 'fhd'
export const QUALITY: Record<QualityKey, { label: string; hint: string; w: number; h: number; bps: number }> = {
  compact: { label: 'Compact', hint: '720p · ~1 Mbps', w: 1280, h: 720, bps: 1_000_000 },
  hd: { label: 'HD', hint: '720p · ~2.5 Mbps', w: 1280, h: 720, bps: 2_500_000 },
  fhd: { label: 'Full HD', hint: '1080p · ~4 Mbps', w: 1920, h: 1080, bps: 4_000_000 },
}
export type Mode = 'camera' | 'screen' | 'both'
export type Corner = 'tl' | 'tr' | 'bl' | 'br'

export interface RecordOptions {
  mode: Mode
  cameraId: string
  micId: string
  micOn: boolean
  systemAudio: boolean
  quality: QualityKey
  corner: Corner
  facing: 'user' | 'environment'   // phones / tablets: front or back camera
  captions: boolean                // live captions / transcript (Web Speech API)
  softFocus: boolean               // blur the edges of the camera picture
}

export interface Settings {
  folder: string
  keepLocal: boolean
  retentionDays: number
  maxUploadMb: number
  requireConsent: boolean
  watermark: boolean
  shareScope: 'Organization' | 'Anonymous'
  defaultSharing: Sharing
  maxMinutes: number
  displayName: string
  storageBudgetGb: number
  brandColors: { primary: string; primaryDark: string; accent: string } | null   // null = the packaged brand.json colours
  brandLogo: string            // file name of an uploaded logo in <folder>/brand ('' = packaged logo)
  watermarkOrg: boolean        // watermark starts with "<orgName> internal"
  toured: boolean
  celebrated: boolean
  countdown: boolean
  theme: 'dark' | 'light'
  view: 'grid' | 'list'
}

export type AuditAction = 'recorded' | 'uploaded' | 'shared' | 'deleted' | 'settings changed' | 'downloaded' | 'edited' | 'cleanup'
export interface AuditEntry { at: string; action: AuditAction; user: string; userId: string; target: string; detail: string }
