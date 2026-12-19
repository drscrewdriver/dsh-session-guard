/**
 * store.js 测试：storeRoot 的路径解析（DSH_HOME 不叠 .dsh）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { storeRoot, stateFilePath } from '../lib/store.js'

test('storeRoot：DSH_HOME 已是 dsh 家目录，不再叠一层 .dsh；缺省 ~/.dsh', () => {
  const saved = {
    DIR: process.env.DSH_SESSION_GUARD_STATE_DIR,
    DSH_HOME: process.env.DSH_HOME,
    HOME: process.env.HOME,
  }
  try {
    delete process.env.DSH_SESSION_GUARD_STATE_DIR
    process.env.DSH_HOME = '/opt/dsh-home'
    assert.equal(storeRoot(), join('/opt/dsh-home', 'session-guard'))
    assert.equal(stateFilePath('s-1'), join('/opt/dsh-home', 'session-guard', 's-1.json'))

    delete process.env.DSH_HOME
    process.env.HOME = '/home/alice'
    assert.equal(storeRoot(), join('/home/alice', '.dsh', 'session-guard'))

    process.env.DSH_SESSION_GUARD_STATE_DIR = '/tmp/sg'
    assert.equal(storeRoot(), '/tmp/sg')
  } finally {
    for (const [k, v] of [['DSH_SESSION_GUARD_STATE_DIR', saved.DIR], ['DSH_HOME', saved.DSH_HOME], ['HOME', saved.HOME]]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})
