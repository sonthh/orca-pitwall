// Builders for synthetic Codex rollout rows, shaped like Codex CLI 0.131 and 0.178 write them. All data here is invented.
const T0 = Date.parse('2026-01-01T10:00:00Z')
let ordinal = 0
const row = (s: number, type: string, payload: unknown) => JSON.stringify({ timestamp: new Date(T0 + s * 1000).toISOString(), ordinal: ordinal++, type, payload })
const event = (s: number, type: string, payload: Record<string, unknown> = {}) => row(s, 'event_msg', { type, ...payload })

export const codexMs = (s: number) => T0 + s * 1000

export const meta = (s: number, cwd = '/work/app') => row(s, 'session_meta', { id: 'sess', session_id: 'sess', cwd, cli_version: '0.178.0', model_provider: 'openai' })
export const turnContext = (s: number, model = 'gpt-6.2-sol', effort = 'medium') => row(s, 'turn_context', { cwd: '/work/app', model, effort })
export const taskStarted = (s: number, window = 475_000) => event(s, 'task_started', { turn_id: 't', started_at: Math.floor((T0 + s * 1000) / 1000), model_context_window: window })
export const taskComplete = (s: number) => event(s, 'task_complete', { turn_id: 't', last_agent_message: 'done', completed_at: Math.floor((T0 + s * 1000) / 1000) })

export function tokens(s: number, last: { input: number; cached?: number; output: number }, total: number, window = 475_000) {
  const usage = (input: number, cached: number, output: number, sum: number) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: sum })
  return event(s, 'token_count', {
    info: { total_token_usage: usage(total, 0, 0, total), last_token_usage: usage(last.input, last.cached ?? 0, last.output, last.input + last.output), model_context_window: window },
    rate_limits: { limit_id: 'codex' }
  })
}

/** token_count with no usage: Codex sends it to report rate limits. */
export const rateLimits = (s: number) => event(s, 'token_count', { info: null, rate_limits: { limit_id: 'codex' } })

const item = (s: number, body: Record<string, unknown>) => event(s, 'item_completed', { thread_id: 'sess', turn_id: 't', item: body, started_at_ms: T0 + s * 1000 - 200, completed_at_ms: T0 + s * 1000 })

export const userMessage = (s: number, text: string) => item(s, { type: 'UserMessage', id: `u${ordinal}`, content: [{ type: 'text', text, text_elements: [] }] })
export const agentMessage = (s: number, text: string) => item(s, { type: 'AgentMessage', id: `m${ordinal}`, content: [{ type: 'Text', text }], phase: 'final_answer' })
export const command = (s: number, id: string, script: string, exitCode = 0) =>
  item(s, { type: 'CommandExecution', id, command: ['/bin/zsh', '-lc', script], cwd: '/work/app', status: exitCode ? 'failed' : 'completed', exit_code: exitCode, aggregated_output: '' })
export const fileChange = (s: number, id: string, files: string[]) =>
  item(s, { type: 'FileChange', id, changes: Object.fromEntries(files.map((f) => [f, { type: 'update', unified_diff: '' }])), status: 'completed' })
export const mcpCall = (s: number, id: string, server: string, tool: string, failed = false) =>
  item(s, { type: 'McpToolCall', id, server, tool, arguments: {}, status: failed ? 'failed' : 'completed', result: { content: [], isError: failed } })
export const webSearch = (s: number, id: string, query: string) => item(s, { type: 'Extension', kind: 'web.search', id, query, action: { type: 'search', query } })

/** The model's own call rows; newer Codex writes them next to the items, older Codex writes only these. */
export const customCall = (s: number, callId: string, name: string, input: string) => row(s, 'response_item', { type: 'custom_tool_call', status: 'completed', call_id: callId, name, input })
export const customOutput = (s: number, callId: string, text = 'Script completed') => row(s, 'response_item', { type: 'custom_tool_call_output', call_id: callId, output: [{ type: 'input_text', text }] })
export const functionCall = (s: number, callId: string, name: string, args: Record<string, unknown>) => row(s, 'response_item', { type: 'function_call', name, arguments: JSON.stringify(args), call_id: callId })
export const functionOutput = (s: number, callId: string, exitCode = 0) =>
  row(s, 'response_item', { type: 'function_call_output', call_id: callId, output: `Chunk ID: abc123\nWall time: 0.1 seconds\nProcess exited with code ${exitCode}\nOutput:\nok` })
