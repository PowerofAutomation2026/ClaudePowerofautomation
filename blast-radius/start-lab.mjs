// Runs the whole thing on this computer: the Cisco simulator and Blast Radius. Only needs Node.js 22 or newer.
import { randomBytes } from 'node:crypto'
import { createSimulator } from './simulator/server.mjs'
import { createApp, configFromEnv } from './app/server.mjs'

const port = Number(process.env.PORT) || 4000
const simKey = randomBytes(24).toString('hex')
const appKey = process.env.APP_KEY || randomBytes(24).toString('hex')
const listen = (s, p) => new Promise((ok, no) => { s.once('error', no); s.listen(p, '127.0.0.1', ok) })
try {
  await listen(createSimulator({ key: simKey }), port + 1)
  await listen(createApp(await configFromEnv({ ...process.env, APP_KEY: appKey, SIM_API_KEY: simKey, SIMULATOR_URL: `http://127.0.0.1:${port + 1}` })), port)
} catch (e) { console.error(e.code === 'EADDRINUSE' ? `Port ${port} or ${port + 1} is in use. Set PORT to another number.` : e); process.exit(1) }
console.log(`\nBlast Radius lab is running. Open:\n\n  http://127.0.0.1:${port}/#key=${appKey}\n\nPress Ctrl+C to stop.\n`)
