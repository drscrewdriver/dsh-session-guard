// TUI 可见反馈：拉门时必须向会话追加一条 plugin 源 user/message（dsh-tui 折叠成 `· …`）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createStepGate } from '../lib/step-gate.js'
import { buildHoldNoticeMessage } from '../lib/hold-notice.js'

function makeGate() {
  return createStepGate({
    // manual 暂停绕过 enabled/峰谷判定，只保留互斥铁律
    getSettings: () => ({}),
    shouldHoldSession: () => true,
    isHeldByDeferrals: () => false,
    isRootAgent: () => true,
    logger: { warn() {}, error() {}, info() {} },
    onHold: (sessionId, agent, info) => {
      agent.session.append('user/message', buildHoldNoticeMessage(info), { surfaceOp: 'append' })
    },
  })
}

/** 假 agent：session.append 把调用记到 list 里。 */
function makeAgent(id, list) {
  return {
    id,
    session: {
      append: (event, message, opts) => { list.push({ event, message, opts }) },
    },
  }
}

test('step 抬门时追加 plugin 源 user/message（TUI 一行反馈）', async () => {
  const appended = []
  const gate = makeGate()
  gate.requestPause('s1')
  const agent = makeAgent('s1', appended)
  let released = false
  const holding = gate.hold({ agent, step: 2, turn: 3, signal: null }, () => { released = true; return Promise.resolve({ kind: 'enter', messages: [] }) })
  assert.equal(appended.length, 1, '拉门应立即追加一条消息')
  assert.equal(appended[0].event, 'user/message')
  assert.equal(appended[0].message.source.kind, 'plugin:session-guard')
  assert.equal(appended[0].message.source.form, 'notice')
  assert.equal(appended[0].opts.surfaceOp, 'append')
  assert.ok(String(appended[0].message.content[0].text).includes('手动暂停'))
  gate.release('s1', 'test')
  await holding
  assert.equal(released, true)
})

test('同一门控不会重复追加（onHold 去重由调用方负责，这里只验证只调一次）', async () => {
  const appended = []
  const gate = makeGate()
  gate.requestPause('s2')
  const agent = makeAgent('s2', appended)
  const holding = gate.hold({ agent, step: 2, turn: 1, signal: null }, () => Promise.resolve({ kind: 'enter', messages: [] }))
  assert.equal(appended.length, 1)
  gate.release('s2', 'test')
  await holding
})
test('buildHoldNoticeMessage：producer-owned kind 与文案分支', async () => {
  const { buildHoldNoticeMessage: build } = await import('../lib/hold-notice.js')
  const manual = build({ why: 'step', step: 2, turn: 1, manual: true, since: 123 })
  assert.equal(manual.id, 'guard-123')
  assert.equal(manual.role, 'user')
  assert.equal(manual.source.kind, 'plugin:session-guard')
  assert.equal(manual.source.form, 'notice')
  assert.match(manual.content[0].text, /手动暂停/)
  assert.match(manual.content[0].text, /step 2/)
  const peak = build({ why: 'peak', step: 0, turn: 0, manual: false, since: 0 })
  assert.match(peak.content[0].text, /高峰拦截/)
  assert.match(peak.content[0].text, /step \?/)
  const gate = build({ why: 'auto', step: 5, turn: 0, manual: false, since: 0 })
  assert.match(gate.content[0].text, /门控\(auto\)/)
})
