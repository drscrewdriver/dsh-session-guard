/**
 * dsh-session-guard — 后端自动重试（host side，D9）。
 *
 * 监听 session/event：turn/end 以 error / interrupted / max-tokens 结束时，
 * 分类瞬时/永久失败，自适应退避后自动 `agent.followup(retryText)` 续跑。
 *
 * 关键纪律：
 * - **判定顺序即安全边界**：失败分类先查 `code` 白名单、再看 HTTP `status`、
 *   最后才降级用 `message` 文本——因为 message 会原样回显模型的工具参数，
 *   不可作为定档依据（见 classifyFailure）。
 * - **冻结让路**：会话被本插件门控（高峰暂停 / 队列锁）时不触发重试——
 *   与 input-traffic「freeze 是一等公民」一致，自动重试不得绕过会话门。
 * - 用户手动介入（user/message）与成功回合重置连续计数。
 * - 断网（网络类失败）不消耗重试预算，与 `retryPauseWhenOffline` 开关解耦。
 * - 宿主合成回合（turn/start reason 不在模型白名单）不触发重试。
 * - 子代理会话不重试（由父代理处理）。
 * - 永久失败（鉴权/余额/模型不存在/上下文超限等）重试无益 → 停止并告警。
 *
 * 纯决策逻辑（classifyTurnEnd / classifyFailure / isTransientFailure /
 * effectiveCooldown / shouldRetry）零依赖可单测；事件接线在 createRetry。
 */
import { isNetworkClassFailure, createOfflineWaiter, probeOnline } from './offline.js'
import { networkInterfaces } from 'node:os'
import { lookup as dnsLookup } from 'node:dns'
import { connectApiLabel, isConnectApiAnomaly } from './connect-api.js'
import type { FailureLike } from './connect-api.js'

/** 失败事实（分类器的输入）。 */
export interface FailureFacts {
  code?: string
  status?: number
  message?: string
}

/** 分档结果（三值：unknown 按可重试处理）。 */
export type FailureClass = 'transient' | 'permanent' | 'unknown'

/** 会话重试状态。 */
export interface RetryState {
  consecutive: number
  lastAttemptAt: number
  pending: boolean
  turnReason: string | null
}

/** 重试配置（settings 投影子集）。 */
export interface RetryConfig {
  retryEnabled?: boolean
  retryText?: string
  retryGraceMs?: number
  retryCooldownMs?: number
  retryBackoffFactor?: number
  retryBackoffMaxMs?: number
  retryMaxConsecutive?: number
  retryPauseWhenOffline?: boolean
  retryOfflineCheckMs?: number
}

/** createRetry 依赖。 */
export interface RetryDeps {
  ctx: {
    on?: RetryEventBus
    agents: { get(id: string): { status?: string; followup?(msg: unknown): void } | undefined }
    logger?: { info?: (m: string) => void; warn?: (m: string) => void }
  }
  getSettings?: () => RetryConfig | undefined
  isFrozen: (sessionId: string) => boolean
  send?: (sessionId: string, text: string) => void
  probe?: () => Promise<boolean>
}

/** `session/event` 监听（(session, event)）。 */
export type SessionEventListener = (
  session: { id?: unknown } | undefined,
  event: { type?: string; data?: Record<string, unknown> } | undefined,
) => void

/**
 * `agent/request-error` waterfall 载荷（宿主 agent-loop 的请求失败事实）：
 * `{ agent, turn, step, provider, failure, retryPolicy, signal }`。
 */
export interface RequestErrorPayload {
  agent?: { session?: { id?: unknown } | null; id?: unknown } | null
  turn?: unknown
  step?: unknown
  provider?: unknown
  failure?: FailureLike | null
  retryPolicy?: unknown
  [k: string]: unknown
}

/**
 * `agent/request-error` waterfall 监听：拿到 `next` 才能放行到内层（宿主 `llm-retry`）。
 * **不调用 `next()` 即阻断**内层重试决策。
 */
export type RequestErrorListener = (payload: RequestErrorPayload | undefined, next: () => unknown) => unknown

/**
 * alpha.1 `agent/request-finish` waterfall 载荷的子集：
 * `{ agent, turn, step, config, reason: { kind, failure? }, ... }`。
 * 仅 `reason.kind` 为 `error`/`aborted` 且带 `failure` 时才做 connect 异常判定。
 */
export interface RequestFinishPayload {
  agent?: { session?: { id?: unknown } | null; id?: unknown } | null
  turn?: unknown
  step?: unknown
  config?: { provider?: unknown } | null
  reason?: { kind?: unknown; failure?: FailureLike | null } | null
}

/** `agent/request-finish` waterfall 监听（返回 undefined 即不重试，调用 next 放行）。 */
export type RequestFinishListener = (payload: RequestFinishPayload | undefined, next: () => unknown) => unknown

/** 事件总线（只用到这两种形状；第三参是 cordis 的 `prepend` 选项）。 */
export interface RetryEventBus {
  (event: 'session/event', fn: SessionEventListener): () => void
  (event: 'agent/request-error', fn: RequestErrorListener, options?: { prepend?: boolean }): () => void
  (event: 'agent/request-finish', fn: RequestFinishListener, options?: { prepend?: boolean }): () => void
}

/** createRetry 对外面。 */
export interface Retry {
  onEvent(session: { id?: unknown } | undefined, event: { type?: string; data?: Record<string, unknown> } | undefined): void
  state(sessionId: string): RetryState
  states: Map<string, RetryState>
  cancelOfflineHolds(sessionId?: string): void
  waiters: Map<string, { cancel(): void; wait(): Promise<string>; isPending(): boolean; dispose(): void }>
}

/** 默认重试配置。 */
export const DEFAULT_RETRY: Readonly<Required<RetryConfig>> = Object.freeze({
  retryEnabled: false, // ← 自动重试开关（默认关，保守）
  retryText: '继续（自动重试）',
  retryGraceMs: 3000, // 失败后等待多久再发
  retryCooldownMs: 20000, // 同一会话两次重试最小间隔
  retryBackoffFactor: 2,
  retryBackoffMaxMs: 300000,
  retryMaxConsecutive: 3, // 连续重试上限，超过停止
  retryPauseWhenOffline: false, // 断网时暂停重试（默认关：跟着主开关的保守姿态）
  retryOfflineCheckMs: 15000, // 挂起期间重探间隔（下限 3000）
})

/** 本插件自己的延后失败哨兵（与 deferrals.js 的 PEAK_DEFERRED_CODE 同一个值）。 */
export const PEAK_DEFERRED_CODE = 'PEAK_DEFERRED'

/**
 * 是否本插件的「高峰延后」失败（**精确匹配，唯一短路**）。
 *
 * 两条路径都必须认：
 * - `code === 'PEAK_DEFERRED'`：结构化路径（若上层保留了 failure.code）；
 * - `message` 以 `PEAK_DEFERRED:` 开头：DSH 回合循环只对 `error instanceof LlmError`
 *   保留结构化 failure，其它一律压成 `{ message: errorChain(error), code: 'UNKNOWN' }`
 *   （见 findings 8.3），本插件不能 value-import `@deepseek-ai/dsh-llm`。
 *
 * **严禁**在这里加 `高峰` / `已延后` / `拦截` 之类宽泛关键词——那会误伤真实错误，
 * 也会破坏 429 / 传输层的重试语义。
 */
export function isPeakDeferredFailure({ code, message }: FailureFacts = {}): boolean {
  if (code === PEAK_DEFERRED_CODE) return true
  return typeof message === 'string' && message.startsWith(`${PEAK_DEFERRED_CODE}:`)
}

/** 瞬时 vs 永久失败分类：瞬时值得重试，永久重试无益。 */
export function isTransientFailure(failure: FailureFacts = {}): boolean {
  // 本插件自己的延后失败是「永久」——重试只会再被拦一次，形成放大。
  // 精确短路优先于分档判定，不得被新分类覆盖。
  if (isPeakDeferredFailure(failure)) return false
  return classifyFailure(failure) !== 'permanent'
}

/**
 * 「必然瞬时」的 code 白名单（**大小写不敏感**：真实上游返回小写
 * `rate_limit_error` / `insufficient_quota`，宿主包装层返回大写）。
 * 命中即定档，**完全不读 message**——`MALFORMED_RESPONSE` 的 message 会回显
 * 模型当时的工具参数（含 `auth` / `permission` 等词），文本参与判定即被击穿。
 */
export const ALWAYS_TRANSIENT_CODES: ReadonlySet<string> = Object.freeze(new Set([
  'MALFORMED_RESPONSE', 'TRANSPORT', 'TIMEOUT', 'DNS', 'CONNECTION',
  'RATE_LIMIT', 'RESOURCE_EXHAUSTED', 'OVERLOADED',
]))

/** 「必然永久」的 code 白名单（同样大小写不敏感）。 */
export const ALWAYS_PERMANENT_CODES: ReadonlySet<string> = Object.freeze(new Set([
  'AUTH', 'UNAUTHORIZED', 'FORBIDDEN', 'INVALID_REQUEST',
  'MODEL_NOT_FOUND', 'CONTEXT_LENGTH_EXCEEDED',
]))

/**
 * 「模型发起」的 turn/start reason 白名单。实测基线（findings「task_01 实测」）：
 * 宿主 0.2.3-alpha.2 的 turn/start data 只有 `{ turn }`，**没有 reason 字段**，
 * 且全 asar 零命中 `message-ops` —— 所以 `undefined` / `null` 才是现状常态，必须视为
 * 模型回合（否则改造后一次都不续跑）。白名单只预防未来宿主补上该字段的情形。
 */
export const MODEL_START_REASONS: ReadonlySet<string> = Object.freeze(new Set([
  'user', 'user-message', 'model', 'agent', 'followup', 'retry', 'queue', 'inbox', 'prompt',
]))

/** 本回合是否由模型发起（可参与重试判定）。合成回合返回 false。 */
export function isModelStartReason(reason: unknown): boolean {
  if (reason === undefined || reason === null || reason === '') return true
  if (typeof reason === 'string') {
    if (reason === 'unknown') return true
    return MODEL_START_REASONS.has(reason.toLowerCase())
  }
  return false
}

/**
 * 分档判定。**顺序即安全边界**：① code 白名单 → ② HTTP status → ③ 才轮到 message 文本。
 * 返回 `'transient' | 'permanent' | 'unknown'`（三值而非布尔：排查时要能看出
 * 是命中白名单还是落进文本兜底）。`unknown` 按可重试处理（与历史默认一致）。
 *
 * @param {{code?:string, status?:number, message?:string}} [failure]
 * @param {{warn?:(msg:string)=>void}} [opts] 兜底路径的观测口（补白名单用）
 */
export function classifyFailure(failure: FailureFacts = {}, opts: { warn?: (msg: string) => void } = {}): FailureClass {
  const { code, status } = failure
  const key = typeof code === 'string' ? code.toUpperCase() : ''
  // ① code 白名单：命中即定档，不读 message（故 message 只在③ 处惰取）
  if (ALWAYS_TRANSIENT_CODES.has(key)) return 'transient'
  if (ALWAYS_PERMANENT_CODES.has(key)) return 'permanent'
  // ② HTTP 状态优先于文本
  if (typeof status === 'number') {
    if (status === 401 || status === 402 || status === 403) return 'permanent'
    if (status === 408 || status === 429) return 'transient'
    if (status >= 500) return 'transient'
  }
  // ③ code/status 都给不出答案时，才降级用文本兜底，并留下观测
  if (key !== '' && key !== 'UNKNOWN' && typeof opts.warn === 'function') {
    opts.warn(`[session-guard] unrecognized failure code "${code}", fell back to text classification`)
  }
  return classifyByMessage(failure.message)
}

/**
 * 收窄后的文本兜底：永久侧只留**明确账务**词与「invalid + 凭据」强上下文。
 * - **不再**裸匹配 `auth` / `permission` / `forbidden`（工具参数回显会击穿）；
 * - **移除**旧的 insufficient 与 quota 组合正则：`insufficient_quota` 在多家上游是瞬时 tpm/rpm 限流，
 *   文本层面与「额度耗尽」不可区分 → 交给 code/status 定档，真账务由 402 与账务词覆盖。
 */
export function classifyByMessage(message: unknown): FailureClass {
  const text = typeof message === 'string' ? message.toLowerCase() : ''
  if (text === '') return 'unknown'
  if (/insufficient[_\s-]*(balance|credit)|billing|payment|account.*suspend/i.test(text)) return 'permanent'
  if (/(?:invalid|incorrect|bad|expired)[_\s-]*(?:api[_\s-]?key|token|credential)/i.test(text)) return 'permanent'
  if (/model[^a-z]*not[^a-z]*found|unknown[_-]?model|not.*support.*model/i.test(text)) return 'permanent'
  if (/context.*(length|limit|overflow|exceed)|token.*limit|max.*context/i.test(text)) return 'permanent'
  if (/invalid[_-]?request|bad[_-]?request/i.test(text)) return 'permanent'
  return 'unknown'
}

/**
 * turn/end reason → 是否可自动重试。
 * - completed / aborted（用户停）/ blocked（策略拒）→ 否
 * - error → 先按精确码短路 `PEAK_DEFERRED`（永久），再按 isTransientFailure 分类
 *   （可传 `classify` 以接入未识别 code 的观测口）
 * - interrupted（崩溃修复）→ 可重试
 * - max-tokens → 可重试
 */
export function classifyTurnEnd(
  reason: { kind?: string; error?: unknown } | null | undefined,
  failure: FailureFacts,
  classify?: (f: FailureFacts) => FailureClass,
): boolean {
  const kind = reason?.kind
  if (kind === 'completed' || kind === 'aborted' || kind === 'blocked') return false
  if (kind === 'error') {
    if (isPeakDeferredFailure(failure)) return false
    if (typeof classify === 'function') return classify(failure) !== 'permanent'
    return isTransientFailure(failure)
  }
  if (kind === 'interrupted' || kind === 'max-tokens') return true
  return false
}

/** 自适应退避：consecutive 次连续后 cooldown * factor^n，封顶 max。 */
export function effectiveCooldown(consecutive: number, base: number, factor: number, max: number): number {
  const mult = Math.pow(factor, Math.max(0, consecutive))
  return Math.min(Math.max(base, base * mult), Math.max(base, max))
}

/**
 * 冷却剩余毫秒（0 = 冷却已过）。只做算术，不做门禁。
 * @param {object} s 会话状态 { consecutive, lastAttemptAt, pending }
 * @param {object} cfg 重试配置
 * @param {number} now
 */
export function cooldownRemaining(s: RetryState, cfg: RetryConfig, now: number = Date.now()): number {
  const cooldown = effectiveCooldown(
    s.consecutive,
    cfg.retryCooldownMs ?? DEFAULT_RETRY.retryCooldownMs,
    cfg.retryBackoffFactor ?? DEFAULT_RETRY.retryBackoffFactor,
    cfg.retryBackoffMaxMs ?? DEFAULT_RETRY.retryBackoffMaxMs,
  )
  return Math.max(0, s.lastAttemptAt + cooldown - now)
}

/** 除「冷却」外的全部重试门禁是否放行（开关 / 冻结 / 已排队 / 连续上限）。 */
export function retryGatesOpen(s: RetryState, cfg: RetryConfig, frozen: boolean): boolean {
  if (cfg.retryEnabled !== true) return false
  if (frozen) return false // 冻结让路（D9）
  if (s.pending) return false // 已有排队重试
  const maxConsecutive = cfg.retryMaxConsecutive ?? DEFAULT_RETRY.retryMaxConsecutive
  if (s.consecutive >= maxConsecutive) return false
  return true
}

/**
 * 纯决策：此刻是否应触发重试。
 * @param {object} s 会话状态 { consecutive, lastAttemptAt, pending }
 * @param {object} cfg 重试配置
 * @param {boolean} frozen 会话是否被门控（高峰暂停/队列锁）
 * @param {number} now
 */
export function shouldRetry(s: RetryState, cfg: RetryConfig, frozen: boolean, now: number = Date.now()): boolean {
  if (!retryGatesOpen(s, cfg, frozen)) return false
  return cooldownRemaining(s, cfg, now) <= 0
}

/** 会话状态工厂。 */
export function freshRetryState(): RetryState {
  return { consecutive: 0, lastAttemptAt: 0, pending: false, turnReason: null }
}

/**
 * 事件接线（host）：
 * @param {object} deps
 * @param {object} deps.ctx host context
 * @param {()=>object} deps.getSettings 读实时配置
 * @param {(sessionId:string)=>boolean} deps.isFrozen 会话是否被门控
 * @param {(sessionId:string, text:string)=>void} [deps.send] 发送函数（默认 agent.followup）
 * @param {()=>Promise<boolean>} [deps.probe] 在线探测（默认为 offline.js 的零请求探测，测试可注 fake）
 */
export function createRetry({ ctx, getSettings, isFrozen, send, probe }: RetryDeps): Retry {
  const states = new Map<string, RetryState>()
  const waiters = new Map<string, { cancel(): void; wait(): Promise<string>; isPending(): boolean; dispose(): void }>()
  /** 已排期但未触发的重试定时器（重置/新回合/用户介入时取消，防「幽灵重试」）。 */
  const retryTimers = new Map<string, unknown>()
  /**
   * 会话最近的 connect API 异常（`agent/request-error` 写入，`turn/end` 消费）。
   * 每个会话只留一条（覆盖写）——异常是「这一回合」的事实，不做历史。
   */
  const connectAnomalies = new Map<string, { turn?: number; label: string }>()

  function clearRetryTimer(sessionId: string): void {
    const t = retryTimers.get(sessionId)
    if (t !== undefined) {
      clearTimeout(t)
      retryTimers.delete(sessionId)
    }
  }
  const isOnline: () => Promise<boolean> = typeof probe === 'function'
    ? probe
    : () => probeOnline({ lookup: dnsLookup, interfaces: networkInterfaces, timeoutMs: 2000 })

  /** 读实时配置（缺省空对象；调用方各处都要 cfg 必有）。 */
  function readCfg(): RetryConfig {
    const v = typeof getSettings === 'function' ? getSettings() : undefined
    return v ?? {}
  }

  function state(sessionId: string): RetryState {
    let s = states.get(sessionId)
    if (!s) {
      s = freshRetryState()
      states.set(sessionId, s)
    }
    return s
  }

  function waiterFor(sessionId: string): { cancel(): void; wait(): Promise<string>; isPending(): boolean; dispose(): void } {
    let w = waiters.get(sessionId)
    if (!w) {
      const cfg = readCfg()
      w = createOfflineWaiter({
        // 挂起期间的重探：冻结或重新在线都算「停止等待」（冻结后由 post-wait 的 shouldRetry 拦下）。
        probe: () => (isFrozen(sessionId) ? Promise.resolve(true) : isOnline()),
        everyMs: cfg.retryOfflineCheckMs ?? DEFAULT_RETRY.retryOfflineCheckMs,
        onHold: () => ctx.logger?.info?.(`[session-guard] offline hold ${sessionId}: retry paused, budget untouched`),
        onResume: () => ctx.logger?.info?.(`[session-guard] back online ${sessionId}: resuming retry`),
      })
      waiters.set(sessionId, w)
    }
    return w
  }

  /** 取消挂起（用户消息 / 新回合 / 冻结 / 关闭开关都走这里）。 */
  function cancelOfflineHolds(sessionId?: string): void {
    if (typeof sessionId === 'string') {
      const w = waiters.get(sessionId)
      if (w) w.cancel()
      return
    }
    for (const w of waiters.values()) w.cancel()
    waiters.clear()
  }

  /** 从 turn/end reason 提取失败事实。 */
  function failureFacts(reason: { kind?: string; error?: unknown } | null | undefined): FailureFacts {
    const error = reason?.error as { code?: unknown; message?: unknown; status?: unknown } | null | undefined
    return {
      code: typeof error?.code === 'string' ? error.code : 'UNKNOWN',
      message: typeof error?.message === 'string' ? error.message : '',
      status: typeof error?.status === 'number' ? error.status : undefined,
    }
  }

  /** 分档（带观测）：未识别 code 落进文本兜底时打 warn，便于后续补白名单。 */
  function classifyWithLog(failure: FailureFacts): FailureClass {
    return classifyFailure(failure, { warn: (msg) => ctx.logger?.warn?.(msg) })
  }

  /** 从 request-error / request-finish 载荷取会话 id（agent.session.id 优先，退回 agent.id）。 */
  function payloadSessionId(payload: RequestErrorPayload | RequestFinishPayload | undefined): string | undefined {
    const agent = payload?.agent
    const id = agent?.session?.id ?? agent?.id
    return typeof id === 'string' && id !== '' ? id : undefined
  }

  /** 记录 connect API 异常（覆盖写）；turn 缺失时只记标签，由 turn/end 按「最近一条」消费。 */
  function rememberConnectAnomaly(
    sessionId: string,
    { provider, failure, turn }: { provider?: unknown; failure?: FailureLike | null; turn?: unknown },
  ): void {
    const rec: { turn?: number; label: string } = { label: connectApiLabel(provider, failure) }
    const turnNumber = Number(turn)
    if (Number.isSafeInteger(turnNumber) && turnNumber >= 0) rec.turn = turnNumber
    connectAnomalies.set(sessionId, rec)
  }

  /**
   * 取与 turn 匹配的 connect 异常；匹配即消费（删除）。
   * turn 缺失（旧宿主/事件无 turn）时按「最近一条」处理。
   */
  function consumeConnectAnomaly(sessionId: string, turn: unknown): { turn?: number; label: string } | undefined {
    const rec = connectAnomalies.get(sessionId)
    if (!rec) return undefined
    const t = Number(turn)
    if (Number.isSafeInteger(t) && rec.turn !== undefined && rec.turn !== t) return undefined
    connectAnomalies.delete(sessionId)
    return rec
  }

  function schedule(sessionId: string, reason: { kind?: string; error?: unknown } | null | undefined): (() => void) | undefined {
    const s = state(sessionId)
    const cfg = readCfg()
    if (s.pending) return // 已有排队重试（真正的去重门；下面的预检不得再伪造 pending）
    const frozen = isFrozen(sessionId)
    // 预检用**真实状态** `s`（pending 已为 false）：旧代码传 `{ ...s, pending: true }`
    // 会让 shouldRetry 的 `if (s.pending) return false` 永远短路 → 整个重试永不触发（隐藏死代码）。
    // 只判「冷却以外」的门禁：冷却期内不是放弃，而是等冷却结束再发（见下）。
    if (!retryGatesOpen(s, cfg, frozen)) return
    s.pending = true
    const failure = failureFacts(reason)
    const grace = cfg.retryGraceMs ?? DEFAULT_RETRY.retryGraceMs
    // 冷却期内的失败：把定时器排到冷却结束（+5ms 防 timer 提前触发），否则重试回合快速失败时
    // 第 2、3 次重试会在 turn/end 当时被 `now - lastAttemptAt < cooldown` 直接丢掉、永远不会再排。
    const cooldownLeft = cooldownRemaining(s, cfg, Date.now())
    const delay = Math.max(grace, cooldownLeft > 0 ? cooldownLeft + 5 : 0)
    clearRetryTimer(sessionId)
    const timer = setTimeout(async () => {
      if (retryTimers.get(sessionId) === timer) retryTimers.delete(sessionId)
      s.pending = false
      // 到点再复核：门控/上限变化后放弃。
      const frozenNow = isFrozen(sessionId)
      if (frozenNow) {
        cancelOfflineHolds(sessionId) // 冻结即取消挂起（冻结让路）
        return
      }
      // 复核读实时配置（设置热改后旧快照不再作数）。
      const cfgNow = readCfg()
      if (!shouldRetry(s, cfgNow, false)) {
        // 只是冷却未到（如复核与到点有误差 / 设置刚被拉长冷却）→ 再排一次；其余拒绝原因放弃。
        if (retryGatesOpen(s, cfgNow, false)) schedule(sessionId, reason)
        return
      }
      const pauseOffline = cfgNow.retryPauseWhenOffline === true
      const networkClass = isNetworkClassFailure(failure)
      // ③ 计数豁免（与开关解耦）：断网导致的失败不消耗重试预算。
      //   开=挂起等网回来；关=本次直接跳过（不发送、也不涨 consecutive）。
      if (networkClass) {
        // fail-open：探测本身抛错/拒绝 → 视为在线（误判离线代价 > 放行代价）。
        let offline
        try {
          offline = !(await isOnline())
        } catch {
          offline = false
        }
        if (offline && pauseOffline) {
          s.pending = true
          const verdict = await waiterFor(sessionId).wait()
          s.pending = false
          if (verdict !== 'online') return
          // 网回来后走原有 grace + cooldown；若期间被冻结则让路放弃。
          if (!shouldRetry(s, readCfg(), isFrozen(sessionId))) return
          offline = false
        }
        if (offline) {
          if (pauseOffline) return // 已被取消/未恢复：不消耗也不发送
          ctx.logger?.info?.(`[session-guard] offline, retry skipped (budget untouched) ${sessionId}`)
          return
        }
      }
      const agent = ctx.agents.get(sessionId)
      if (!agent || agent.status !== 'idle') return
      const text = cfgNow.retryText ?? DEFAULT_RETRY.retryText
      try {
        if (send) {
          send(sessionId, text)
        } else {
          // 与 autoresume 同构：直接构造 plugin-source 消息，避免运行时依赖。
          agent.followup?.({
            id: `session-guard-retry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            role: 'user',
            content: [{ type: 'text', text }],
            source: { kind: 'plugin:session-guard', form: 'notice' },
          })
        }
        s.lastAttemptAt = Date.now()
        s.consecutive += 1
        ctx.logger?.info?.(`[session-guard] auto-retry ${sessionId} (${String(reason && reason.kind)}), #${s.consecutive}`)
      } catch (e) {
        ctx.logger?.warn?.(`[session-guard] auto-retry send failed: ${String((e as Error)?.message || e)}`)
      }
    }, delay)
    retryTimers.set(sessionId, timer)
    // 会话对象上的清理钩子（若宿主提供）。
    const dispose = () => clearRetryTimer(sessionId)
    return dispose
  }

  function onEvent(
    session: { id?: unknown } | undefined,
    event: { type?: string; data?: Record<string, unknown> } | undefined,
  ): void {
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    if (event === undefined) return
    const s = state(sessionId)
    switch (event.type) {
      case 'turn/start': {
        // ④ 记录宿主合成回合的 reason；新回合一律取消可能在跑的断网挂起。
        cancelOfflineHolds(sessionId)
        // 新回合不继承上一回合的 connect 异常记录（防误判/内存增长）。
        connectAnomalies.delete(sessionId)
        const raw = event.data?.reason
        s.turnReason = typeof raw === 'string' ? raw : null
        if (raw !== undefined && raw !== null && !isModelStartReason(raw)) {
          if (!MODEL_START_REASONS.has(String(raw).toLowerCase()) && String(raw) !== 'unknown') {
            ctx.logger?.warn?.(`[session-guard] unrecognized turn/start reason "${String(raw)}", treated as synthetic`)
          }
          // 合成回合（撤回/回滚类插件触发的自开回合）：不属于模型回合，直接让路。
          clearRetryTimer(sessionId)
          s.pending = false
        }
        return
      }
      case 'turn/end': {
        const reason = event.data?.reason as { kind?: string; error?: unknown } | null | undefined
        const anomaly = reason && reason.kind === 'error'
          ? consumeConnectAnomaly(sessionId, event.data?.turn)
          : undefined
        if (!reason || reason.kind !== 'error') connectAnomalies.delete(sessionId)
        if (reason && reason.kind === 'completed') {
          s.consecutive = 0 // 成功回合重置
          clearRetryTimer(sessionId)
          s.pending = false
          s.turnReason = null
          return
        }
        if (reason && reason.kind === 'aborted') {
          // 用户主动停止：不重试，重置。
          s.consecutive = 0
          clearRetryTimer(sessionId)
          s.pending = false
          s.turnReason = null
          return
        }
        // connect API 异常：宿主 llm-retry 已在 request-error 被短接，本插件自己的
        // turn/end 自动重试同样不得补上（等过 grace 也不发，防幽灵重试）。
        if (anomaly) {
          s.turnReason = null
          clearRetryTimer(sessionId)
          s.pending = false
          cancelOfflineHolds(sessionId)
          ctx.logger?.info?.(`[session-guard] connect API anomaly ${anomaly.label} — auto-retry skipped on ${sessionId}`)
          return
        }
        // 合成回合不触发重试、不计 consecutive。
        if (!isModelStartReason(s.turnReason)) {
          s.turnReason = null
          return
        }
        s.turnReason = null
        if (reason && classifyTurnEnd(reason, failureFacts(reason), classifyWithLog)) {
          schedule(sessionId, reason)
        }
        return
      }
      case 'user/message': {
        // 用户手动介入：重置（无论是否我们的回显都保守重置），并取消挂起。
        const src = event.data?.source as { kind?: unknown } | undefined
        if (src && src.kind === 'user') {
          s.consecutive = 0
          clearRetryTimer(sessionId)
          s.pending = false
          cancelOfflineHolds(sessionId)
          connectAnomalies.delete(sessionId)
        }
        return
      }
      default:
        return
    }
  }

  ctx.on?.('session/event', (session, event) => {
    try {
      onEvent(session, event)
    } catch (e) {
      ctx.logger?.warn?.(`[session-guard] retry event failed: ${String((e as Error)?.message || e)}`)
    }
  })

  // ── connect API 异常：拦截宿主 `llm-retry` ──
  // `{ prepend: true }` 让本监听排到 `llm-retry` 外层；不调用 `next()` 内层就看不到这次失败，
  // 宿主不再重试，回合以 `turn/end error` 收尾（随后被上面的 onEvent 跳过自动重试）。
  ctx.on?.('agent/request-error', (payload, next) => {
    try {
      if (isConnectApiAnomaly(payload?.provider, payload?.failure)) {
        const sid = payloadSessionId(payload)
        if (typeof sid === 'string') {
          rememberConnectAnomaly(sid, { provider: payload?.provider, failure: payload?.failure, turn: payload?.turn })
        }
        const label = connectApiLabel(payload?.provider, payload?.failure)
        ctx.logger?.info?.(
          `[session-guard] connect API anomaly ${label}${typeof sid === 'string' ? ` on ${sid}` : ''} — host retry suppressed`,
        )
        return undefined
      }
    } catch (e) {
      // 判定异常 → fail-open：放行给内层（与全插件 fail-open 口径一致）。
      ctx.logger?.warn?.(`[session-guard] connect guard failed open: ${String((e as Error)?.message || e)}`)
    }
    return next()
  }, { prepend: true })

  // alpha.1 用 agent/request-finish 取代 agent/request-error。只拦失败尝试的 connect 异常：
  // 返回 undefined 让宿主把失败保持为终态，不再由 llm-retry 重发；成功/非 connect 一律委托 next()。
  ctx.on?.('agent/request-finish', (payload, next) => {
    try {
      const kind = payload?.reason?.kind
      const failure = payload?.reason?.failure
      const provider = payload?.config?.provider
      if ((kind === 'error' || kind === 'aborted') && failure != null && isConnectApiAnomaly(provider, failure)) {
        const sid = payloadSessionId(payload)
        if (typeof sid === 'string') {
          rememberConnectAnomaly(sid, { provider, failure, turn: payload?.turn })
        }
        const label = connectApiLabel(provider, failure)
        ctx.logger?.info?.(
          `[session-guard] connect API anomaly ${label}${typeof sid === 'string' ? ` on ${sid}` : ''} — host retry suppressed`,
        )
        return undefined
      }
    } catch (e) {
      // 判定异常 → fail-open：放行给内层（与全插件 fail-open 口径一致）。
      ctx.logger?.warn?.(`[session-guard] connect guard failed open: ${String((e as Error)?.message || e)}`)
    }
    return next()
  }, { prepend: true })

  return {
    onEvent,
    state,
    states,
    cancelOfflineHolds,
    waiters,
  }
}
