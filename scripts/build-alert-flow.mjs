// Writes the "Blast Map - Breach watch" solution file. Used by the deploy script; the app builds the same file in the browser.
// node scripts/build-alert-flow.mjs <out.zip> --alertTo=a@x.com --domains=x.com [--suppliers=] [--brands=] [--appUrl=] [--keyed=true] [--perMinute=10]
// Without --keyed=true the flow needs no key: it has no Have I Been Pwned connection and does not check staff one by one.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const [out, ...rest] = process.argv.slice(2)
const arg = Object.fromEntries(rest.map((x) => { const i = x.indexOf('='); return [x.slice(2, i), x.slice(i + 1)] }))
if (!out) { console.error('Give the output file name.'); process.exit(1) }
const js = (await build({ entryPoints: [join(here, '../src/alertFlow.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' })).outputFiles[0].text
const { answerFiles, checkSettings, cleanDomain, solutionFiles, splitList, zip } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const list = (k) => splitList(arg[k] ?? '')
const keyed = arg.keyed === 'true'
const s = { keyless: !keyed, gangTracker: arg.gangTracker === 'true', alertTo: list('alertTo'), domains: list('domains').map(cleanDomain), suppliers: list('suppliers').map(cleanDomain), brands: list('brands'), extraFeeds: [], checkPeople: keyed, notifyEmployee: false, checkLookalikes: true, checkDarkWeb: true, domainApi: keyed ? arg.domainApi || undefined : undefined, searchApi: arg.searchApi || undefined, askToLock: keyed && arg.askToLock === 'true', resultsSite: arg.resultsSite || undefined, perMinute: Number(arg.perMinute ?? 10), appUrl: arg.appUrl ?? '' }
const errors = checkSettings(s)
if (arg.kind === 'answers' && !s.resultsSite) errors.push('The answer flow needs a results site.')
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
writeFileSync(out, zip(arg.kind === 'answers' ? answerFiles(s.resultsSite, s.appUrl) : solutionFiles(s)))
