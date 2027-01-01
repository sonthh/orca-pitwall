// Builders for synthetic DeepSeek Harness session records (session.v4.jsonl). All data here is invented.
const T0 = Date.parse('2026-01-01T10:00:00Z')
let seq = 0
const rec = (s: number, type: string, data: Record<string, unknown>) => JSON.stringify({ type, seq: seq++, time: T0 + s * 1000, data })

export const dshMs = (s: number) => T0 + s * 1000
export const session = (s: number, cwd = '/work/app') => rec(s, 'session', { id: 'sess', cwd })
export const requestContext = (s: number, model = 'deepseek-v4', contextWindow = 1_048_000) => rec(s, 'request/context', { provider: 'deepseek', model, contextWindow })
export const requestHeader = (s: number, model = 'deepseek-v4', reasoningEffort = 'high') => rec(s, 'request/header', { header: { config: { model, reasoningEffort } } })
export const turnStart = (s: number, turn = 1) => rec(s, 'turn/start', { turn })
export const turnEnd = (s: number, turn = 1) => rec(s, 'turn/end', { turn, reason: { kind: 'completed' } })
export const userMessage = (s: number, text: string) => rec(s, 'user/message', { content: [{ type: 'text', text }] })
export const toolCall = (s: number, callId: string, name: string, args: Record<string, unknown>) => rec(s, 'tool/call', { turn: 1, callId, name, arguments: JSON.stringify(args) })
export const toolResult = (s: number, toolCallId: string, isError = false) => rec(s, 'tool/result', { turn: 1, toolCallId, message: { role: 'tool', isError } })
