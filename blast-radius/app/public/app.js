const $ = (s, r = document) => r.querySelector(s)
/** Builds DOM nodes. Text is always set as text, so names from the network cannot inject markup. */
const make = (ns) => (tag, props = {}, ...kids) => {
  const e = ns ? document.createElementNS(ns, tag) : document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v)
  e.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))))
  return e
}
const h = make(null), s = make('http://www.w3.org/2000/svg')
const store = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k, v) } catch { return null } }
const money = (n) => (n >= 10000 ? `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : `$${Math.round(n).toLocaleString('en-US')}`)
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

let key = new URLSearchParams(location.hash.slice(1)).get('key')
if (key) { store('br-key', key); history.replaceState(null, '', location.pathname) } else key = store('br-key')
let state, picked = [], result = null, busy = false, question = '', reply = null, toastTimer, seq = 0

async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-api-key': key ?? '', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  const d = await r.json().catch(() => ({ error: `The server returned HTTP ${r.status}` }))
  if (r.status === 401) { gate(!!key); throw null }
  if (!r.ok) throw new Error(d.error)
  return d
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 5000) }
async function run(fn) {
  if (busy) return
  busy = true; render()
  try { await fn() } catch (e) { if (e) toast(e.message) } finally { busy = false; if (state) render() }
}
function gate(wrong) {
  state = null
  const input = h('input', { type: 'password', 'aria-label': 'Access key', autocomplete: 'off', required: true })
  $('#app').replaceChildren(h('div', { class: 'card gate' }, h('h1', {}, 'Blast Radius'), h('p', { class: 'muted' }, wrong ? 'That access key was not accepted. Use the link printed by the deploy script, or paste the key again.' : 'Open the link printed by the deploy script, or paste the access key.'),
    h('form', { onsubmit: (e) => { e.preventDefault(); key = input.value.trim(); store('br-key', key); boot() } }, input, h('button', { class: 'btn primary' }, 'Open'))))
}

// ---------- actions ----------
const shown = () => result ?? state.incident
async function choose(ids) {
  picked = ids; reply = null; const mine = ++seq
  if (!ids.length) { result = null; return render() }
  try { const r = await api('/api/impact', { nodes: ids }); if (mine === seq) { result = r; render(true) } } catch (e) { if (e) toast(e.message) }
}
const toggle = (id) => choose(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])
const submit = (q) => run(async () => {
  question = q; const mine = ++seq
  const r = await api('/api/ask', { question: q })
  if (mine !== seq) return
  reply = { text: r.answer, by: r.engine === 'ai' ? 'Written by Azure OpenAI from the calculated result.' : r.aiError ?? null }
  result = r.view === 'live' ? null : r.impact ?? null
  picked = result ? result.targets.map((t) => t.id) : []
  queueMicrotask(() => render(true))
})
const lab = (action, targets) => run(async () => {
  for (const t of targets) state = await api('/api/lab', { action, target: t })
  picked = []; result = null; reply = null; question = ''; seq++
  queueMicrotask(() => render(true))
})
const mapTo = (machine, client) => run(async () => { state = await api('/api/mappings', { machine, client }); if (picked.length) result = await api('/api/impact', { nodes: picked }); toast(client ? 'Mapping saved' : 'Mapping removed') })

// ---------- words ----------
const names = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`)
function sentence(i, live) {
  const what = names(i.targets.map((t) => t.label)), many = i.targets.length > 1
  if (!i.summary.down) return live ? `${what} ${many ? 'are' : 'is'} down, but no business process stops.` : `If ${what} ${many ? 'fail together' : 'fails'}, no business process stops.`
  const eff = `${count(i.summary.down, 'automation')} ${i.summary.down === 1 ? (live ? 'has stopped' : 'stops') : live ? 'have stopped' : 'stop'}, hitting ${names(i.processes.map((p) => p.name))}.`
  return live ? `${what} ${many ? 'are' : 'is'} down. ${eff}` : `If ${what} ${many ? 'fail together' : 'fails'}, ${eff}`
}
function draft(i, live) {
  const what = names(i.targets.map((t) => t.label + (t.site ? ` (${t.site})` : '')))
  return [live ? `Network incident: ${what} is currently unavailable.` : `Planned network work: ${what} will be unavailable on [date and time].`, '', live ? 'These automations have stopped:' : 'These automations will stop during the work:',
    ...i.down.map((d) => `- ${d.name} (${d.process})${d.owner ? `, owner ${d.owner.name}` : ''}`), '', live ? 'IT is working on it. Please use your manual process until we confirm recovery.' : 'Please reply before then if this timing is a problem, or plan a manual workaround.'].join('\n')
}

// ---------- map ----------
const COLS = ['Internet lines', 'Firewalls', 'Core switches', 'Access switches', 'Servers', 'Gateways', 'Automations', 'Business processes']
const W = 1500, NW = 146, NH = 25, PITCH = (W - NW - 8) / (COLS.length - 1)
function layout() {
  const col = COLS.map(() => []), edges = [], adj = new Map()
  const by = new Map(state.nodes.map((n) => [n.id, n]))
  for (const [a, b] of state.links) { adj.set(a, [...(adj.get(a) ?? []), b]); adj.set(b, [...(adj.get(b) ?? []), a]) }
  const place = new Map()
  const put = (c, id, label, extra = {}) => { const n = { id, label, c, ...extra }; col[c].push(n); place.set(id, n) }
  for (const n of [...state.nodes].sort((a, b) => (a.site ?? '').localeCompare(b.site ?? '') || a.label.localeCompare(b.label))) {
    const info = [n.label, n.model, n.site, n.ip, n.on && `on ${n.on}`].filter(Boolean).join(' · ')
    if (n.kind === 'wan') put(0, n.id, n.label.replace(/ \((\S+) wan\d\)$/, ' · $1'), { info, act: true })
    else if (n.kind === 'appliance') put(1, n.id, n.label, { info, act: true })
    else if (n.kind === 'host') put(4, n.id, n.label, { info, act: true })
    else if (n.kind === 'wireless' ? picked.includes(n.id) || state.incident?.targets.some((t) => t.id === n.id) : n.kind !== 'internet') put((adj.get(n.id) ?? []).some((x) => by.get(x).kind === 'appliance') ? 2 : 3, n.id, n.label, { info, act: true })
  }
  for (const g of state.gateways) put(5, `gw:${g.id}`, g.name)
  const pi = new Map(state.processes.map((p, i) => [p, i]))
  for (const a of [...state.assets].sort((x, y) => pi.get(x.process) - pi.get(y.process))) put(6, `asset:${a.id}`, a.name, { info: `${a.name} · ${a.kind}${a.gateways.length ? '' : ' · cloud only, no gateway'}${/stopped|suspended/i.test(a.state) ? ' · switched off' : ''}` })
  for (const p of state.processes) put(7, `proc:${p}`, p)
  const link = (a, b, data) => { if (place.has(a) && place.has(b)) edges.push(place.get(a).c <= place.get(b).c ? { a, b, data } : { a: b, b: a, data }) }
  state.links.forEach(([a, b]) => link(a, b))
  for (const g of state.gateways) g.hosts.forEach((x) => link(x, `gw:${g.id}`))
  for (const a of state.assets) { a.gateways.forEach((g) => link(`gw:${g}`, `asset:${a.id}`)); a.sources.forEach((x) => link(x, `asset:${a.id}`, true)); link(`asset:${a.id}`, `proc:${a.process}`) }
  const H = Math.max(...col.map((c) => c.length)) * 32 + 34
  const setY = (list) => list.forEach((n, i) => { n.x = 4 + n.c * PITCH; n.y = 34 + ((H - 34) * (i + 0.5)) / list.length })
  col.forEach(setY)
  for (const c of [5, 7, 5]) { // pull gateways and processes next to what they connect to
    const near = (n) => { const ys = edges.filter((e) => e.a === n.id || e.b === n.id).map((e) => place.get(e.a === n.id ? e.b : e.a).y); return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : n.y }
    const m = new Map(col[c].map((n) => [n, near(n)])); col[c].sort((a, b) => m.get(a) - m.get(b)); setY(col[c])
  }
  return { col, edges, place, H }
}
function drawMap(wave) {
  const { col, edges, place, H } = layout(), st = shown()?.nodes ?? {}
  const cls = (id) => { const v = st[id]; return v === 'live' ? 'failed' : v ?? '' }
  const bad = (id) => ['failed', 'down'].includes(cls(id))
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 6}`, role: 'group', 'aria-label': 'Map from internet lines to business processes' })
  COLS.forEach((c, i) => svg.append(s('text', { class: 'col', x: 4 + i * PITCH, y: 14 }, c)))
  const lines = edges.map((e) => {
    const a = place.get(e.a), b = place.get(e.b)
    const d = a.c === b.c ? `M${a.x},${a.y} C${a.x - 22},${a.y} ${b.x - 22},${b.y} ${b.x},${b.y}` : `M${a.x + NW},${a.y} C${(a.x + NW + b.x) / 2},${a.y} ${(a.x + NW + b.x) / 2},${b.y} ${b.x},${b.y}`
    const p = s('path', { d, class: `edge${e.data ? ' data' : ''}${bad(e.a) && (bad(e.b) || (e.b.startsWith('proc:') && cls(e.b))) ? ' hot' : ''}` })
    svg.append(p); return [e, p]
  })
  const MARK = { failed: '✕', down: '✕', degraded: '!', unknown: '?' }
  for (const n of col.flat()) {
    const c = cls(n.id), word = { failed: 'failed', down: 'stops', degraded: n.c === 7 ? 'partly stopped' : 'no backup left', unknown: 'cannot be assessed', stopped: 'switched off' }[c]
    const max = c && MARK[c] ? 18 : 21
    const g = s('g', { class: `node ${c}`, transform: `translate(${n.x},${n.y - NH / 2})`, ...(n.act ? { role: 'button', tabindex: 0, 'data-id': n.id, 'aria-pressed': String(picked.includes(n.id)), 'aria-label': `${n.label}${word ? `, ${word}` : ''}` } : {}) },
      s('title', {}, (n.info ?? n.label) + (word ? ` · ${word}` : '')), s('rect', { width: NW, height: NH, rx: 7 }), s('text', { x: 9, y: 16.5 }, n.label.length > max ? `${n.label.slice(0, max - 1)}…` : n.label), MARK[c] && s('text', { class: 'mark', x: NW - 12, y: 17 }, MARK[c]))
    const focus = (on) => lines.forEach(([e, p]) => (e.a === n.id || e.b === n.id) && p.classList.toggle('focus', on))
    g.addEventListener('mouseenter', () => focus(true)); g.addEventListener('mouseleave', () => focus(false))
    if (n.act) { g.addEventListener('click', () => toggle(n.id)); g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(n.id) } }) }
    svg.append(g)
  }
  if (wave) for (const t of shown()?.targets ?? []) { const n = place.get(t.id); if (n) svg.append(s('circle', { class: 'wave', cx: n.x + NW / 2, cy: n.y, r: 10 })) }
  return svg
}

// ---------- page ----------
function render(wave = false) {
  if (!state) return
  const focusId = document.activeElement?.dataset?.id, hadAsk = document.activeElement?.id === 'q', oldScroll = $('.scroll')?.scrollLeft ?? 0
  const i = shown(), live = !result && !!state.incident, sm = i?.summary
  const input = h('input', { id: 'q', placeholder: 'What stops if the Dallas server switch dies?', 'aria-label': 'Ask Blast Radius', maxlength: 1000, value: question, oninput: (e) => { question = e.target.value } })
  input.value = question
  const breakable = picked.filter((x) => /^(dev|wan):/.test(x))
  const gaps = state.machines.filter((m) => !m.nodeId)
  $('#app').replaceChildren(...[
    h('header', {}, h('div', {}, h('h1', {}, 'Blast Radius'), h('p', { class: 'sub' }, `${state.org} · updated ${new Date(state.at).toLocaleTimeString()}${state.simulated ? ' · simulated Cisco network' : ''}`)), h('span', { class: 'grow' }),
      h('span', { class: `state ${state.incident ? 'bad' : ''}` }, state.incident ? `${count(state.incident.targets.length, 'failure')} right now` : 'No failures right now'),
      h('button', { class: 'btn', disabled: busy, onclick: () => run(async () => { state = await api('/api/refresh', {}) }) }, 'Refresh'),
      h('button', { class: 'btn', onclick: () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; store('br-theme', t); render() } }, document.documentElement.dataset.theme === 'dark' ? 'Light theme' : 'Dark theme')),
    state.problem && h('div', { class: 'note' }, `The last refresh failed, so this shows older data. ${state.problem}`),
    state.notes.length > 0 && h('div', { class: 'note' }, `Some data is missing: ${state.notes.join('; ')}`),
    h('form', { class: 'ask', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) submit(input.value.trim()) } }, input, h('button', { class: 'btn primary', disabled: busy }, busy ? 'Working…' : 'Ask')),
    h('div', { class: 'chips' }, ['What breaks if I reboot the Dallas firewall?', 'What does Approve invoices depend on?', 'What are our weakest points?', 'Is anything down right now?'].map((q) => h('button', { class: 'chip', disabled: busy, onclick: () => submit(q) }, q))),
    h('section', { class: `card result ${sm?.down ? 'hit' : ''}`, 'aria-live': 'polite' },
      h('div', {}, h('p', { class: 'say' }, reply?.text ?? (i ? sentence(i, live) : 'Everything is running. Click anything on the network side of the map to see what would stop without it. Click more to fail them together.')),
        reply?.by && h('p', { class: 'sub' }, reply.by),
        !reply && i && sm.unknown > 0 && h('p', { class: 'sub' }, `Not assessed: ${names(i.unknown.map((u) => u.name))}. ${i.unknown[0].reason}.`),
        i?.already.length > 0 && h('p', { class: 'sub' }, `Already stopped by the current incident: ${names(i.already.map((a) => a.name))}.`)),
      i && h('div', { class: 'nums' }, h('div', { class: sm.down ? 'hot' : '' }, h('b', {}, sm.down), h('span', {}, 'automations stop')), h('div', {}, h('b', {}, money(sm.costPerHour)), h('span', {}, 'estimated per hour')), h('div', {}, h('b', {}, sm.usersOffline), h('span', {}, 'user devices offline')), h('div', {}, h('b', {}, sm.degraded), h('span', {}, 'left without backup'))),
      (picked.length > 0 || live) && h('div', { class: 'row' },
        picked.map((id) => h('button', { class: 'tag', title: 'Remove', onclick: () => toggle(id) }, state.nodes.find((n) => n.id === id)?.label ?? id, ' ✕')), h('span', { class: 'grow' }),
        state.simulated && breakable.length > 0 && h('button', { class: 'btn danger', disabled: busy, onclick: () => lab('break', breakable) }, 'Break it in the simulator'),
        state.simulated && state.incident && h('button', { class: 'btn', disabled: busy, onclick: () => lab('reset', ['']) }, 'Repair everything'),
        picked.length > 0 && h('button', { class: 'btn', onclick: () => choose([]) }, 'Clear'))),
    h('section', { class: 'card mapbox' }, h('div', { class: 'mapbar' }, h('h2', {}, 'From network to business'), h('div', { class: 'key' }, [['f', '✕', 'Failed or stopped'], ['g', '!', 'Partly stopped or no backup left'], ['', '?', 'Cannot be assessed'], ['', '┄', 'Reads data from']].map(([c, m, t]) => h('span', {}, h('i', { class: c }, m), t)))), h('div', { class: 'scroll' }, drawMap(wave))),
    i?.down.length > 0 && h('div', { class: 'grid' },
      h('section', { class: 'card wide' }, h('h2', {}, 'What stops, most costly first'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Automation'), h('th', {}, 'Why'), h('th', { class: 'num' }, 'Per hour'))), h('tbody', {}, i.down.map((d) => h('tr', {}, h('td', {}, d.name, h('small', {}, `${d.process}${d.owner ? ` · ${d.owner.name}` : ''}`)), h('td', {}, d.reason), h('td', { class: 'num' }, money(d.costPerHour))))))),
      h('section', { class: 'card' }, h('h2', {}, `Message for ${count(i.owners.length, 'owner')}`), (() => {
        const t = h('textarea', { 'aria-label': 'Message to owners' }); t.value = draft(i, live)
        return [t, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(t.value).then(() => toast('Copied'), () => { t.select(); toast('Press Ctrl+C to copy') }) }, 'Copy'),
          h('button', { class: 'btn', onclick: () => { location.href = `mailto:${i.owners.map((o) => encodeURIComponent(o.email)).join(',')}?subject=${encodeURIComponent(live ? 'Network incident affecting your automations' : 'Planned network work affecting your automations')}&body=${encodeURIComponent(t.value.replaceAll('\n', '\r\n'))}` } }, 'Open as email'), h('span', { class: 'sub' }, 'Nothing is sent from here.'))]
      })())),
    h('div', { class: 'grid' },
      h('section', { class: 'card wide' }, h('h2', {}, 'Weakest points'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'If this one thing fails'), h('th', { class: 'num' }, 'Automations'), h('th', { class: 'num' }, 'Users offline'), h('th', { class: 'num' }, 'Per hour'))), h('tbody', {}, state.weak.slice(0, 8).map((w) => h('tr', {}, h('td', {}, h('button', { class: 'link', onclick: () => { choose([w.id]); scrollTo({ top: 0, behavior: 'smooth' }) } }, w.label), h('small', {}, w.site)), h('td', { class: 'num' }, w.down), h('td', { class: 'num' }, w.usersOffline), h('td', { class: 'num' }, money(w.costPerHour))))))),
      h('section', { class: 'card wide' }, h('h2', {}, 'Where each server was found'), h('p', { class: 'sub' }, gaps.length ? `${count(gaps.length, 'server')} could not be matched. Pick the right device so its automations can be assessed.` : 'Every server is matched to the network.'),
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Server'), h('th', {}, 'Match'))), h('tbody', {}, [...gaps, ...state.machines.filter((m) => m.nodeId)].map((m) => h('tr', {}, h('td', {}, m.machine, h('small', {}, m.roles.join(', '))), h('td', {}, m.detail, m.confidence === 'confirmed' && [' ', h('button', { class: 'link', onclick: () => mapTo(m.key, null) }, 'Undo')], m.confidence === 'none' && h('select', { 'aria-label': `Device for ${m.machine}`, disabled: busy, onchange: (e) => e.target.value && mapTo(m.key, e.target.value) }, h('option', { value: '' }, 'Choose the device…'), [...state.candidates].sort((a, b) => /-PC-/.test(a.label) - /-PC-/.test(b.label)).map((c) => h('option', { value: c.key }, c.label)))))))))),
    state.alerts.length > 0 && h('section', { class: 'card', style: 'margin-top:16px' }, h('h2', {}, 'ThousandEyes alerts'), state.alerts.map((a) => h('p', {}, `${a.test} · ${a.severity} since ${new Date(a.since).toLocaleTimeString()}`))),
  ].filter(Boolean))
  $('.scroll').scrollLeft = oldScroll
  if (hadAsk) $('#q').focus({ preventScroll: true }); else if (focusId) document.querySelector(`[data-id="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true })
}
async function boot() {
  if (!key) return gate(false)
  try { state = await api('/api/state'); render(!!state.incident) } catch (e) { if (e) $('#app').replaceChildren(h('div', { class: 'card gate' }, h('h1', {}, 'Blast Radius is not ready'), h('p', { class: 'muted' }, e.message), h('br'), h('button', { class: 'btn primary', onclick: boot }, 'Try again'))) }
}
document.documentElement.dataset.theme = store('br-theme') ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
boot()
setInterval(async () => {
  if (!state || busy || document.hidden || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return
  try { const n = await api('/api/state'); if (busy || !state) return; const was = JSON.stringify(state.incident?.targets); state = n; render(JSON.stringify(n.incident?.targets) !== was) } catch { /* next tick tries again */ }
}, 30000)
