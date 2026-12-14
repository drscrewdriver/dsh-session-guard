/**
 * scope-face.ts 测试：卡片消费的 SettingsScope 结构面（纯类型声明，无运行时代码）。
 *
 * 该文件只有 interface，node:test 无从 import 断言行为，故沿用本仓 family-* 的
 * 源码结构钉做法，把「字段集合 + mode 三态」这个不变量钉死：mode 少了 'bridge'
 * 桥兜底分支就赋值不了，mutate 写成必选则老宿主整卡不可用。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const SRC = readFileSync(join(ROOT, 'src', 'client', 'scope-face.ts'), 'utf8')

test('scope-face.ts：SettingsScope 字段面与宿主 ConfigForm 对齐', () => {
  assert.match(SRC, /export interface SettingsScope<T>\s*\{/)
  for (const method of ['getSnapshot', 'subscribe', 'set', 'unset']) {
    assert.match(SRC, new RegExp('\\b' + method + '\\('), method + ' 在结构面上')
  }
  assert.match(SRC, /mutate\?\s*\(ops/, 'mutate 是可选能力（老宿主没有）')
  assert.match(SRC, /status:\s*'loading'\s*\|\s*'ready'\s*\|\s*'unavailable'/)
})

test('scope-face.ts：mode 三态必须同时承认 host / memory / bridge', () => {
  const union = SRC.match(/mode:\s*([^\n]+)/)
  assert.ok(union, 'mode 字段存在')
  for (const state of ['host', 'memory', 'bridge']) {
    assert.ok(union[1].indexOf("'" + state + "'") >= 0, 'mode 含 ' + state)
  }
})

test('scope-face.ts：保持纯类型面（若长出运行时代码，就该改用行为断言）', () => {
  assert.ok(!/^export\s+(function|const|class|let|var)\b/m.test(SRC))
  assert.equal((SRC.match(/^export\s/mg) || []).length, 1, '只导出 SettingsScope 一个接口')
})
