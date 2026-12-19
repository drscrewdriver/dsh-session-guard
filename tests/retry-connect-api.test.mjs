/**
 * retry.js — connect（trae / workbuddy）API 异常：宿主 llm-retry 短接 + 自身 turn/end 自动重试跳过。
 *
 * 用 fake waterfall 直接调用 `agent/request-error` 监听（宿主由外层向内的顺序，见 findings），
 * 再用 `retry.onEvent` 模拟同一回合的 `turn/end`，断言不产生 `agent.followup`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRetry, DEFAULT_RETRY } from '../lib/retry.js'

const settle = (ms) => new Promise((r) => setTimeout(r, ms))

function harness({ cfg = {} } = {}) {
  const sent = []
  const logs = []
  const listeners = []
  const ctx = {
    agents: new Map([['s1', { status: 'idle', followup: (m) => sent.push(m) }]]),
    logger: { info: (m) => logs.push(String(m)), warn: (m) => logs.push(`WARN ${m}`) },
    on: (event, fn, options) => {
      listeners.push({ event, fn, options })
      return () => {}
    },
  }
  let current = {
    ...DEFAULT_RETRY,
    retryEnabled: true,
    retryGraceMs: 5,
    retryCooldownMs: 60,
    retryBackoffFactor: 1,
    retryBackoffMaxMs: 60,
    retryMaxConsecutive: 3,
    retryPauseWhenOffline: false,
    ...cfg,
  }
  const retry = createRetry({ ctx, getSettings: () => current, isFrozen: () => false, probe: async () => true })
  const emit = (type, data) => retry.onEvent({ id: 's1' }, { type, data })
  /** 调一次 `agent/request-error` waterfall：返回 next 是否被调用与监听返回值。 */
  const requestError = (payload) => {
    const l = listeners.find((x) => x.event === 'agent/request-error')
    assert.ok(l, 'agent/request-error 监听必须注册')
    let nextCalled = 0
    const result = l.fn(payload, () => {
      nextCalled += 1
      return { kind: 'retry' }
    })
    return { result, nextCalled, listener: l }
  }
  return { retry, sent, logs, listeners, emit, requestError, state: () => retry.state('s1') }
}

const CONNECT_ERROR = {
  agent: { session: { id: 's1' } },
  turn: 1,
  provider: 'trae',
  failure: { code: 'RATE_LIMIT', status: 429, message: 'Trae throttled the SOLO channel (Trae code 4011)' },
}
const CONNECT_END = { turn: 1, reason: { kind: 'error', error: { code: 'RATE_LIMIT', status: 429 } } }
const TRANSIENT_END = { turn: 2, reason: { kind: 'error', error: { code: 'OVERLOADED', message: 'busy' } } }

test('监听注册：agent/request-error 以 prepend 排到宿主 llm-retry 外层', () => {
  const h = harness()
  const l = h.listeners.find((x) => x.event === 'agent/request-error')
  assert.ok(l, '必须注册 agent/request-error')
  assert.deepEqual(l.options, { prepend: true })
})

test('connect 异常：不调用 next（宿主 llm-retry 看不到失败），返回 undefined', () => {
  const h = harness()
  const r = h.requestError(CONNECT_ERROR)
  assert.equal(r.result, undefined)
  assert.equal(r.nextCalled, 0, '外层不得放行到 llm-retry')
  // 换 provider 家族与永久码同样短接
  const wb = h.requestError({
    agent: { id: 's1' },
    turn: 3,
    provider: 'workbuddy-global',
    failure: { code: 'AUTH', status: 403, message: 'account_restricted' },
  })
  assert.equal(wb.nextCalled, 0)
  assert.equal(wb.result, undefined)
})

test('非 connect provider：调用 next，重试决策交回宿主', () => {
  const h = harness()
  const r = h.requestError({ agent: { session: { id: 's1' } }, turn: 1, provider: 'deepseek-official', failure: { code: 'RATE_LIMIT' } })
  assert.equal(r.nextCalled, 1)
  assert.deepEqual(r.result, { kind: 'retry' })
  const opencode = h.requestError({ agent: { session: { id: 's1' } }, provider: 'opencode-go', failure: { code: 'AUTH' } })
  assert.equal(opencode.nextCalled, 1)
})

test('豁免码：ABORTED / CONTEXT_WINDOW_EXCEEDED / IMAGE_OFFLOAD_REQUIRED 调用 next', () => {
  const h = harness()
  for (const code of ['ABORTED', 'CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED']) {
    const r = h.requestError({ agent: { session: { id: 's1' } }, turn: 1, provider: 'trae', failure: { code } })
    assert.equal(r.nextCalled, 1, `${code} 必须放行`)
  }
})

test('大小写/空白 provider 仍判 connect（不因包装差异漏拦）', () => {
  const h = harness()
  const r = h.requestError({ agent: { session: { id: 's1' } }, turn: 1, provider: '  TRAE ', failure: { code: 'rate_limit' } })
  assert.equal(r.nextCalled, 0)
})

test('异常回合 turn/end error → 不排自动重试（等过 grace 也不发）', async () => {
  const h = harness()
  h.requestError(CONNECT_ERROR)
  h.emit('turn/end', CONNECT_END)
  await settle(40)
  assert.equal(h.sent.length, 0, 'connect 异常回合不得由本插件补一次重试')
  assert.equal(h.state().pending, false)
  assert.ok(h.logs.some((m) => m.includes('trae:RATE_LIMIT')), '日志必须能定位 provider:code')
})

test('非 connect 同码回合照旧重试（不误伤 429/502）', async () => {
  const h = harness()
  h.requestError({ agent: { session: { id: 's1' } }, turn: 2, provider: 'deepseek-official', failure: { code: 'RATE_LIMIT', status: 429 } })
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1, '非 connect provider 的 429 仍由本插件重试')
})

test('connect 异常记录只影响同回合：成功回合清记录后不受影响', async () => {
  const h = harness()
  h.requestError(CONNECT_ERROR)
  h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
  h.emit('turn/start', { turn: 2 })
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1, 'completed 之后记录必须被清掉，后续失败正常重试')
})

test('新回合 turn/start 清记录：上一回合的异常不误伤本回合', async () => {
  const h = harness()
  h.requestError(CONNECT_ERROR)
  h.emit('turn/start', { turn: 2 })
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
})

test('用户介入 user/message 清记录', async () => {
  const h = harness()
  h.requestError(CONNECT_ERROR)
  h.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
})

test('turn 不匹配不消费（记录只在同回合生效）', async () => {
  const h = harness()
  h.requestError({ ...CONNECT_ERROR, turn: 7 })
  h.emit('turn/end', TRANSIENT_END) // turn 2 ≠ 7
  await settle(30)
  assert.equal(h.sent.length, 1)
})

test('缺少 agent/session 的载荷仍短接宿主重试', () => {
  const h = harness()
  const r = h.requestError({ provider: 'workbuddy', failure: { code: 'SERVER', status: 502 } })
  assert.equal(r.nextCalled, 0)
  assert.equal(r.result, undefined)
})

test('判定异常 fail-open：监听本身不抛，放行给内层', () => {
  const h = harness()
  // 让 payload 取值抛错（Proxy 的 get 抛），验证 catch → next()
  const hostile = new Proxy({}, {
    get() { throw new Error('boom') },
  })
  let threw = false
  let r
  try {
    r = h.requestError(hostile)
  } catch {
    threw = true
  }
  assert.equal(threw, false, '监听不得把异常抛给宿主')
  assert.equal(r.nextCalled, 1, '判定异常必须放行（fail-open）')
})

test('queued 重试定时器在异常回合被清掉（防幽灵重试）', async () => {
  const h = harness({ cfg: { retryGraceMs: 40 } })
  // 先排一次正常瞬时失败的重试（定时器 40ms 后发）
  h.emit('turn/end', TRANSIENT_END)
  assert.equal(h.state().pending, true)
  // 紧接着同会话出现 connect 异常并收尾 → 必须清掉等待中的定时器
  h.requestError({ agent: { session: { id: 's1' } }, turn: 3, provider: 'trae', failure: { code: 'RATE_LIMIT' } })
  h.emit('turn/end', { turn: 3, reason: { kind: 'error', error: { code: 'RATE_LIMIT' } } })
  assert.equal(h.state().pending, false)
  await settle(80)
  assert.equal(h.sent.length, 0, '排队中的重试必须被取消')
})
