/**
 * TUI 可见反馈：step 边界拉门时追加的 plugin 源 user/message。
 *
 * 宿主 v4 只接受 producer-owned kind（`plugin:<name>`），裸 plugin kind 会被格式校验拒绝；
 * notice 统一由这里构造，避免调用方各自内联后漂移。
 */
import type { HoldInfo } from './step-gate.js'

/** 与 session.append('user/message', message, { surfaceOp: 'append' }) 的 message 同形。 */
export interface HoldNoticeMessage {
  id: string
  role: 'user'
  content: { type: 'text'; text: string }[]
  source: { kind: 'plugin:session-guard'; form: 'notice' }
}

/** 按 HoldInfo 生成一条 hold 通知消息。 */
export function buildHoldNoticeMessage(info: HoldInfo | null | undefined): HoldNoticeMessage {
  const reason = info && info.manual
    ? '手动暂停'
    : (info && info.why === 'peak' ? '高峰拦截' : `门控(${(info && info.why) || 'hold'})`)
  const text = `⏳ session-guard：${reason} — 本回合已在 step 边界挂起`
    + `（step ${(info && info.step) || '?'}）。/guard status 查看，/guard resume 继续。`
  return {
    id: `guard-${(info && info.since) || Date.now()}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'plugin:session-guard', form: 'notice' },
  }
}
