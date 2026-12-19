/**
 * connect-api.js 纯逻辑：provider 家族 / 异常与豁免码矩阵 / 标签稳定性。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONNECT_API_EXEMPT_CODES,
  CONNECT_PROVIDER_FAMILIES,
  connectApiLabel,
  isConnectApiAnomaly,
  isConnectProvider,
  normalizeFailureCode,
  normalizeProvider,
} from '../lib/connect-api.js'

test('provider 家族：trae / workbuddy 全量变体命中', () => {
  const family = [
    'trae', 'trae-enterprise', 'trae-global', 'trae-solo-cn', 'trae-solo',
    'workbuddy', 'workbuddy-global',
  ]
  for (const id of family) assert.equal(isConnectProvider(id), true, `${id} 必须判为 connect 家族`)
})

test('provider 家族：非家族与近似串不命中', () => {
  for (const id of ['deepseek-official', 'deepseek-account', 'opencode-go', 'traeuser', 'workbuddy2', 'traestudio', '']) {
    assert.equal(isConnectProvider(id), false, `${id} 不得判为 connect 家族`)
  }
  assert.equal(isConnectProvider(undefined), false)
  assert.equal(isConnectProvider(null), false)
  assert.equal(isConnectProvider(42), false)
  assert.equal(isConnectProvider({}), false)
})

test('provider 归一：大小写与前后空白不改变判定', () => {
  assert.equal(normalizeProvider('  Trae-Global '), 'trae-global')
  assert.equal(isConnectProvider('  TRAE  '), true)
  assert.equal(isConnectProvider(' WorkBuddy-Global '), true)
  assert.equal(isConnectApiAnomaly(' TRAE ', { code: 'rate_limit' }), true)
})

test('异常码矩阵：瞬时与永久都算异常', () => {
  for (const code of ['RATE_LIMIT', 'AUTH', 'QUOTA', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'UNKNOWN',
    'PI_AI_ERROR', 'MALFORMED_RESPONSE', 'EMPTY_RESPONSE', 'INVALID_REQUEST']) {
    assert.equal(isConnectApiAnomaly('trae', { code }), true, `${code} 必须判异常`)
  }
  assert.equal(isConnectApiAnomaly('workbuddy-global', { code: 'auth', status: 403 }), true)
  assert.equal(isConnectApiAnomaly('trae', { code: 'rate_limit', status: 429 }), true)
})

test('豁免码矩阵：取消与上下文/图片恢复不算异常', () => {
  for (const code of CONNECT_API_EXEMPT_CODES) {
    assert.equal(isConnectApiAnomaly('trae', { code }), false, `${code} 必须豁免`)
    assert.equal(isConnectApiAnomaly('workbuddy', { code: code.toLowerCase() }), false, `${code} 小写同样豁免`)
  }
})

test('非 connect provider 一律不算异常（豁免码之外的正常失败也不拦）', () => {
  assert.equal(isConnectApiAnomaly('deepseek-official', { code: 'RATE_LIMIT' }), false)
  assert.equal(isConnectApiAnomaly('opencode-go', { code: 'AUTH' }), false)
  assert.equal(isConnectApiAnomaly(undefined, { code: 'SERVER' }), false)
})

test('code 归一与缺失兜底', () => {
  assert.equal(normalizeFailureCode({ code: '  rate_limit ' }), 'RATE_LIMIT')
  assert.equal(normalizeFailureCode({}), '')
  assert.equal(normalizeFailureCode(undefined), '')
  assert.equal(normalizeFailureCode({ code: 429 }), '')
  // 缺失 failure：connect provider 仍按异常处理（事件本身就是失败）
  assert.equal(isConnectApiAnomaly('trae', undefined), true)
  assert.equal(isConnectApiAnomaly('trae', {}), true)
})

test('label 稳定：<provider>:<CODE>，长文案不进入', () => {
  assert.equal(connectApiLabel('trae', { code: 'RATE_LIMIT', message: 'x'.repeat(500) }), 'trae:RATE_LIMIT')
  assert.equal(connectApiLabel(' WorkBuddy-Global ', { code: 'auth' }), 'workbuddy-global:AUTH')
  assert.equal(connectApiLabel('trae', {}), 'trae:UNKNOWN')
  assert.equal(connectApiLabel(undefined, { code: 'SERVER' }), 'unknown:SERVER')
  assert.equal(connectApiLabel('trae', { code: 'RATE_LIMIT' }), connectApiLabel('trae', { code: 'RATE_LIMIT' }))
})

test('家族常量与豁免常量是对外契约', () => {
  assert.deepEqual([...CONNECT_PROVIDER_FAMILIES], ['trae', 'workbuddy'])
  assert.deepEqual([...CONNECT_API_EXEMPT_CODES].sort(), ['ABORTED', 'CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED'])
})
