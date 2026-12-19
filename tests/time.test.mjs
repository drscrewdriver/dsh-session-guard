/**
 * time.js 测试：高峰 / 周末 / 时区正确性（D1）。
 *
 * 峰谷判定固定北京时间（BILLING_TIMEZONE = 'Asia/Shanghai'），
 * 周末判定用配置时区（settings.timezone）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseHHMM, inWindow, wallClock, isWeekend, shouldPause, msUntilOffPeak, localMidnight, BILLING_TIMEZONE } from '../lib/time.js'
import { buildMap, BUILTIN_2026 } from '../lib/holidays.js'

const SETTINGS = {
  enabled: true,
  weekendMode: true,
  timezone: 'Asia/Shanghai',
  peakWindows: [
    { start: '09:00', end: '12:00' },
    { start: '14:00', end: '18:00' },
  ],
}

// 北京某周三 10:00 = UTC 02:00
const WED_PEAK = new Date('2026-08-19T02:00:00Z')
// 北京某周三 13:00 = UTC 05:00（谷时）
const WED_VALLEY = new Date('2026-08-19T05:00:00Z')
// 北京周六 00:30 = UTC 周五 16:30 —— 这是 off-peak 的 bug 场景：
// 裸 getUTCDay() 会读到周五(5)，而北京已是周六(6)
const SAT_BOUNDARY = new Date('2026-08-21T16:30:00Z')
// 北京周六 10:00 = UTC 02:00（高峰时段但周末）
const SAT_PEAK = new Date('2026-08-22T02:00:00Z')
// 北京周日 17:00 = UTC 09:00（高峰时段但周末）
const SUN_PEAK = new Date('2026-08-23T09:00:00Z')

test('parseHHMM 解析与非法值', () => {
  assert.equal(parseHHMM('09:00'), 540)
  assert.equal(parseHHMM('14:30'), 870)
  assert.equal(parseHHMM('24:00'), null)
  assert.equal(parseHHMM('9:5'), null)
  assert.equal(parseHHMM('abc'), null)
})

test('inWindow 半开区间与跨午夜', () => {
  assert.equal(inWindow(540, 540, 720), true) // 9:00 在 [9:00,12:00)
  assert.equal(inWindow(719, 540, 720), true) // 11:59 在
  assert.equal(inWindow(720, 540, 720), false) // 12:00 不在（左闭右开）
  assert.equal(inWindow(60, 1320, 480), true) // 跨午夜 22:00-08:00, 01:00 在
  assert.equal(inWindow(600, 1320, 480), false) // 10:00 不在跨午夜窗
})

test('wallClock 用配置时区（非 UTC）', () => {
  // 北京周三 10:00 = UTC 02:00：UTC 是周二凌晨
  const wc = wallClock('Asia/Shanghai', WED_PEAK)
  assert.equal(wc.weekday, 3) // 周三
  assert.equal(wc.minutes, 10 * 60)
})

test('周末识别（D1 关键）：北京周六 00:30 必须是周末，即使 UTC 还是周五', () => {
  const wc = wallClock('Asia/Shanghai', SAT_BOUNDARY)
  assert.equal(wc.weekday, 6) // 北京周六
  assert.equal(isWeekend(wc.weekday), true)
  // off-peak 的错误做法（裸 getUTCDay）在这里会返回 5（周五）→ 非周末
  assert.equal(new Date(SAT_BOUNDARY).getUTCDay(), 5) // 对照：UTC 周五
})

test('shouldPause：工作日高峰 → pause', () => {
  const r = shouldPause(SETTINGS, WED_PEAK)
  assert.deepEqual(r, { pause: true, reason: 'peak' })
})

test('shouldPause：工作日谷时 → 不 pause', () => {
  const r = shouldPause(SETTINGS, WED_VALLEY)
  assert.deepEqual(r, { pause: false, reason: 'off-peak' })
})

test('shouldPause：周末高峰 → 不 pause（周末模式，畅快跑）', () => {
  const r = shouldPause(SETTINGS, SAT_PEAK)
  assert.deepEqual(r, { pause: false, reason: 'weekend' })
  const r2 = shouldPause(SETTINGS, SUN_PEAK)
  assert.deepEqual(r2, { pause: false, reason: 'weekend' })
})

test('shouldPause：weekendMode 关闭时周末高峰照常暂停', () => {
  const r = shouldPause({ ...SETTINGS, weekendMode: false }, SAT_PEAK)
  assert.deepEqual(r, { pause: true, reason: 'peak' })
})

test('shouldPause：enabled 关闭 → 永不暂停', () => {
  const r = shouldPause({ ...SETTINGS, enabled: false }, WED_PEAK)
  assert.deepEqual(r, { pause: false, reason: 'disabled' })
})

test('shouldPause：跨午夜高峰窗口', () => {
  const overnight = { ...SETTINGS, peakWindows: [{ start: '22:00', end: '06:00' }] }
  // 北京周四 01:00 = UTC 周三 17:00
  const r = shouldPause(overnight, new Date('2026-08-20T17:00:00Z'))
  assert.equal(r.pause, true)
  // 北京周四 12:00 = UTC 04:00 → 不在 [22:00,06:00)
  const r2 = shouldPause(overnight, new Date('2026-08-20T04:00:00Z'))
  assert.equal(r2.pause, false)
})

// ── 峰谷固定北京时间（BILLING_TIMEZONE）测试 ──

test('BILLING_TIMEZONE 为 Asia/Shanghai', () => {
  assert.equal(BILLING_TIMEZONE, 'Asia/Shanghai')
})

test('shouldPause：东京用户（Asia/Tokyo）高峰仍按北京时间判定', () => {
  // 东京用户把 timezone 设为 Asia/Tokyo
  const tokyoSettings = { ...SETTINGS, timezone: 'Asia/Tokyo' }
  // 北京周三 10:00 = UTC 02:00 = 东京周三 11:00
  // 北京时间在高峰 [09:00,12:00) → 应暂停
  // 东京时间 11:00 也在 [09:00,12:00) → 但关键是必须按北京时间判
  const r = shouldPause(tokyoSettings, new Date('2026-08-19T02:00:00Z'))
  assert.equal(r.pause, true)
  assert.equal(r.reason, 'peak')
})

test('shouldPause：东京用户北京时间 12:00（东京 13:00）→ 谷时不暂停', () => {
  // 北京周三 12:00 = UTC 04:00 = 东京周三 13:00
  // 北京时间 12:00 不在 [09:00,12:00) → 谷时
  const tokyoSettings = { ...SETTINGS, timezone: 'Asia/Tokyo' }
  const r = shouldPause(tokyoSettings, new Date('2026-08-19T04:00:00Z'))
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'off-peak')
})

test('shouldPause：东京用户东京周末但北京还是工作日 → 周末不暂停', () => {
  // 东京周六 00:30 = UTC 周五 15:30 = 北京周五 23:30
  // 东京已经是周六（周末），但北京时间还是周五
  // 周末判定用东京时区 → 周末 → 不暂停
  const tokyoSettings = { ...SETTINGS, timezone: 'Asia/Tokyo' }
  const r = shouldPause(tokyoSettings, new Date('2026-08-21T15:30:00Z'))
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'weekend')
})

test('shouldPause：北京时间休息日优先于用户时区工作日 → 按北京时间判周末（官方口径）', () => {
  const tokyoSettings = { ...SETTINGS, timezone: 'Asia/Tokyo' }
  // 北京周日 23:30 = UTC 周日 15:30 → 东京周一 00:30（用户时区是工作日）
  // 但官方峰谷口径是北京时间周末全天谷价 → 判 weekend（不是 off-peak）
  const r = shouldPause(tokyoSettings, new Date('2026-08-23T15:30:00Z'))
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'weekend')
})

test('shouldPause：欧美时区——北京周六 10:00（用户时区周五）不能按分钟误判成高峰', () => {
  const la = { ...SETTINGS, timezone: 'America/Los_Angeles' }
  // 北京周六 10:00 = UTC 02:00 = 洛杉矶周五 18:00（用户时区工作日）
  // 官方周六全天谷价 → 必须判 weekend，旧逻辑会按分钟命中 [09:00,12:00) 判 peak 白等
  const r = shouldPause(la, new Date('2026-08-22T02:00:00Z'))
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'weekend')
})

test('shouldPause：欧美时区——用户本地周末仍按本地周末豁免（既有语义保留）', () => {
  const la = { ...SETTINGS, timezone: 'America/Los_Angeles' }
  // 北京周一 10:00 = UTC 02:00 = 洛杉矶周日 18:00（本地周末）
  const r = shouldPause(la, new Date('2026-08-24T02:00:00Z'))
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'weekend')
})

test('shouldPause（A 口径）：北京周六 10:00 + 纽约周五 21:00 → 北京休息日非峰', () => {
  const ny = { ...SETTINGS, timezone: 'America/New_York' }
  // 2026-01-17 北京周六 10:00 = UTC 02:00 = 纽约周五 21:00（EST，用户工作日、仍在高峰窗口）
  const t = new Date('2026-01-17T02:00:00Z')
  const wcUser = wallClock('America/New_York', t)
  const wcBilling = wallClock(BILLING_TIMEZONE, t)
  assert.equal(wcUser.weekday, 5)
  assert.equal(wcUser.minutes, 21 * 60)
  assert.equal(wcBilling.weekday, 6)
  assert.equal(wcBilling.minutes, 10 * 60)
  assert.deepEqual(shouldPause(ny, t), { pause: false, reason: 'weekend' })
})

test('shouldPause（A 口径）：北京周一 10:00 + 纽约周日 21:00 → 用户本地周末仍非峰', () => {
  const ny = { ...SETTINGS, timezone: 'America/New_York' }
  // 2026-01-19 北京周一 10:00 = UTC 02:00 = 纽约周日 21:00（EST，用户周末、北京工作日高峰）
  const t = new Date('2026-01-19T02:00:00Z')
  const wcUser = wallClock('America/New_York', t)
  const wcBilling = wallClock(BILLING_TIMEZONE, t)
  assert.equal(wcUser.weekday, 0)
  assert.equal(wcUser.minutes, 21 * 60)
  assert.equal(wcBilling.weekday, 1)
  assert.equal(wcBilling.minutes, 10 * 60)
  assert.deepEqual(shouldPause(ny, t), { pause: false, reason: 'weekend' })
})

test('shouldPause：首尔用户（Asia/Seoul）与北京时间差相同，行为一致', () => {
  const seoulSettings = { ...SETTINGS, timezone: 'Asia/Seoul' }
  // 北京周三 10:00 = UTC 02:00 = 首尔周三 11:00
  const r = shouldPause(seoulSettings, new Date('2026-08-19T02:00:00Z'))
  assert.equal(r.pause, true)
  assert.equal(r.reason, 'peak')
})

// ── msUntilOffPeak：hold 释放定时（纯函数）──

test('msUntilOffPeak：峰中 → 距窗口结束', () => {
  // 北京周三 10:00，窗口 [09:00,12:00) → 2h
  assert.equal(msUntilOffPeak(SETTINGS, WED_PEAK), 2 * 60 * 60 * 1000)
})

test('msUntilOffPeak：峰尾前 1 分钟 → 30s（保留秒级精度）', () => {
  // 北京周三 11:59:30 = UTC 03:59:30
  const t = new Date('2026-08-19T03:59:30Z')
  assert.equal(msUntilOffPeak(SETTINGS, t), 30_000)
})

test('msUntilOffPeak：跨午夜窗口', () => {
  const overnight = { ...SETTINGS, peakWindows: [{ start: '22:00', end: '06:00' }] }
  // 北京周四 01:00 = UTC 周三 17:00 → 距 06:00 还有 5h
  assert.equal(msUntilOffPeak(overnight, new Date('2026-08-20T17:00:00Z')), 5 * 60 * 60 * 1000)
})

test('msUntilOffPeak：周末（已非峰）→ 0', () => {
  assert.equal(msUntilOffPeak(SETTINGS, SAT_PEAK), 0)
})

test('msUntilOffPeak：enabled=false → 0', () => {
  assert.equal(msUntilOffPeak({ ...SETTINGS, enabled: false }, WED_PEAK), 0)
})

test('msUntilOffPeak：非法/缺失窗口 → 0（不挂死）', () => {
  const bad = { ...SETTINGS, peakWindows: [{ start: 'abc', end: 'xyz' }] }
  assert.equal(msUntilOffPeak(bad, WED_PEAK), 0)
  assert.equal(msUntilOffPeak({ ...SETTINGS, peakWindows: null }, WED_PEAK), 0)
  assert.equal(msUntilOffPeak({ ...SETTINGS, peakWindows: [] }, WED_PEAK), 0)
})

test('msUntilOffPeak：周末模式开启时窗口跨进周末 → 取周末起点（更早）', () => {
  const overnight = { ...SETTINGS, peakWindows: [{ start: '22:00', end: '06:00' }] }
  // 北京周五 23:00 = UTC 周五 15:00；窗口到周六 06:00，但周六 00:00 已是周末
  const r = msUntilOffPeak(overnight, new Date('2026-08-21T15:00:00Z'))
  assert.equal(r, 60 * 60 * 1000)
})

test('msUntilOffPeak：周末模式关闭时窗口跨进周末 → 取窗口结束', () => {
  const overnight = { ...SETTINGS, weekendMode: false, peakWindows: [{ start: '22:00', end: '06:00' }] }
  const r = msUntilOffPeak(overnight, new Date('2026-08-21T15:00:00Z'))
  assert.equal(r, 7 * 60 * 60 * 1000)
})

test('localMidnight：Asia/Shanghai 本地零点 = UTC 前一日 16:00', () => {
  assert.equal(localMidnight('Asia/Shanghai', 2026, 8, 22), Date.UTC(2026, 7, 21, 16, 0, 0))
})

// ── 修正表（holidayMap）：法定假=休，调休补班周末=工作 ──

const HOLIDAY_SETTINGS = { ...SETTINGS, holidayMap: buildMap(BUILTIN_2026.days) }
// 国庆假期首日 2026-10-01（周四）北京 10:00 = UTC 02:00
const HOL_PEAK = new Date('2026-10-01T02:00:00Z')
// 国庆调休补班 2026-10-10（周六）北京 10:00 = UTC 02:00
const MAKEUP_PEAK = new Date('2026-10-10T02:00:00Z')

test('修正表：周六调休补班高峰 → 照常入峰（无表时是周末）', () => {
  assert.deepEqual(shouldPause(SETTINGS, MAKEUP_PEAK), { pause: false, reason: 'weekend' })
  const r = shouldPause(HOLIDAY_SETTINGS, MAKEUP_PEAK)
  assert.equal(r.pause, true)
  assert.equal(r.reason, 'peak')
})

test('修正表：工作日法定假高峰 → 视同周末全天非峰', () => {
  const r = shouldPause(HOLIDAY_SETTINGS, HOL_PEAK)
  assert.equal(r.pause, false)
  assert.equal(r.reason, 'weekend')
})

test('修正表：holidayMode 关闭（不挂表）退回自然周末', () => {
  assert.deepEqual(shouldPause({ ...SETTINGS, holidayMap: null }, MAKEUP_PEAK), { pause: false, reason: 'weekend' })
})

test('msUntilOffPeak：调休补班周六高峰 → 窗口结束（2h），不再误当周末', () => {
  assert.equal(msUntilOffPeak(HOLIDAY_SETTINGS, MAKEUP_PEAK), 2 * 60 * 60 * 1000)
})

test('msUntilOffPeak：补班周末前推 → 取窗口结束（非周末起点），无表时取周末起点', () => {
  const overnight = { ...HOLIDAY_SETTINGS, peakWindows: [{ start: '22:00', end: '06:00' }] }
  // 周五 2026-10-09 23:00（北京）：10-10 是补班工作日，周末起点候选推到周日 00:00(25h)，
  // 但窗口自身 06:00 结束（7h）更早命中——补班周六白天照常低峰可跑。
  const r = msUntilOffPeak(overnight, new Date('2026-10-09T15:00:00Z'))
  assert.equal(r, 7 * 60 * 60 * 1000)
  // 无表时同一时刻：10-10 周六即休息，1h 到周六 00:00 更早
  const plain = { ...SETTINGS, peakWindows: [{ start: '22:00', end: '06:00' }] }
  assert.equal(msUntilOffPeak(plain, new Date('2026-10-09T15:00:00Z')), 60 * 60 * 1000)
})
