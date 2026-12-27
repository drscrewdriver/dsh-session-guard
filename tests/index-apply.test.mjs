/**
 * index.js 装配测试：`apply()` 在最小 fake ctx 下能装好命令 / 监听 / 路由，
 * 且 `/pause` `/resume` `/cancel` handler 在无 live agent 时返回错误而不是抛错。
 *
 * 覆盖 C21（命令行为不变）与 C23（新增路径 fail-open）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, name, inject } from '../lib/index.js'

/** 最小 cordis 风格 ctx：effect 立即执行回调（与 cordis 语义一致）并收集 disposer。 */
function fakeCtx() {
  const commands = []
  const listeners = []
  const disposers = []
  const routes = []
  const provided = []
  const intervals = []
  const ctx = {
    agents: { get: () => undefined, roots: () => [], list: () => [] },
    std: { timer: { interval: (fn, ms) => { intervals.push({ fn, ms }); return { unref() {} } } } },
    webServer: { register: (def) => { routes.push(def); return () => {} } },
    commands: { register: (def) => { commands.push(def); return () => {} } },
    get: () => undefined,
    // 命令注册走 inject(['commands']) 门控（老宿主无 commands 服务时不激活）
    inject: (deps, cb) => { if (Array.isArray(deps) && deps.includes('commands')) cb(ctx) },
    provide: (key, value) => { provided.push([key, value]) },
    on: (event, fn) => { listeners.push([event, fn]); return () => {} },
    effect: (fn) => {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
    },
    logger: { warn() {}, error() {}, info() {} },
  }
  return { ctx, commands, listeners, disposers, routes, provided, intervals }
}

function withTmpState(t) {
  const dir = mkdtempSync(join(tmpdir(), 'session-guard-apply-'))
  const old = process.env.DSH_SESSION_GUARD_STATE_DIR
  const oldHol = process.env.DSH_SESSION_GUARD_HOLIDAY_FETCH
  process.env.DSH_SESSION_GUARD_STATE_DIR = dir
  process.env.DSH_SESSION_GUARD_HOLIDAY_FETCH = '0' // 单测断网：修正表只用内置，不发真实请求
  t.after(() => {
    rmSync(dir, { recursive: true, force: true })
    if (old === undefined) delete process.env.DSH_SESSION_GUARD_STATE_DIR
    else process.env.DSH_SESSION_GUARD_STATE_DIR = old
    if (oldHol === undefined) delete process.env.DSH_SESSION_GUARD_HOLIDAY_FETCH
    else process.env.DSH_SESSION_GUARD_HOLIDAY_FETCH = oldHol
  })
}

test('apply()：契约（name/inject）与关键接线', (t) => {
  withTmpState(t)
  const { ctx, listeners, provided, routes, intervals } = fakeCtx()
  assert.equal(name, 'session-guard')
  assert.deepEqual(inject, ['agents', 'webServer', 'std:timer', 'goals'])
  assert.ok(!inject.includes('timer'), 'old bare timer service must not be a hard dependency')
  assert.doesNotThrow(() => apply(ctx))
  // Both scheduled jobs must go through the namespaced std timer service.
  assert.deepEqual(intervals.map((t) => t.ms), [30_000, 3_600_000])
  assert.equal(typeof intervals[0].fn, 'function')
  assert.equal(typeof intervals[1].fn, 'function')
  // 冗余端口 + 三个 waterfall 监听（session/event、agent/request、agent/pre-step）
  assert.deepEqual(provided.map(([k]) => k), ['sessionGuard'])
  const events = listeners.map(([e]) => e)
  assert.ok(events.includes('session/event'))
  assert.ok(events.includes('agent/request'))
  assert.ok(events.includes('agent/pre-step'), 'step 门控监听必须装上')
  assert.ok(events.includes('agent/request-error'), 'connect API 异常拦截（llm-retry 外层）必须装上')
  assert.ok(events.includes('agent/request-finish'), 'alpha.1 connect API 异常拦截（request-finish）必须装上')
  // M4/T20-b：settings 桥 describe/mutate 两端点入列（prefix 恒为首）
  assert.equal(routes.length, 3)
  assert.equal(routes[0].path, '/session-guard')
  assert.deepEqual(routes.slice(1).map((r) => r.path), ['/api/session-guard/settings/describe', '/api/session-guard/settings/mutate'])
})

test('apply()：/pause /resume /cancel 注册且无 live agent 时返回 error（不抛错）', (t) => {
  withTmpState(t)
  const { ctx, commands } = fakeCtx()
  apply(ctx)
  assert.deepEqual(commands.map((c) => c.name).sort(), ['cancel', 'guard', 'pause', 'resume'])
  for (const c of commands) {
    assert.equal(typeof c.handler, 'function')
    const withAgent = c.handler({ agent: { id: 's1' }, rawInput: 'confirm rerun' })
    assert.equal(typeof withAgent, 'object')
    assert.equal(withAgent.kind, 'error', `${c.name} 无 live agent 应返回 error`)
    const noAgent = c.handler({ rawInput: '' })
    assert.equal(noAgent.kind, 'error')
    assert.ok(String(noAgent.text).includes('no session'), `${c.name} 无 agent 时应提示 no session`)
  }
})

test('apply()：disposer 全部可调用（卸载不抛错）', (t) => {
  withTmpState(t)
  const { ctx, disposers } = fakeCtx()
  apply(ctx)
  assert.ok(disposers.length > 0)
  for (const d of disposers) assert.doesNotThrow(() => d())
})

test('apply()：首次 tick 已在高峰 → 立即入峰，为运行中会话布防', async (t) => {
  withTmpState(t)
  const RealDate = globalThis.Date
  const PEAK = '2026-08-19T02:00:00Z' // 北京周三 10:00（高峰窗口内）
  class PeakDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(PEAK)
      else super(...args)
    }
    static now() {
      return new RealDate(PEAK).getTime()
    }
  }
  globalThis.Date = PeakDate
  t.after(() => {
    globalThis.Date = RealDate
  })

  const infos = []
  const roots = [{ id: 'running-at-start', status: 'running' }]
  const { ctx, disposers } = fakeCtx()
  ctx.agents = { get: () => undefined, roots: () => roots, list: () => roots }
  ctx.logger = { info: (m) => infos.push(String(m)), warn() {}, error() {} }
  t.after(() => {
    for (const d of disposers) d()
  })

  apply(ctx, {
    enabled: true,
    weekendMode: true,
    timezone: 'Asia/Shanghai',
    peakWindows: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }],
    stepLevelPause: true,
    holidayMode: false,
    holidayAutoFetch: false,
  })
  await new Promise((r) => setImmediate(r))
  assert.ok(
    infos.some((m) => m.includes('peak entered') && m.includes('running-at-start')),
    `首次 tick 必须入峰；实际日志：${JSON.stringify(infos)}`,
  )
})

// ── HTTP 路由（v0.2.0：/state 形状 / SSE / stepPause RPC）──

/** 最小 req / res。 */
function fakeReq(method, url, body) {
  return {
    method,
    url,
    on: () => {},
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(body)
    },
  }
}

function fakeRes() {
  const rec = { code: null, headers: null, chunks: [], ended: false }
  return {
    rec,
    writeHead: (code, headers) => {
      rec.code = code
      rec.headers = headers
    },
    write: (chunk) => {
      rec.chunks.push(String(chunk))
      return true
    },
    end: (body) => {
      rec.ended = true
      if (body !== undefined) rec.chunks.push(String(body))
    },
    on: () => {},
  }
}

async function callRoute(route, req, res) {
  await route.handler(req, res)
  return res.rec
}

test('路由：GET /state 返回 paused{step,turn,manual} 与 stepGate', async (t) => {
  withTmpState(t)
  const { ctx, routes } = fakeCtx()
  apply(ctx)
  const rec = await callRoute(routes[0], fakeReq('GET', '/session-guard/state?session=s1'), fakeRes())
  assert.equal(rec.code, 200)
  const body = JSON.parse(rec.chunks.join(''))
  assert.equal(body.ok, true)
  assert.deepEqual(body.paused, { step: false, turn: false, manual: false, request: false, any: false })
  assert.deepEqual(body.stepGate, { held: false, manual: false, since: null, bypass: false })
  assert.deepEqual(body.requestGate, { held: false, since: null })
})

test('路由：POST /rpc stepPause / stepResume 均返回 ok', async (t) => {
  withTmpState(t)
  const { ctx, routes } = fakeCtx()
  apply(ctx)
  const pause = await callRoute(
    routes[0],
    fakeReq('POST', '/session-guard/rpc', JSON.stringify({ sessionId: 's1', action: 'stepPause' })),
    fakeRes(),
  )
  assert.equal(pause.code, 200)
  assert.deepEqual(JSON.parse(pause.chunks.join('')).result, { requested: true, held: false })

  const resume = await callRoute(
    routes[0],
    fakeReq('POST', '/session-guard/rpc', JSON.stringify({ sessionId: 's1', action: 'stepResume' })),
    fakeRes(),
  )
  assert.equal(JSON.parse(resume.chunks.join('')).result.released, false, '未挂起时释放为 no-op')
})

test('路由：POST /rpc 超过 256KB → 413（防内存放大）', async (t) => {
  withTmpState(t)
  const { ctx, routes } = fakeCtx()
  apply(ctx)
  const big = JSON.stringify({ sessionId: 's1', action: 'state', pad: 'x'.repeat(256 * 1024) })
  const rec = await callRoute(routes[0], fakeReq('POST', '/session-guard/rpc', big), fakeRes())
  assert.equal(rec.code, 413)
  const body = JSON.parse(rec.chunks.join(''))
  assert.equal(body.ok, false)
  assert.match(body.error, /too large/)
})

test('路由：GET /events 建立 SSE 并立刻推一次 state', async (t) => {
  withTmpState(t)
  const { ctx, routes } = fakeCtx()
  apply(ctx)
  const rec = await callRoute(routes[0], fakeReq('GET', '/session-guard/events?session=s1'), fakeRes())
  assert.equal(rec.code, 200)
  assert.match(rec.headers['content-type'], /text\/event-stream/)
  assert.equal(rec.ended, false, 'SSE 不得 end')
  const joined = rec.chunks.join('')
  assert.match(joined, /: connected/)
  assert.match(joined, /^data: /m)
  const payload = JSON.parse(joined.split('data: ')[1].split('\n')[0])
  assert.equal(payload.type, 'step')
  assert.equal(payload.sessionId, 's1')
  assert.equal(payload.state.held, false)
})
