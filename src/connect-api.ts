/**
 * dsh-session-guard — connect 系列 provider（trae / workbuddy）的 API 异常口径。
 *
 * 纯逻辑、零依赖、可单测：只按**结构化事实**判定（provider 家族 + failure.code），
 * 不匹配上游文案——connect 插件抛出的 message 含中文、requestId 且会被截断，
 * 一旦参与判定就会随时失效。
 *
 * 口径：
 * - provider 小写后等于 `trae` / `workbuddy`，或以 `trae-` / `workbuddy-` 开头（家族前缀，
 *   覆盖 `trae-enterprise` / `trae-global` / `trae-solo-cn` / `trae-solo` / `workbuddy-global`）；
 * - 异常 = 该家族的模型请求失败，**减去**控制/恢复类白名单：`ABORTED`（用户取消/抢占，
 *   已由 preempt 处理）、`CONTEXT_WINDOW_EXCEEDED`（压缩恢复）、`IMAGE_OFFLOAD_REQUIRED`
 *   （图片卸载恢复）。其余任何失败码都是异常。
 */

/** connect 家族前缀（`^(trae|workbuddy)(-|$)`）。 */
export const CONNECT_PROVIDER_FAMILIES: readonly string[] = Object.freeze(['trae', 'workbuddy'])

/**
 * 非异常白名单：用户取消与合法的上下文/图片恢复。
 * 命中即**不算** connect API 异常——重试/续轮语义保持原样。
 */
export const CONNECT_API_EXEMPT_CODES: ReadonlySet<string> = Object.freeze(new Set([
  'ABORTED',
  'CONTEXT_WINDOW_EXCEEDED',
  'IMAGE_OFFLOAD_REQUIRED',
]))

/** failure 的最小形状（宿主 wrapping 后仍保留 code/status/message）。 */
export interface FailureLike {
  code?: unknown
  status?: unknown
  message?: unknown
}

/** provider 归一：去空白 + 小写（大小写/前后空白不得改变判定）。 */
export function normalizeProvider(provider: unknown): string {
  return typeof provider === 'string' ? provider.trim().toLowerCase() : ''
}

/** 是否 connect 家族 provider。 */
export function isConnectProvider(provider: unknown): boolean {
  const p = normalizeProvider(provider)
  if (p === '') return false
  for (const family of CONNECT_PROVIDER_FAMILIES) {
    if (p === family || p.startsWith(`${family}-`)) return true
  }
  return false
}

/** failure.code 归一：去空白 + 大写（空/非字符串 → 空串）。 */
export function normalizeFailureCode(failure: FailureLike | null | undefined): string {
  const raw = failure?.code
  return typeof raw === 'string' ? raw.trim().toUpperCase() : ''
}

/**
 * 是否 connect API 异常（值得停止重试/续轮的失败）。
 * 非 connect provider 一律 false；connect provider 只有豁免码为 false。
 */
export function isConnectApiAnomaly(provider: unknown, failure?: FailureLike | null): boolean {
  if (!isConnectProvider(provider)) return false
  return !CONNECT_API_EXEMPT_CODES.has(normalizeFailureCode(failure))
}

/**
 * 稳定短标签（日志/阻塞原因用）：`<provider>:<CODE>`，不注入上游长文案。
 * provider 缺失时用 `unknown`，code 缺失时用 `UNKNOWN`。
 */
export function connectApiLabel(provider: unknown, failure?: FailureLike | null): string {
  const p = normalizeProvider(provider) || 'unknown'
  const code = normalizeFailureCode(failure) || 'UNKNOWN'
  return `${p}:${code}`
}
