/**
 * styles.ts 测试：客户端样式（暂停按钮 / 状态徽标 / 确认条）与一次性注入。
 *
 * 断言两条不变量：CSS 必需的选择器与主题令牌齐备（少一条按钮就掉出 composer
 * 同一视觉语言）；injectClientCss 幂等（重复挂载只留一个 style 标签）、无 document
 * 时静默跳过（SSR / 宿主无 DOM 不抛错）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLIENT_CSS, injectClientCss } from '../src/client/styles.ts'
import { createFakeDocument, withGlobals } from './lib/fake-dom.mjs'

test('CLIENT_CSS：暂停按钮 / 状态徽标 / 确认条的选择器与令牌齐备', () => {
  assert.match(CLIENT_CSS, /\.sg-pause\{display:inline-flex/)
  assert.match(CLIENT_CSS, /\.sg-pause:disabled\{opacity:/)
  assert.match(CLIENT_CSS, /\.sg-pause\[aria-pressed='true'\]\{border-color:var\(--dsw-alias-state-warning-primary/)
  assert.match(CLIENT_CSS, /\.sg-status\.sg-peak\{/)
  assert.match(CLIENT_CSS, /\.sg-status\.sg-weekend\{/)
  assert.match(CLIENT_CSS, /\.sg-confirm-btn\{/)
  // 与 composer 同行控件等高（24px），少一条就掉队
  assert.match(CLIENT_CSS, /height:24px/)
  assert.ok(CLIENT_CSS.trim().startsWith('.sg-pause{'), '首条规则是暂停按钮')
})

test('injectClientCss：注入一个 data-plugin-css 标签，重复调用幂等', () => {
  const doc = createFakeDocument()
  const run = () => withGlobals({ document: doc }, injectClientCss)
  run()
  run()
  assert.equal(doc.head.children.length, 1, '重复调用不叠加标签')
  const tag = doc.head.children[0]
  assert.equal(tag.tagName, 'STYLE')
  assert.equal(tag.dataset.pluginCss, 'session-guard-client')
  assert.equal(tag.dataset.plugin, 'dsh-session-guard')
  assert.equal(tag.textContent, CLIENT_CSS)
})

test('injectClientCss：已存在同标签不再追加；无 document 时静默跳过', () => {
  const doc = createFakeDocument()
  const existing = doc.createElement('style')
  existing.dataset.pluginCss = 'session-guard-client'
  doc.head.appendChild(existing)
  withGlobals({ document: doc }, injectClientCss)
  assert.equal(doc.head.children.length, 1)
  assert.equal(doc.head.children[0], existing)
  assert.doesNotThrow(() => withGlobals({ document: undefined }, injectClientCss))
})
