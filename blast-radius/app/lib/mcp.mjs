// Stateless MCP server (Streamable HTTP, JSON responses) for Copilot Studio and any other MCP client.
import { TOOLS, callTool } from './tools.mjs'

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
export async function handleMcp(msg, getModel) {
  if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
  if (msg.id === undefined) return null // notification
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } })
  switch (msg.method) {
    case 'initialize': return ok({ protocolVersion: VERSIONS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'blast-radius', title: 'Blast Radius', version: '1.0.0' }, instructions: 'Use these tools to tell which business processes stop when network equipment fails. Items under cannotAssess are not confirmed safe.' })
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools: TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } })) })
    case 'tools/call': {
      if (!TOOLS.some((t) => t.name === msg.params?.name)) return fail(-32602, `Unknown tool: ${msg.params?.name}`)
      try {
        const r = callTool(await getModel(), msg.params.name, msg.params.arguments)
        return ok({ content: [{ type: 'text', text: r.error ?? JSON.stringify(r.data) }], isError: !!r.error })
      } catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }) }
    }
    default: return fail(-32601, `Method not found: ${msg.method}`)
  }
}
