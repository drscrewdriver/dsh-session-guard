/**
 * dsh-session-guard — 插件配置卡片（dsh-family.tab 共用设置节，抽屉默认展开）。
 *
 * 对齐 dsh-thinking-levels / dsh-tidychat 的卡片语法：一个可展开的 `<li>`，
 * header 按钮（插件名 + 描述 + chevron）切换字段体；开关为 pill switch
 * （track + thumb），不是复选框对勾。
 *
 * 经 `configForms.get('session-guard')` 绑定本插件 entry 的配置
 * （0.1.7 configForms 缝）；每次变更立即经 scope 提交（无 staged form）。
 * 仅依赖 react；CSS 经 `<style data-plugin-css>` 注入一次，控件为原生 HTML，
 * 客户端 bundle 无 value-import @deepseek-ai/* 平台包（类型导入被构建擦除）。
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { JSX } from 'react'
import type { SettingsScope } from './scope-face.ts'
import { dictionaries, type SessionGuardKey } from './locales'
import { GuidePanel, GuideRestartButton, guideSteps, isGuideSkipped, type GuideLocale, type GuideStep } from './guide.tsx'
import { mountStarRow } from './star-row-copy.ts'

/**
 * 本卡片历史上方均硬编码中文（旧债，本次不动），但 locale 棘轮只降不升，
 * 所以新增行一律走字典。根据 <html lang> 取词，认不出落 en（再落 zh）。
 */
const LOCALE_LANGS = ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'it', 'ru', 'es', 'pt']
function currentLocale(): string {
  const doc = typeof document !== 'undefined' ? document.documentElement?.lang ?? '' : ''
  const nav = typeof navigator !== 'undefined' ? navigator.language ?? '' : ''
  const base = (doc || nav || 'en').toLowerCase().split('-')[0]
  return LOCALE_LANGS.includes(base) ? base : 'en'
}
/**
 * 设置卡本地取译文（不走 slot 注入的 `t`，因为卡可能在 `settings.section`
 * 与 `plugins.bundle.config` 两个席位各挂一次，席位不保证都带 locale share）。
 *
 * 键类型用 `SessionGuardKey`：v4.7.0 收紧后写错键名是编译错误，
 * 不再靠运行时 `?? key` 静默回退。
 */
function t(key: SessionGuardKey): string {
  const loc = currentLocale()
  return dictionaries[loc]?.[key] ?? dictionaries.en?.[key] ?? dictionaries.zh?.[key] ?? key
}

/** 首次使用引导文案（zh/en 为一等公民；其余语种由 guide-kit 的回退链落到 en）。 */
const GUIDE_STEPS: Partial<Record<GuideLocale, readonly GuideStep[]>> = {
  zh: [
    {
      title: '它会替你踩刹车',
      body: '高峰时段自动暂停运行中的会话，退峰后自动续跑；周末模式让你无视峰谷畅快跑。',
    },
    {
      title: '判定口径按「官方源」',
      body: '默认只拦 DeepSeek 官方源，本地/第三方 provider 照常跑；需要更严时再打开「官方源二维判定」下的名单。',
    },
    {
      title: '状态永远可见',
      body: '输入框右侧的徽标显示当前状态（正常 / 峰值暂停中）；停不下来时用旁边的暂停按钮手动接管。',
    },
  ],
  en: [
    {
      title: 'It pumps the brakes for you',
      body: 'Running sessions auto-pause during peak hours and resume off-peak. Weekend mode ignores peaks entirely.',
    },
    {
      title: 'Official-source scoping',
      body: 'By default only the DeepSeek official source is gated; local/third-party providers keep running. Tighten it via the official-source allowlists when needed.',
    },
    {
      title: 'Status stays visible',
      body: 'The badge right of the composer shows the current state (Normal / Peak paused). Use the pause button beside it to take over manually.',
    },
  ],
}

/** 命名空间值形状（与 host 的 DEFAULT_SETTINGS 对应）。 */
export interface SessionGuardConfig {
  enabled: boolean
  offPeakAutoResume: boolean
  weekendMode: boolean
  queueFallback: boolean
  retryEnabled: boolean
  retryPauseWhenOffline: boolean
  pauseStopsJobs: boolean
  pauseStopsChildren: boolean
  timezone: string
  pauseMode: 'safe' | 'force'
  pauseReason: 'wait' | 'stop'
  // ── step 级门控（v0.2.0）──
  stepLevelPause: boolean
  stepGateTimeoutMs: number
  // ── 官方 provider 二维判定（高峰 × 目标源）──
  providerGuard: boolean
  officialProviders: string[]
  officialBaseURLs: string[]
  deferredResume: boolean
  deferredResumeText: string
  deferredMode: 'hold' | 'error'
  deferredMaxHoldMs: number
  guardSubagents: boolean
}

/** 注入给卡片的面：绑定到 session-guard 命名空间的 settings scope。 */
export interface SettingsCardInjected {
  scope: SettingsScope<SessionGuardConfig>
}

export type SettingsCardProps = SettingsCardInjected

/**
 * 卡片样式，注入一次（保持 bundle CSS-free）。
 *
 * 度量口径不是自创的：开关取 `ui-primitives` Switch 的 36×20 轨道 / 16px 拇指 /
 * brand-primary 选中态；文本与下拉取官方设置字段（settings-form 的
 * fields.module.css）的 34px 高、0.5px border-l4、bg-layer-3 底、radius-md 圆角。
 *
 * 注释不要写进模板串：locale 棘轮把模板字面量整块当一处 UI 文案统计。
 */
const CARD_CSS = `
.sgCard{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:var(--dsw-radius-lg,16px);list-style:none;transition:border-color .16s,background .16s}
.sgCard:hover{border-color:var(--dsw-alias-label-dimmed)}
.sgCard-open{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}
.sgCardHeader{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:transparent;border:0;border-radius:var(--dsw-radius-lg,16px);align-items:center;gap:12px;padding:14px 16px;display:flex}
.sgCardHeader:focus-visible{outline:none;background:var(--dsw-alias-interactive-bg-hover)}
.sgCardHeadtext{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}
.sgCardName{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}
.sgCardDesc{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}
.sgCardChevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .16s}
.sgCardChevron-open{transform:rotate(180deg)}
.sgCardBody{border-top:.5px solid var(--dsw-alias-border-l2);margin:0 16px;padding:4px 0 12px}
.sgRow{border-bottom:.5px solid var(--dsw-alias-border-l2);align-items:center;gap:8px;padding:12px 0;display:flex}
.sgRow:last-child{border-bottom:0}
.sgRowText{flex-direction:column;flex:1;gap:2px;min-width:0;padding-right:48px;display:flex}
.sgRowText-wide{padding-right:0}
.sgTitle{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:1.5}
.sgDesc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:1.5}
.sgSwitch{position:relative;width:36px;height:20px;flex:none}
.sgSwitch>input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer}
.sgSwitch>input:disabled{cursor:not-allowed}
.sgSwitchTrack{position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-border-l3);transition:background .16s}
.sgSwitch>input:checked+.sgSwitchTrack{background:var(--dsw-alias-brand-primary,var(--dsw-alias-button-primary-fill))}
.sgSwitchThumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .16s}
.sgSwitch>input:checked~.sgSwitchThumb{transform:translateX(16px)}
.sgSwitch>input:focus-visible~.sgSwitchTrack{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.sgControl{box-sizing:border-box;appearance:none;min-width:0;width:100%;height:34px;padding:0 12px;margin-top:8px;font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md,12px);transition:border-color .16s,background .16s}
.sgControl:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.sgControl:disabled{color:var(--dsw-alias-label-tertiary);cursor:default;opacity:.6}
@media (hover:hover){.sgControl:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
.sgSelectWrap{position:relative;display:block;margin-top:8px}
.sgSelectWrap>.sgControl{margin-top:0;padding-right:34px;text-overflow:ellipsis;cursor:pointer}
.sgSelectChevron{position:absolute;top:50%;right:10px;transform:translateY(-50%);display:flex;color:var(--dsw-alias-label-tertiary);pointer-events:none}
.sgHint{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.5;margin:6px 0 0}
.sgReadonly{color:var(--dsw-alias-label-tertiary);font-size:12px;margin:8px 0 0}
`

/** 注入一次卡片样式。 */
function injectCss(): void {
  if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="session-guard-card"]') === null) {
    const tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-session-guard'
    tag.dataset.pluginCss = 'session-guard-card'
    tag.textContent = CARD_CSS
    document.head.appendChild(tag)
  }
}

/** 一行 pill switch（滑块开关，绑定 scope）。 */
function SwitchRow(props: {
  label: string
  description?: string
  checked: boolean
  disabled: boolean
  onChange: (_next: boolean) => void
}): JSX.Element {
  const { label, description, checked, disabled, onChange } = props
  return (
    <div className="sgRow">
      <div className="sgRowText">
        <div className="sgTitle">{label}</div>
        {description !== undefined && <div className="sgDesc">{description}</div>}
      </div>
      <label className="sgSwitch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
        <span className="sgSwitchTrack" />
        <span className="sgSwitchThumb" />
      </label>
    </div>
  )
}

/** 一行文本输入（失焦提交；外部值变化时同步草稿）。 */
function TextRow(props: {
  label: string
  description?: string
  value: string
  placeholder?: string
  disabled: boolean
  onCommit: (_next: string) => void
}): JSX.Element {
  const { label, description, value, placeholder, disabled, onCommit } = props
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])
  return (
    <div className="sgRow">
      <div className="sgRowText sgRowText-wide">
        <div className="sgTitle">{label}</div>
        {description !== undefined && <div className="sgDesc">{description}</div>}
        <input
          className="sgControl sgInput"
          type="text"
          value={draft}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => onCommit(draft)}
        />
      </div>
    </div>
  )
}

/** 一行「逗号/换行分隔」的字符串列表（失焦提交为数组）。 */
function ListRow(props: {
  label: string
  description?: string
  values: string[]
  placeholder?: string
  disabled: boolean
  onCommit: (_next: string[]) => void
}): JSX.Element {
  const { label, description, values, placeholder, disabled, onCommit } = props
  const joined = values.join(', ')
  const [draft, setDraft] = useState(joined)
  useEffect(() => {
    setDraft(joined)
  }, [joined])
  return (
    <div className="sgRow">
      <div className="sgRowText sgRowText-wide">
        <div className="sgTitle">{label}</div>
        {description !== undefined && <div className="sgDesc">{description}</div>}
        <input
          className="sgControl sgInput"
          type="text"
          value={draft}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => {
            const next = draft
              .split(/[,\n]/)
              .map((s) => s.trim())
              .filter((s) => s !== '')
            onCommit(next)
          }}
        />
      </div>
    </div>
  )
}

/**
 * 一行下拉选择。
 *
 * 与 TextRow/ListRow 同一节奏：标签与说明在上、控件独占一行。旧版把
 * `<select>` 放在标签行右侧（`appearance:none` 又抹掉系统箭头），渲染出来
 * 像一个没有下拉指示的输入框，且与上下两行控件宽度对不齐。
 */
function SelectRow<T extends string>(props: {
  label: string
  description?: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  onChange: (_next: T) => void
}): JSX.Element {
  const { label, description, value, options, disabled, onChange } = props
  return (
    <div className="sgRow">
      <div className="sgRowText sgRowText-wide">
        <div className="sgTitle">{label}</div>
        {description !== undefined && <div className="sgDesc">{description}</div>}
        <span className="sgSelectWrap">
          <select
            className="sgControl sgSelect"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.currentTarget.value as T)}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="sgSelectChevron" aria-hidden="true">
            <svg viewBox="0 0 12 12" width={12} height={12} fill="none">
              <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </span>
      </div>
    </div>
  )
}

/** 卡面字段消毒：宿主 describe 形态异常（≤0.1.5 骨架残留等）时槽崩会殉葬全族
 * tab——ListRow 的 values 非 nullish 非数组（如 {}）会让 `?? []` 失守，逐卡硬护栏。 */
function toList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : []
}

/** 插件配置卡片主体：可展开的 <li> + header 按钮 + pill switch 字段体。 */
export function SessionGuardCard({ scope }: SettingsCardProps): JSX.Element {
  const snapshot = useSyncExternalStore(
    (listener) => scope.subscribe(listener),
    () => scope.getSnapshot(),
  )
  const unavailable = snapshot.status === 'unavailable'
  const readonly = unavailable || !snapshot.writable
  const value = (snapshot.value ?? {}) as Partial<SessionGuardConfig>
  const [open, setOpen] = useState(true)
  // 首次使用引导：本地标记放在 localStorage，跨会话持久；卡顶「重新查看引导」清标记重开。
  const [guideOpen, setGuideOpen] = useState(() => !isGuideSkipped('session-guard'))

  injectCss()

  const toggle = (field: keyof SessionGuardConfig, next: boolean) => { void scope.set(field, next) }
  return (
    <li className={'sgCard' + (open ? ' sgCard-open' : '')}>
      <button
        type="button"
        className="sgCardHeader"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="sgCardHeadtext">
          <span className="sgCardName">会话守护门禁</span>
          <span className="sgCardDesc">高峰自动暂停运行会话，周末模式无视峰谷畅快跑</span>
        </span>
        <svg
          className={'sgCardChevron' + (open ? ' sgCardChevron-open' : '')}
          viewBox="0 0 14 14"
          width={14}
          height={14}
          fill="none"
          aria-hidden="true"
        >
          <path d="M3.5 5.5L7 9l3.5-3.5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="sgCardBody">
          {/* 引导重启入口放在设置面上方：贴士也渲染在同一位置，跳过之后一眼就能重开。 */}
          <p className="sgHint" style={{ marginBottom: 12 }}>
            <GuideRestartButton ns="session-guard" onOpen={() => setGuideOpen(true)} />
          </p>
          {guideOpen && (
            <GuidePanel
              ns="session-guard"
              steps={guideSteps(GUIDE_STEPS)}
              onClose={() => setGuideOpen(false)}
            />
          )}
          {unavailable ? (
            <p style={{ margin: '0', padding: '12px 0', fontSize: '13px', color: 'var(--dsw-alias-label-tertiary)' }}>
              设置命名空间不可用：请确认 dsh-session-guard 已装配进此 profile。
            </p>
          ) : (
            <>
              <SwitchRow
                label="高峰自动暂停冻结会话"
                description="高峰时段自动暂停运行会话"
                checked={value.enabled ?? true}
                disabled={readonly}
                onChange={(next) => toggle('enabled', next)}
              />
              <SwitchRow
                label="step 级门控"
                description="高峰在下一个 step 的模型请求前拉门（省 token 更彻底）；关闭则回退为回合级暂停"
                checked={value.stepLevelPause ?? true}
                disabled={readonly}
                onChange={(next) => toggle('stepLevelPause', next)}
              />
              <TextRow
                label="step 门控超时（毫秒）"
                description="到期释放 step 门并升级为回合级暂停（防死锁）；0 或非法值用默认 300000"
                value={String(value.stepGateTimeoutMs ?? 300000)}
                placeholder="300000"
                disabled={readonly}
                onCommit={(next) => {
                  const n = Number(String(next).trim())
                  void scope.set('stepGateTimeoutMs', Number.isFinite(n) && n > 0 ? n : 300000)
                }}
              />
              <SwitchRow
                label="官方源二维判定"
                description="高峰期只拦 DeepSeek 官方源；本地/第三方 provider 照常跑"
                checked={value.providerGuard ?? true}
                disabled={readonly}
                onChange={(next) => toggle('providerGuard', next)}
              />
              <ListRow
                label="追加官方 provider id"
                description="精确匹配，优先级最高（逗号分隔）"
                values={toList(value.officialProviders)}
                placeholder="deepseek-official"
                disabled={readonly}
                onCommit={(next) => { void scope.set('officialProviders', next) }}
              />
              <ListRow
                label="官方端点名单"
                description="baseURL 归一化后的 host（逗号分隔）"
                values={toList(value.officialBaseURLs)}
                placeholder="api.deepseek.com"
                disabled={readonly}
                onCommit={(next) => { void scope.set('officialBaseURLs', next) }}
              />
              <SelectRow<'hold' | 'error'>
                label="拦截方式"
                description="挂起等待不报错；或报错并记入延后队列"
                value={value.deferredMode === 'error' ? 'error' : 'hold'}
                options={[
                  { value: 'hold', label: '挂起等待（退峰自动放行）' },
                  { value: 'error', label: '报错并延后（退峰续跑）' },
                ]}
                disabled={readonly}
                onChange={(next) => { void scope.set('deferredMode', next) }}
              />
              <SwitchRow
                label="退峰自动继续"
                description="关闭后延后的请求/会话不自动续跑，需手动 /resume"
                checked={value.deferredResume ?? true}
                disabled={readonly}
                onChange={(next) => toggle('deferredResume', next)}
              />
              <TextRow
                label="退峰续跑文案"
                description="error 模式退峰时发送的消息内容"
                value={value.deferredResumeText ?? ''}
                placeholder="继续（高峰已过，自动继续）"
                disabled={readonly}
                onCommit={(next) => { void scope.set('deferredResumeText', next) }}
              />
              <SwitchRow
                label="纳入子代理请求"
                description="子代理请求同样计费，默认一并拦截"
                checked={value.guardSubagents ?? true}
                disabled={readonly}
                onChange={(next) => toggle('guardSubagents', next)}
              />
              <SwitchRow
                label={t('settings.pauseStopsJobs')}
                description={t('settings.pauseStopsJobs.desc')}
                checked={value.pauseStopsJobs ?? true}
                disabled={readonly}
                onChange={(next) => toggle('pauseStopsJobs', next)}
              />
              <SwitchRow
                label={t('settings.pauseStopsChildren')}
                description={t('settings.pauseStopsChildren.desc')}
                checked={value.pauseStopsChildren ?? true}
                disabled={readonly}
                onChange={(next) => toggle('pauseStopsChildren', next)}
              />
              <SwitchRow
                label="低谷自动恢复"
                description="低峰时段自动恢复被暂停的会话"
                checked={value.offPeakAutoResume ?? true}
                disabled={readonly}
                onChange={(next) => toggle('offPeakAutoResume', next)}
              />
              <SwitchRow
                label="周末模式"
                description="识别周末，无视峰谷畅快跑"
                checked={value.weekendMode ?? true}
                disabled={readonly}
                onChange={(next) => toggle('weekendMode', next)}
              />
              <SwitchRow
                label="回退锁队列"
                description="无会话门时锁等待队列"
                checked={value.queueFallback ?? true}
                disabled={readonly}
                onChange={(next) => toggle('queueFallback', next)}
              />
              <SwitchRow
                label="自动重试"
                description="后端重试，默认关（保守）"
                checked={value.retryEnabled ?? false}
                disabled={readonly}
                onChange={(next) => toggle('retryEnabled', next)}
              />
              <SwitchRow
                label={t('settings.retryPauseWhenOffline')}
                description={t('settings.retryPauseWhenOffline.desc')}
                checked={value.retryPauseWhenOffline ?? false}
                disabled={readonly}
                onChange={(next) => toggle('retryPauseWhenOffline', next)}
              />
              <p className="sgHint">
                判定口径：显式 id 名单 → baseURL 端点 → catalog 默认端点 → 内置 id。
                排查误判访问 /session-guard/provider?provider=&lt;id&gt; 看 matchedBy。
              </p>
              {!snapshot.writable && <p className="sgReadonly">当前只读，无法修改。</p>}
            </>
          )}
        </div>
      )}
      <span
        ref={(node: HTMLElement | null) => { if (node && !node.firstChild) node.appendChild(mountStarRow()) }}
      />
    </li>
  )
}
