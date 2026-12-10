import type { ReactNode } from 'react'

/** Hand-drawn 24x24 stroke icons (no icon package). */
const P: Record<string, ReactNode> = {
  home: <><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></>,
  record: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" /></>,
  library: <><rect x="3" y="4" width="18" height="13" rx="2.5" /><path d="m10 8 5 2.5-5 2.5z" fill="currentColor" stroke="none" /><path d="M7 20.5h10" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 14.6a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1h-.2a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.100 1.7 1.7 0 0 0-.3-1.900l-.1-.1a2 2 0 1 1 2.900-2.900l.1.1a1.7 1.700 0 0 0 1.900.3h.1a1.700 1.700 0 0 0 1-1.500v-.2a2 2 0 1 1 4 0v.1a1.700 1.700 0 0 0 1 1.5 1.700 1.700 0 0 0 1.900-.3l.1-.1a2 2 0 1 1 2.900 2.900l-.1.1a1.700 1.700 0 0 0-.3 1.900v.1a1.700 1.700 0 0 0 1.5 1h.2a2 2 0 1 1 0 4h-.1a1.700 1.700 0 0 0-1.5 1z" /></>,
  pulse: <path d="M3 12h4l2.5-7 5 14 2.5-7h4" />,
  camera: <><rect x="2.5" y="6.5" width="13" height="11" rx="2.5" /><path d="m15.5 10.5 6-3.500v10l-6-3.5" /></>,
  screen: <><rect x="2.5" y="4" width="19" height="13" rx="2.5" /><path d="M8 20.500h8M12 17v3.5" /></>,
  pip: <><rect x="2.5" y="4" width="19" height="14" rx="2.5" /><circle cx="16" cy="13" r="3" fill="currentColor" stroke="none" /><path d="M8 21h8" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.500a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  micOff: <><path d="M9 9v2a3 3 0 0 0 5.100 2.100M15 10.500V6a3 3 0 0 0-5.700-1.300" /><path d="M5.5 11.500a6.5 6.5 0 0 0 10.400 5.200M18.5 11.500a6.400 6.400 0 0 1-.6 2.700M12 18v3M4 3l16 18" /></>,
  speaker: <><path d="M4 9.500v5h3.5l4.5 4v-13l-4.5 4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.500a7.5 7.5 0 0 1 0 11" /></>,
  pause: <><rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" /></>,
  play: <path d="M7.5 4.500v15l12-7.500z" fill="currentColor" stroke="none" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />,
  cloud: <path d="M7 18.500a4.5 4.5 0 0 1-.6-8.960 6 6 0 0 1 11.600 1.500A3.800 3.800 0 0 1 17.5 18.500z" />,
  cloudUp: <><path d="M7 18.500a4.5 4.5 0 0 1-.6-8.960 6 6 0 0 1 11.600 1.500A3.800 3.800 0 0 1 17.5 18.5" /><path d="M12 19v-6.500m-2.5 2.5 2.5-2.5 2.5 2.5" /></>,
  device: <><rect x="3" y="5" width="18" height="11" rx="2" /><path d="M2 19.500h20" /></>,
  alert: <><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.500M12 17.300v.2" /></>,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  x: <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
  list: <path d="M8.5 6.500h11M8.5 12h11M8.5 17.500h11M4.5 6.500h.1M4.5 12h.1M4.5 17.500h.1" />,
  download: <><path d="M12 4v11m-4.5-4 4.5 4.5 4.5-4.5" /><path d="M4.5 19.500h15" /></>,
  share: <><circle cx="6.5" cy="12" r="2.5" /><circle cx="17" cy="6" r="2.5" /><circle cx="17" cy="18" r="2.5" /><path d="m8.700 10.800 6.100-3.600M8.700 13.200l6.100 3.600" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V4.500h5V7M6.5 7l1 12.500h9l1-12.5" /><path d="M10.5 11v5M13.5 11v5" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1" /><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1" /></>,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="m4 7.5 8 6 8-6" /></>,
  teams: <><rect x="3" y="7" width="11" height="11" rx="2" /><path d="M6 10.500h5M8.5 10.500v5" /><circle cx="17.5" cy="7.5" r="2.300" /><path d="M14 11h6.500v4.500a3.200 3.200 0 0 1-3.200 3.200H16" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.500v2.500M12 19v2.500M2.5 12H5M19 12h2.500M5.300 5.300 7 7M17 17l1.700 1.700M5.300 18.700 7 17M17 7l1.700-1.700" /></>,
  moon: <path d="M20 14.500A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.500z" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.500V12l3 2" /></>,
  film: <><rect x="3.5" y="4" width="17" height="16" rx="2.5" /><path d="M8 4v16M16 4v16M3.5 9H8M3.5 15H8M16 9h4.500M16 15h4.5" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  refresh: <><path d="M19.5 12a7.5 7.5 0 0 1-13.300 4.800M4.5 12a7.5 7.5 0 0 1 13.300-4.800" /><path d="M18 3v4.500h-4.500M6 21v-4.500h4.5" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.500v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></>,
  shield: <><path d="M12 3 4.5 6v5.500c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.500V6z" /><path d="m9 12 2.200 2.200L15.200 10" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.500V8a4 4 0 0 1 8 0v2.5" /></>,
  users: <><circle cx="9" cy="8.5" r="3.200" /><path d="M3 19.500a6 6 0 0 1 12 0M16 5.500a3.200 3.200 0 0 1 0 6M17.5 14a6 6 0 0 1 3.5 5.5" /></>,
  external: <><path d="M13.5 4.500h6v6M19.5 4.5l-9 9" /><path d="M18 14v4a1.5 1.5 0 0 1-1.5 1.500h-10A1.5 1.5 0 0 1 5 18V8a1.5 1.5 0 0 1 1.5-1.500h4" /></>,
  keyboard: <><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6.5 10h.1M10 10h.1M13.5 10h.1M17 10h.1M7 14h10" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  tag: <><path d="M3.5 12.500v-8h8l9 9-8 8z" /><circle cx="8" cy="9" r="1.300" fill="currentColor" stroke="none" /></>,
  retry: <><path d="M4.5 12a7.5 7.5 0 1 0 2.300-5.400" /><path d="M4 4v4.500h4.5" /></>,
  bolt: <path d="M13 3 5 13.500h6L10 21l8.5-11h-6z" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.500M12 7.800v.2" /></>,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.900 6.800 19.700l1-5.900L3.5 9.700l5.900-.8z" />,
  starFill: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.900 6.800 19.700l1-5.900L3.5 9.700l5.900-.8z" fill="currentColor" />,
  folder: <path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  scissors: <><circle cx="6.5" cy="7" r="2.5" /><circle cx="6.5" cy="17" r="2.5" /><path d="M8.600 8.400 20 17M8.600 15.600 20 7" /></>,
  bookmark: <path d="M7 4h10v16.5l-5-4-5 4z" />,
  captions: <><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M10.5 10.500a2 2 0 1 0 0 3M16.5 10.500a2 2 0 1 0 0 3" /></>,
  pen: <><path d="m4 20 1-4.5L16.5 4l3.5 3.5L8.5 19z" /><path d="m14 6.5 3.5 3.5" /></>,
  highlighter: <><path d="m9 15-1.5-1.5L16 5l3 3-8.5 8.500z" /><path d="M7.5 13.5 5 19h5.5l.5-2.500M4 21.500h16" /></>,
  undo: <><path d="M8 5 4 9l4 4" /><path d="M4 9h10a5.5 5.5 0 0 1 0 11H9" /></>,
  fullscreen: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.700" /><path d="m4.5 17.5 5-4.5 3.5 3 3-2.5 4 4" /></>,
  upload: <><path d="M12 15.500V4.500m-4.5 4L12 4l4.5 4.5" /><path d="M4.5 19.500h15" /></>,
  sparkle: <path d="M12 3.5 13.800 10 20.5 12 13.800 14 12 20.5 10.200 14 3.5 12l6.700-2z" />,
  sort: <path d="M7 5v14m-3-3 3 3 3-3M17 19V5m-3 3 3-3 3 3" />,
}
export type IconName = keyof typeof P

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`ic${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {P[name]}
    </svg>
  )
}
