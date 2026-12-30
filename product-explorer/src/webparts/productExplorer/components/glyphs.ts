/**
 * The icon family. Every glyph is drawn on the same 24 x 24 grid with one round stroke, like a piece of line on the map.
 * The second string lists its stops, "x y" pairs that are drawn as station dots.
 */
export const GLYPHS: Record<string, [string, string?]> = {
  // What a tool does
  chat: ['M5 7.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-5.5L7.5 19v-3.5H7a2 2 0 0 1-2-2z', '9.5 10.5,14.5 10.5'],
  chats: ['M9.5 5h8a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5M5 10.5A1.5 1.5 0 0 1 6.5 9h7a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H10l-3 2.5V16h-.5A1.5 1.5 0 0 1 5 14.5z', '10 12.5'],
  mail: ['M5 7h14v10.5H5zM5.5 7.5L12 13l6.5-5.5', '19 7'],
  people: ['M11.3 8.5a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0zM4.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5M16 14c2.2 0 3.5 1.8 3.5 4.5', '16 9.5'],
  site: ['M5 5.5h14V19H5zM5 10.5h14M10.5 10.5V19', '8 8'],
  cloud: ['M8.5 18a3.5 3.5 0 0 1-.7-6.93 5 5 0 0 1 9.5-.87A3.9 3.9 0 0 1 16.5 18z', '12 14'],
  list: ['M10 7.5h9M10 12h9M10 16.5h9', '5.5 7.5,5.5 12,5.5 16.5'],
  doc: ['M7 4.5h6.5l4 4v11H7zM13.5 4.5v4h4M10 12.5h4.5M10 15.5h4.5'],
  grid: ['M5 6h14v12H5zM5 10h14M10 6v12', '14.5 14'],
  slides: ['M4.5 5.5h15M5.5 5.5V15h13V5.5M12 15v2.5M9 19.5l3-2 3 2', '12 10.3'],
  notebook: ['M7.5 4.5H18v15H7.5zM11.5 9H15M11.5 12.5H14', '7.5 8.5,7.5 12,7.5 15.5'],
  loop: ['M18.5 11a6.5 6.5 0 0 0-12-3M5.5 13a6.5 6.5 0 0 0 12 3M6.5 4.5V8H10M17.5 19.5V16H14'],
  board: ['M4.8 5h3.6v10H4.8zM10.2 5h3.6v14h-3.6zM15.6 5h3.6v7h-3.6z'],
  form: ['M7 6h10v13.5H7zM9.5 4.5h5v3h-5zM13 11.5h2M13 15.5h2', '10 11.5,10 15.5'],
  calendar: ['M5 6.5h14V19H5zM5 10.5h14M8.5 4.5V8M15.5 4.5V8', '15 15'],
  flow: ['M7.5 7H11a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2h3.5M16.5 14.5L19 17l-2.5 2.5', '5.5 7'],
  app: ['M5 5h5.5v5.5H5zM5 13.5h5.5V19H5zM13.5 13.5H19V19h-5.5zM16.25 5v5.5M13.5 7.75H19'],
  chart: ['M5 5v14h14M8 15.5l3.5-4.5 3 2.5 3.5-4.5', '11.5 11,18.5 8.5'],
  bars: ['M5 19.5h14M8 16.5v-5M12 16.5V6M16 16.5v-7'],
  spark: ['M11 5.5c.5 3.9 2.6 6 6.5 6.5-3.9.5-6 2.6-6.5 6.5-.5-3.9-2.6-6-6.5-6.5 3.9-.5 6-2.6 6.5-6.5z', '18.5 6'],
  bot: ['M6 9.5h12v9H6zM12 9.5V7M3.8 13v3M20.2 13v3', '12 5.5,9.5 14,14.5 14'],
  pdf: ['M7 4.5h10v15H7zM10 4.5V11l2-1.5 2 1.5V4.5M10 15.5h4'],
  palette: ['M12 5a7 7 0 0 0 0 14c1.1 0 1.8-.9 1.4-1.9-.4-1.1.3-2.1 1.5-2.1H17a2 2 0 0 0 2-2.2C18.8 8.3 15.8 5 12 5z', '8.5 11.5,11.5 8.5,15 9.7'],
  shapes: ['M4.5 19l4-7.5 4 7.5zM13 5h6v6h-6zM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  bezier: ['M5.5 18.5c0-6.5 3-10 6.5-10s6.5 3.5 6.5 10M7 8.5h10M10.5 7h3v3h-3z', '5.5 8.5,18.5 8.5'],
  sticky: ['M5.5 5.5h13V14L14 18.5H5.5zM18.5 14H14v4.5M8.5 9.5h7M8.5 12.5h3'],
  sign: ['M5 19h14M6 15c1.5-5 3.5-8.5 5-7.5s-2.5 7.5-.5 7.5 2.5-3.5 4-3.5 1.5 2.5 4 2'],
  meet: ['M4.5 6h15v12.5h-15zM8 18.5c0-2.5 1.7-4 4-4s4 1.5 4 4M14 10.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', '17 8.5'],
  video: ['M4.5 8H15v9H4.5zM15 11.5L19.5 9v7L15 13.5', '8 11.5'],
  ticket: ['M5 7.5h14v3a1.5 1.5 0 0 0 0 3v3H5v-3a1.5 1.5 0 0 0 0-3zM14.5 8v1.5M14.5 11.25v1.5M14.5 14.5V16', '9.5 12'],
  book: ['M12 7.5C10.5 6 8 5.5 5 6v11.5c3-.5 5.5 0 7 1.5 1.5-1.5 4-2 7-1.5V6c-3-.5-5.5 0-7 1.5zM12 7.5V19'],
  tasks: ['M5 8l1.7 1.7L9.5 7M5 15.5l1.7 1.7 2.8-2.7M12.5 8.5H19M12.5 16H19'],
  bell: ['M4.5 17.5h15M6.5 17.5a5.5 5.5 0 0 1 11 0M12 12V9.5', '12 8'],
  headset: ['M6 13.5V12a6 6 0 0 1 12 0v1.5M6 13h1.5v4.5H6zM16.5 13H18v4.5h-1.5zM18 17.5c0 1.3-1.5 2-3.5 2', '12.5 19.5'],
  funnel: ['M5 6h14l-5.5 6.5v5l-3 1.5v-6.5z', '12 8.8'],
  database: ['M5.5 7c0-1.4 2.9-2.5 6.5-2.5s6.5 1.1 6.5 2.5-2.9 2.5-6.5 2.5S5.5 8.4 5.5 7zM5.5 7v10c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5V7M5.5 12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5'],
  badge: ['M5 6.5h14V18H5zM7.5 15.5c0-1.5 1-2.5 2.5-2.5s2.5 1 2.5 2.5M15 10.5h2M15 13.5h2', '10 10'],
  pen: ['M5.5 18.5l.8-3.8 9.5-9.5 3 3-9.5 9.5zM13.5 7.5l3 3'],
  // Tabs, request types and statuses
  map: ['M5.5 17H9l6-10h3.5', '5.5 17,18.5 7'],
  flag: ['M7 20V5M7 5.5h10.5L15 8.75 17.5 12H7'],
  plus: ['M12 6v12M6 12h12'],
  up: ['M12 19V6M6.5 11.5L12 6l5.5 5.5'],
  key: ['M11 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM10.2 13.8l8.3-8.3M15.5 8.5L18 11M18.5 5.5l1 1'],
  check: ['M5.5 12.5L10 17l8.5-10'],
  cross: ['M7 7l10 10M17 7L7 17'],
  search: ['M15.5 10.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM14.5 14.5L19 19'],
  dot: ['M17.5 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z', '12 12']
};

/** Words that point to a glyph. The first rule that matches wins, so specific names come before general words. */
const RULES: [RegExp, string][] = [
  [/copilot studio|chatbot|\bbots?\b|\bagents?\b/, 'bot'],
  [/copilot|\bai\b|assistant|artificial/, 'spark'],
  [/\bslack\b|channel/, 'chats'],
  [/\bteams\b|\bchat|messag|communicat/, 'chat'],
  [/outlook|e-?mail|\bmail/, 'mail'],
  [/\bzoom\b|\bmeet/, 'meet'],
  [/webex|video|webinar|\bcalls?\b/, 'video'],
  [/engage|communit|social|yammer/, 'people'],
  [/sharepoint|intranet|\bsites?\b|\bnews\b|\bportal/, 'site'],
  [/creative|illustrat|photo/, 'palette'],
  [/onedrive|dropbox|\bdrive\b|\bfiles?\b|\bstor/, 'cloud'],
  [/\blists?\b|inventory|\btrack/, 'list'],
  [/acrobat|\bpdf/, 'pdf'],
  [/docusign|\bsign|signature|contract/, 'sign'],
  [/\bword\b|document|\bwrit|letter/, 'doc'],
  [/excel|spreadsheet|\bnumbers?\b|\bsheets?\b/, 'grid'],
  [/powerpoint|slide|presentation/, 'slides'],
  [/onenote|\bnotes?\b|notebook/, 'notebook'],
  [/\bloop\b|\bsync|brainstorm/, 'loop'],
  [/\bjira\b|ticket|\bissues?\b|\bbugs?\b/, 'ticket'],
  [/asana|\btasks?\b|to-?do|checklist/, 'tasks'],
  [/planner|\bplan|project|kanban|\bboards?\b/, 'board'],
  [/\bforms?\b|survey|quiz|\bpoll/, 'form'],
  [/booking|calendar|appointment|schedul/, 'calendar'],
  [/automat|workflow|\bflows?\b|approv/, 'flow'],
  [/power bi|\bbi\b/, 'chart'],
  [/tableau|dashboard|\breports?\b|analy|\bcharts?\b|insight/, 'bars'],
  [/\bcanva\b|template|poster/, 'shapes'],
  [/figma|prototyp|wirefram|vector/, 'bezier'],
  [/\bmiro\b|whiteboard|sticky/, 'sticky'],
  [/confluence|wiki|knowledge|\bguides?\b|training|\blearn/, 'book'],
  [/servicenow|service desk|helpdesk|\bit service/, 'bell'],
  [/zendesk|support|\bhelp\b/, 'headset'],
  [/salesforce|\bcrm\b|\bsales\b|customer|\bleads?\b/, 'funnel'],
  [/workday|\bhr\b|payroll|human resources|employee|\bleave\b/, 'badge'],
  [/\bsap\b|\berp\b|finance|database|\bdata\b|business/, 'database'],
  [/\bapps?\b|\bbuild/, 'app'],
  [/\bcreat|design|\bdraw/, 'pen']
];

/** Picks a glyph from the name first, then from the other texts. Undefined when nothing fits, so the caller can fall back. */
export function glyphFor(name: string, ...more: string[]): string | undefined {
  for (const text of [name.toLowerCase(), more.join(' ').toLowerCase()]) {
    for (const rule of RULES) if (rule[0].test(text)) return rule[1];
  }
  return undefined;
}

/** Glyphs for the fixed vocabulary of the app: tabs, kinds of request and statuses. */
export const NAMED: Record<string, string> = {
  products: 'map', goals: 'flag', features: 'list', requests: 'ticket',
  'New feature': 'plus', Improvement: 'up', 'Access or license': 'key', Training: 'book',
  New: 'dot', 'Under review': 'search', Planned: 'calendar', Done: 'check', Declined: 'cross'
};
