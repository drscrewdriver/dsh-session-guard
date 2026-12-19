/**
 * retry.js 测试：失败分类 / 自适应退避 / 决策 / 冻结让路（D9）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyTurnEnd,
  isTransientFailure,
  isPeakDeferredFailure,
  effectiveCooldown,
  cooldownRemaining,
  retryGatesOpen,
  shouldRetry,
  freshRetryState,
  createRetry,
  DEFAULT_RETRY,
  PEAK_DEFERRED_CODE,
} from '../lib/retry.js'

const CFG = { ...DEFAULT_RETRY, retryEnabled: true }

test('isTransientFailure：瞬时 vs 永久', () => {
  assert.equal(isTransientFailure({ message: 'socket hang up' }), true)
  assert.equal(isTransientFailure({ code: 'UPSTREAM', message: 'upstream error', status: 502 }), true)
  assert.equal(isTransientFailure({ code: 'RATE_LIMIT_EXCEEDED', message: 'too many', status: 429 }), true)
  assert.equal(isTransientFailure({ message: 'invalid api key', status: 401 }), false)
  assert.equal(isTransientFailure({ message: 'insufficient balance' }), false)
  assert.equal(isTransientFailure({ message: 'model not found' }), false)
  assert.equal(isTransientFailure({ message: 'context length exceeded' }), false)
})

test('classifyTurnEnd：可重试/不可重试 reason', () => {
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'network timeout' }), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'invalid api key' }), false)
  assert.equal(classifyTurnEnd({ kind: 'interrupted' }), true)
  assert.equal(classifyTurnEnd({ kind: 'max-tokens' }), true)
  assert.equal(classifyTurnEnd({ kind: 'completed' }), false)
  assert.equal(classifyTurnEnd({ kind: 'aborted' }), false) // 用户停
  assert.equal(classifyTurnEnd({ kind: 'blocked' }), false) // 策略拒
})

test('effectiveCooldown：乘性退避 + 封顶', () => {
  assert.equal(effectiveCooldown(0, 20000, 2, 300000), 20000)
  assert.equal(effectiveCooldown(1, 20000, 2, 300000), 40000)
  assert.equal(effectiveCooldown(2, 20000, 2, 300000), 80000)
  assert.equal(effectiveCooldown(10, 20000, 2, 300000), 300000)
})

test('shouldRetry：基础决策', () => {
  const now = 1_000_000
  const s = freshRetryState()
  assert.equal(shouldRetry(s, CFG, false, now), true)
  // 冻结让路（D9）
  assert.equal(shouldRetry(s, CFG, true, now), false)
  // 开关关闭
  assert.equal(shouldRetry(s, { ...CFG, retryEnabled: false }, false, now), false)
  // 已有排队
  assert.equal(shouldRetry({ ...s, pending: true }, CFG, false, now), false)
  // 连续上限
  assert.equal(shouldRetry({ ...s, consecutive: CFG.retryMaxConsecutive }, CFG, false, now), false)
  // 冷却期内
  assert.equal(shouldRetry({ ...s, lastAttemptAt: now - 1000 }, CFG, false, now), false)
  // 冷却过后
  assert.equal(shouldRetry({ ...s, lastAttemptAt: now - CFG.retryCooldownMs - 1 }, CFG, false, now), true)
})

// ── 与全局重试的边界（findings F9）：只短路自己的精确码，429 等一律保留 ──

test('PEAK_DEFERRED（结构化 code）→ 不重试', () => {
  assert.equal(isPeakDeferredFailure({ code: PEAK_DEFERRED_CODE }), true)
  assert.equal(isTransientFailure({ code: PEAK_DEFERRED_CODE }), false)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { code: PEAK_DEFERRED_CODE }), false)
})

test('PEAK_DEFERRED（DSH 压成 UNKNOWN 后的 message 哨兵）→ 不重试', () => {
  const failure = { code: 'UNKNOWN', message: 'PEAK_DEFERRED: peak hours: deepseek-official/x deferred' }
  assert.equal(isPeakDeferredFailure(failure), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, failure), false)
})

test('429 保留：RATE_LIMIT / 文案 429 / status 429 仍判瞬时（重试不丢）', () => {
  assert.equal(classifyTurnEnd({ kind: 'error' }, { code: 'RATE_LIMIT' }), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: '429 Too Many Requests' }), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { status: 429, message: 'rate limited' }), true)
  assert.equal(isTransientFailure({ code: 'RATE_LIMIT', status: 429 }), true)
})

test('传输类保留：TRANSPORT / ECONNRESET / 超时仍判瞬时', () => {
  assert.equal(classifyTurnEnd({ kind: 'error' }, { code: 'TRANSPORT' }), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'read ECONNRESET' }), true)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'request timeout' }), true)
})

test('永久失败不回归：鉴权 / 余额 / 模型不存在 / 上下文超限仍判永久', () => {
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'invalid api key', status: 401 }), false)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'insufficient balance' }), false)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'model not found' }), false)
  assert.equal(classifyTurnEnd({ kind: 'error' }, { message: 'context length exceeded' }), false)
})

test('哨兵必须是精确前缀：相似但不含冒号前缀的文案不误判', () => {
  assert.equal(isPeakDeferredFailure({ message: 'PEAK_DEFERRED without colon' }), false)
  assert.equal(isPeakDeferredFailure({ message: 'some PEAK_DEFERRED: in the middle' }), false)
  assert.equal(isPeakDeferredFailure({}), false)
  assert.equal(isPeakDeferredFailure(undefined), false)
})

// ── 冷却重排（快速失败不再永久丢重试） ──

test('cooldownRemaining / retryGatesOpen：冷却与门禁分离', () => {
  const now = 1_000_000
  const s = { ...freshRetryState(), consecutive: 1, lastAttemptAt: now - 1000 }
  assert.equal(cooldownRemaining(s, CFG, now), CFG.retryCooldownMs * 2 - 1000)
  assert.equal(retryGatesOpen(s, CFG, false), true)
  assert.equal(shouldRetry(s, CFG, false, now), false)
  assert.equal(retryGatesOpen({ ...s, pending: true }, CFG, false), false)
  assert.equal(retryGatesOpen(s, CFG, true), false)
  assert.equal(retryGatesOpen({ ...s, consecutive: CFG.retryMaxConsecutive }, CFG, false), false)
  assert.equal(retryGatesOpen(s, { ...CFG, retryEnabled: false }, false), false)
})

const settle = (ms) => new Promise((r) => setTimeout(r, ms))
const TRANSIENT_END = { reason: { kind: 'error', error: { code: 'OVERLOADED', message: 'busy' } } }

function retryHarness({ cfg = {} } = {}) {
  const sent = []
  const ctx = {
    agents: new Map([['s1', { status: 'idle', followup: (m) => sent.push(m) }]]),
    logger: { info: () => {}, warn: () => {} },
    on: () => () => {},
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
  return {
    retry,
    sent,
    emit,
    setCfg: (patch) => { current = { ...current, ...patch } },
    state: () => retry.state('s1'),
  }
}

test('冷却期内再次失败 → 排到冷却结束再试，3 次连续上限能用满', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
  assert.equal(h.state().consecutive, 1)
  // 重试回合 30ms 内又失败（< 冷却 60ms）：旧逻辑在 turn/end 当时直接丢弃，永远不再排
  h.emit('turn/end', TRANSIENT_END)
  await settle(20)
  assert.equal(h.sent.length, 1, '冷却未到不得立刻发')
  await settle(60)
  assert.equal(h.sent.length, 2, '冷却结束后应发第 2 次')
  assert.equal(h.state().consecutive, 2)
  h.emit('turn/end', TRANSIENT_END)
  await settle(90)
  assert.equal(h.sent.length, 3, '第 3 次重试应能用上')
  assert.equal(h.state().consecutive, 3)
  h.emit('turn/end', TRANSIENT_END)
  await settle(90)
  assert.equal(h.sent.length, 3, '到达连续上限后不再重试')
})

test('冷却排期的重试在用户介入时被取消（不出现幽灵重试）', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
  h.emit('turn/end', TRANSIENT_END) // 排到冷却结束
  h.emit('user/message', { source: { kind: 'user' }, content: [] }) // 用户介入
  await settle(90)
  assert.equal(h.sent.length, 1, '用户已介入，冷却到点也不得再发')
})

test('冷却排期的重试在回合完成时被取消（不出现幽灵重试）', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
  h.emit('turn/end', TRANSIENT_END) // 排到冷却结束
  h.emit('turn/end', { reason: { kind: 'completed' } })
  await settle(90)
  assert.equal(h.sent.length, 1, '回合已成功完成，冷却到点也不得再发')
  assert.equal(h.state().pending, false)
  assert.equal(h.state().consecutive, 0)
})

test('冷却排期的重试在回合被取消时被取消（不出现幽灵重试）', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
  h.emit('turn/end', TRANSIENT_END) // 排到冷却结束
  h.emit('turn/end', { reason: { kind: 'aborted' } })
  await settle(90)
  assert.equal(h.sent.length, 1, '用户已中止回合，冷却到点也不得再发')
  assert.equal(h.state().pending, false)
  assert.equal(h.state().consecutive, 0)
})

test('冷却排期的重试在合成回合开始时被取消（不出现幽灵重试）', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  await settle(30)
  assert.equal(h.sent.length, 1)
  h.emit('turn/end', TRANSIENT_END) // 排到冷却结束
  h.emit('turn/start', { reason: 'plugin-rollback' }) // 非模型白名单的合成回合
  await settle(90)
  assert.equal(h.sent.length, 1, '合成回合已开始，冷却到点也不得再发')
  assert.equal(h.state().pending, false)
})

test('到点复核读实时配置（retryText 热改生效）', async () => {
  const h = retryHarness()
  h.emit('turn/end', TRANSIENT_END)
  h.setCfg({ retryText: '新的重试文案' })
  await settle(30)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0].content[0].text, '新的重试文案')
})
