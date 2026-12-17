/**
 * dsh-session-guard — host half。
 *
 * 高峰自动会话门：
 * - 每 30s tick 判定状态（NORMAL ↔ PAUSED_PEAK），纯状态机见 scheduler.js。
 * - 入峰（且非周末/休息日）：对所有 running root session 调 gate.stopNextTurn
 *   （有 taskControl → 会话门 safe+wait；无 → 回退锁等待队列）。
 * - 退峰/休息日：只恢复本插件因入峰而暂停的会话（pausedByPeak），不碰手动暂停。
 * - 法定假/调休修正表（holidayMode）：内置快照 + 启动校验缓存指纹 + 按年自动
 *   抓取 holiday-cn（holiday-store.js）；法定假视同周末，调休补班周末按工作日。
 * - `ctx.provide('sessionGuard')` 冗余端口，input-traffic 冻结按钮透传接入。
 * - 设置：设置 → 插件 → session-guard 子板块，简单开关（enabled / weekendMode / queueFallback）。
 *   schemastery 为常规 dependency，设置经 `ctx.inject(['settings'])` 本地接口注册（src/settings.js，
 *   对齐 dsh-thinking-levels；不 value-import dsh-settings）；设置服务缺失时 fail-open 用默认配置照常运行。
 */
import { computeState, transition } from './scheduler.js';
import { wallClock, isRestForSettings, isInPeak, BILLING_TIMEZONE } from './time.js';
import { createHolidayStore } from './holiday-store.js';
import { createStore } from './store.js';
import { createGate } from './gate.js';
import { createBridge } from './bridge.js';
import { createRetry } from './retry.js';
import { createPauseStore } from './pause-store.js';
import { createPauseGate } from './pause-gate.js';
import { createStepGate } from './step-gate.js';
import { detectTaskControl } from './detect.js';
import { makeIsRoot } from './request-guard.js';
import { createWiring } from './wiring.js';
import { NS, DEFAULT_SETTINGS, SettingsSchema } from './settings.js';
import { registerSettingsBridgeRoutes } from './settings-bridge.js';
// 0.1.7：声明式设置 —— volatile 字段即自动表单。
export const Config = SettingsSchema;
export const name = 'session-guard';
export const inject = ['agents', 'webServer', 'timer', 'goals'];
export { NS, DEFAULT_SETTINGS };
/** 0.1.7：volatile 字段解引出普通值的助手。 */
function readVolatileValue(value) {
    const boxed = value;
    return boxed !== null && typeof value === 'object' && typeof boxed?.get === 'function' ? boxed.get() : value;
}
/** POST /session-guard/rpc 请求体上限（与 settings-bridge 的 256KB 对齐，防内存放大）。 */
const MAX_RPC_BODY_BYTES = 256 * 1024;
export function apply(ctx, config = {}) {
    const store = createStore();
    let lastState = null;
    // ── 法定假/调休修正表：内置快照打底，启动校验缓存指纹，按年自动抓取 ──
    // holidayMap 只在 holidayMode 开启时挂进 cfg（readCfg）；消费方（time.shouldPause
    // 及其全部调用链）无感知：表缺席即退回自然周末。fail-open：抓取/解析失败只
    // warn，不阻断 tick / 暂停主链路。DSH_SESSION_GUARD_HOLIDAY_FETCH=0 可断网
    // （单测/离线环境）：退化为纯内置 + 已缓存，不发起任何请求。
    const holidays = createHolidayStore({
        logger: ctx.logger,
        fetchImpl: process.env.DSH_SESSION_GUARD_HOLIDAY_FETCH === '0' ? null : globalThis.fetch,
    });
    try {
        holidays.loadAll(); // 同步：内置 + 缓存（含启动指纹校验）
    }
    catch (e) {
        ctx.logger?.warn?.(`[session-guard] holiday load failed (weekend-only fallback): ${String(e)}`);
    }
    /** 读实时设置（settings 服务不可用时回退默认）。 */
    let configSource = config;
    /** 后端自动重试接线句柄（声明在前，供 legacy 设置钩子的 onChange 取消挂起用）。 */
    let retryRef = null;
    /** 组合条目快照：volatile 字段解引，供默认值合并。 */
    function resolveEntryConfig() {
        const source = configSource ?? config;
        const out = {};
        for (const key of Object.keys(DEFAULT_SETTINGS))
            out[key] = readVolatileValue(source?.[key]);
        return out;
    }
    function readCfg() {
        try {
            const v = resolveEntryConfig();
            const cfg = { ...DEFAULT_SETTINGS, ...v };
            // 修正表活引用：holidayMode 开启才挂；每次重组装取最新合并表（抓取更新后自然生效）
            if (cfg.holidayMode === true)
                cfg.holidayMap = holidays.map();
            return cfg;
        }
        catch {
            return { ...DEFAULT_SETTINGS };
        }
    }
    // ── ≤0.1.5(含 0.1.0/0.1.1)设置命名空间 legacy 注册(universal-rc)──────
    // 0.1.7+ 由 loader 自动注册 ns,无需此块;老线必须经 settings 服务手动注册,
    // 否则 client 配置卡报「设置命名空间不可用」。两条 legacy 路径按服务能力
    // 自动分派:0.1.2/0.1.5 = 服务实例 installSection;0.1.0/0.1.1 = 模块级
    // installSettingsSection + settingsNamespace。fail-open:失败仅告警。
    /** 宿主 settings 服务活引用（桥的惰性 getter 用；apply 期注入解到即填）。 */
    let settingsSvcRef;
    try {
        ctx.inject?.(['settings'], (sctx) => {
            const service = sctx.settings;
            if (service === undefined || service === null)
                return;
            settingsSvcRef = service;
            const hooks = {
                setSource: (source) => {
                    configSource = typeof source === 'function' ? source() : source;
                },
                onChange: () => {
                    // 状态机按 tick 读 readCfg(),无需即时动作；唯一例外是重试开关被关掉
                    // 时要立刻解除可能在跑的断网挂起（否则用户看到「关了但会话仍挂着」）。
                    try {
                        if (readCfg().retryPauseWhenOffline !== true)
                            retryRef?.cancelOfflineHolds?.();
                    }
                    catch { /* fail-open */ }
                },
            };
            if (typeof service.installSection === 'function') {
                service.installSection(ctx, NS, SettingsSchema, resolveEntryConfig(), hooks);
                console.warn('dsh-session-guard: settings registered via service.installSection (<=0.1.5)');
                return;
            }
            // 0.1.0/0.1.1 线才有模块级 installSettingsSection；该包不在本仓依赖树里，
            // 用动态 specifier 规避类型解析（运行时解析失败由 catch 吞掉）。
            const legacySpecifier = '@deepseek-ai/dsh-settings';
            void import(/* @vite-ignore */ legacySpecifier).then((legacy) => {
                if (typeof legacy.installSettingsSection === 'function' && typeof legacy.settingsNamespace === 'function') {
                    legacy.installSettingsSection(ctx, legacy.settingsNamespace(NS), SettingsSchema, resolveEntryConfig(), hooks);
                    console.warn('dsh-session-guard: settings registered via module installSettingsSection (0.1.0/0.1.1)');
                }
            }).catch(() => { });
        });
    }
    catch (error) {
        console.warn('dsh-session-guard: legacy settings registration skipped:', error);
    }
    // ── SSE 推送（v0.2.0）：step 门状态变化时立刻推给对应会话页面 ──
    // 客户端「暂停会话 / 继续会话」按钮据此更新，无需等轮询。
    const sseClients = new Set();
    function sseSend(client, payload) {
        try {
            client.res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
        catch {
            /* 连接已断开：交给 close 事件清理 */
        }
    }
    function broadcastStep(sessionId, stepState) {
        const id = String(sessionId);
        for (const client of [...sseClients]) {
            if (client.sessionId !== '' && client.sessionId !== id)
                continue;
            sseSend(client, { type: 'step', sessionId: id, state: stepState });
        }
    }
    /**
     * v4.6.0：pauseGate 真暂停/恢复/中断时立刻推送。
     * 旧行为只有 step 门走 SSE，pauseGate 暂停只能靠 10s 轮询收敛
     * （按钮点完要等一整轮才变字，体感像「没反应」）。
     * 负载形状与 `/session-guard/state` 的 `paused` 同构，client 用同一投影函数消费。
     */
    function broadcastPause(sessionId) {
        const id = String(sessionId);
        let st;
        try {
            st = pauseGate.state(id) || {};
        }
        catch {
            st = {};
        }
        let any;
        try {
            any = bridge.state(id).pausedAny === true;
        }
        catch {
            any = st.paused === true;
        }
        for (const client of [...sseClients]) {
            if (client.sessionId !== '' && client.sessionId !== id)
                continue;
            sseSend(client, {
                type: 'pause',
                sessionId: id,
                state: {
                    paused: st.paused === true,
                    forced: st.forced === true,
                    interruptedTool: st.interruptedTool ?? null,
                    deferredTools: st.deferredTools ?? null,
                    any,
                },
            });
        }
    }
    // ── 自研会话门（脱离 dsh-task-control，真暂停）──
    // 状态持久化 + 引擎；经 gate.stopNextTurn/resume 主路径接入；/pause /resume /cancel 命令。
    // v0.2.0 追加 step 级门控（src/step-gate.js）：stepGate 与 pauseGate/wiring 互相需要，
    // 用 late-bound 引用装配，避免构造期循环依赖。
    const pauseStore = createPauseStore();
    let pauseGateRef = null;
    let wiringRef = null;
    /** 已发过 TUI 门控提示的门控键（`sessionId:since:step`），防止同一门控刷屏。 */
    const notifiedHolds = new Set();
    const stepGate = createStepGate({
        getSettings: readCfg,
        shouldHoldSession: (cfg, id) => (wiringRef ? wiringRef.shouldPauseSession(cfg, id) : true),
        isHeldByDeferrals: (id) => (wiringRef ? wiringRef.deferrals.has(id) : false),
        isRootAgent: makeIsRoot(ctx),
        pauseGate: {
            pause: (id, opts) => pauseGateRef?.pause(id, opts),
        },
        logger: ctx.logger,
        onChange: (id, snapshot) => broadcastStep(id, snapshot),
        // 峰时门超时升级为 turn 级暂停 → 记入「因峰而停」集合，退峰才能自动恢复。
        onEscalate: (id) => {
            try {
                wiringRef?.markPeakPaused(id);
            }
            catch { /* fail-open */ }
        },
        // TUI 可见反馈：dsh-tui 会把 source.kind !== 'user' 的消息折成一行 `· …`，
        // 所以拉门时向会话追加一条 plugin 源 user/message（同一个门控只发一次）。
        // 失败静默：老宿主没有 session.append 时退回只能 `/guard status` 查。
        onHold: (id, agent, info) => {
            try {
                const session = agent?.session;
                if (!session || typeof session.append !== 'function')
                    return;
                const since = Number(info && info.since) || 0;
                const key = `${id}:${since}:${info && info.step}`;
                if (notifiedHolds.has(key))
                    return;
                notifiedHolds.add(key);
                if (notifiedHolds.size > 200)
                    notifiedHolds.clear();
                const reason = info && info.manual
                    ? '手动暂停'
                    : (info && info.why === 'peak' ? '高峰拦截' : `门控(${(info && info.why) || 'hold'})`);
                const text = `⏳ session-guard：${reason} — 本回合已在 step 边界挂起`
                    + `（step ${(info && info.step) || '?'}）。/guard status 查看，/guard resume 继续。`;
                session.append('user/message', {
                    id: `guard-${(info && info.since) || Date.now()}`,
                    role: 'user',
                    content: [{ type: 'text', text }],
                    source: { kind: 'plugin', name: 'session-guard' },
                }, { surfaceOp: 'append' });
            }
            catch (e) {
                ctx.logger?.warn?.(`session-guard: tui notice failed: ${String(e?.message || e)}`);
            }
        },
    });
    // 暂停资源范围：apply 期经 `ctx.get()` 鸭子探测取 jobs/subagents（**不写进 inject**，
    // 否则缺该服务的宿主会拒载整个插件）；取不到就返回 undefined → pause-gate 旧行为。
    const getScope = () => {
        let jobsSvc;
        let subagentsSvc;
        try {
            jobsSvc = typeof ctx.get === 'function' ? ctx.get('jobs') : undefined;
        }
        catch {
            jobsSvc = undefined;
        }
        try {
            subagentsSvc = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined;
        }
        catch {
            subagentsSvc = undefined;
        }
        if (jobsSvc === undefined && subagentsSvc === undefined)
            return undefined;
        const c = readCfg();
        return { jobsSvc, subagentsSvc, cfg: c };
    };
    const pauseGate = createPauseGate({ ctx, pauseStore, stepGate, getScope, onChange: (id) => broadcastPause(id) });
    pauseGateRef = pauseGate;
    const gate = createGate({ getCtx: () => ctx, getSettings: readCfg, store, pauseGate });
    // deferrals 在 createWiring 里才构造；先留引用，bridge 用 late-bound 读（构造期循环依赖）。
    let deferralsRef = null;
    // 壳必须把 bridge 读的**每一个**方法都转出来：v4.2.11 只转了 settle/clearDeferred，
    // 而 bridge.state() 靠 `typeof deferrals.has === 'function'` 判定可用性，
    // 于是 requestHeld 恒为 false、按钮永远显示「暂停会话」（issue #4）。
    // has/list 返回中性值（false/[]）而不是抛错，构造期 deferralsRef 还是 null。
    const bridge = createBridge(ctx, gate, store, pauseGate, stepGate, {
        settle: (id, reason, outcome) => (deferralsRef ? deferralsRef.settle(id, reason, outcome) : false),
        clearDeferred: (id) => (deferralsRef ? deferralsRef.clearDeferred(id) : false),
        has: (id) => (deferralsRef ? deferralsRef.has(id) === true : false),
        list: () => (deferralsRef ? deferralsRef.list() : []),
    });
    // ── 官方 provider 二维判定接线（目标追踪 / 请求级守卫 / 入峰过滤 / 退峰释放）──
    // 纯逻辑见 provider.js / provider-directory.js / deferrals.js / request-guard.js / targets.js，
    // 接线与编排见 wiring.js；这里只负责装配与生命周期。
    const wiring = createWiring({ ctx, getSettings: readCfg, gate, stepGate, logger: ctx.logger });
    wiringRef = wiring;
    deferralsRef = wiring.deferrals;
    // ── 冗余端口：input-traffic 冻结按钮透传接入（D5/D6/D8）──
    ctx.provide?.('sessionGuard', bridge);
    // ── 自研会话门：安全边界监听（session/event 落地延迟暂停）──
    // 监听在命令注册之前，让任何会话事件都能在安全边界落地 pending pause。
    // 同一条监听顺带做「最近真实目标」追踪（request/header 两版本通吃）。
    if (typeof ctx.on === 'function') {
        ctx.effect?.(() => ctx.on?.('session/event', (session, event) => {
            try {
                pauseGate.handleEvent(session, event);
            }
            catch (e) {
                ctx.logger?.warn?.('[session-guard] session event handling failed: ' + String(e));
            }
            wiring.onSessionEvent(session, event);
        }), 'session-guard: pause-gate events');
    }
    // ── 请求级守卫（agent/request waterfall）──
    // 覆盖缺口：tick 只在状态跳变时处理 running 会话，入峰后新启动 / 中途切官方都会漏。
    ctx.effect?.(() => wiring.installGuard(), 'session-guard: request guard');
    // ── step 级门控（agent/pre-step waterfall，v0.2.0）──
    // 高峰 + 非周末 + 目标官方 → 在下一个 step 的模型请求前拉门；退峰原地续跑。
    ctx.effect?.(() => wiring.installStepGuard(), 'session-guard: step guard');
    ctx.effect?.(() => () => wiring.dispose(), 'session-guard: wiring dispose');
    // ── 手动会话门命令（/pause /resume /cancel，全量移植）──
    // 门控：命令注册走 inject(['commands'])，不写进顶层 inject——否则缺 commands 服务的
    // 老宿主线会把整个插件挂死（兼容闸见 _tools/tui-audit.mjs）。
    const installSessionGuardCommands = (commandCtx) => {
        const commands = commandCtx?.commands;
        if (typeof commands?.register !== 'function')
            return;
        const tokensOf = (rawInput) => String(rawInput ?? '').trim().split(/\s+/).filter(Boolean);
        ctx.effect?.(() => commands.register({
            name: 'pause',
            description: 'pause the running task (safe: defers to the safe boundary; force: interrupts tools and reasoning now; wait: let reasoning finish; bare /pause follows the pause settings)',
            input: { hint: '[force|safe] [stop|wait]' },
            handler: (invocation) => {
                const sid = String(invocation?.agent?.id ?? '');
                if (!sid)
                    return { kind: 'error', text: 'no session for this command' };
                const opts = {};
                for (const t of tokensOf(invocation.rawInput)) {
                    if (t === 'force' || t === 'safe')
                        opts.mode = t;
                    if (t === 'stop' || t === 'wait')
                        opts.reason = t;
                }
                return pauseGate.pause(sid, opts);
            },
        }));
        ctx.effect?.(() => commands.register({
            name: 'resume',
            description: 'resume the paused task and continue from the pause point (a force-paused task with an interrupted tool needs `confirm`, plus `rerun`/`skip` for the tool)',
            input: { hint: '[confirm] [rerun|skip]' },
            handler: (invocation) => {
                const sid = String(invocation?.agent?.id ?? '');
                if (!sid)
                    return { kind: 'error', text: 'no session for this command' };
                const tokens = tokensOf(invocation.rawInput);
                // v4.6.0：恢复唯一入口（与 UI 按钮 / RPC 逐项一致）。
                // v0.2.0：step 门挂起时，「恢复」= 放行该 step 且本峰内不再拦（用户显式继续）。
                return bridge.resumeSession(sid, {
                    confirm: tokens.includes('confirm'),
                    choice: tokens.includes('skip') ? 'skip' : 'rerun',
                    reason: 'command',
                    by: 'command:resume',
                }).pause;
            },
        }));
        ctx.effect?.(() => commands.register({
            name: 'cancel',
            description: 'cancel the running task (stops the current turn immediately, keeps the queue)',
            handler: (invocation) => {
                const sid = String(invocation?.agent?.id ?? '');
                if (!sid)
                    return { kind: 'error', text: 'no session for this command' };
                bridge.stepResume(sid, { bypass: false, reason: 'command' });
                return pauseGate.cancel(sid);
            },
        }));
        // ── dsh-tui 终端面：`/guard` ───────────────────────────────────
        // TUI 的 routeSlash 先命中本地命令表，`/resume` 在那里被 dsh-tui 自己的
        // “恢复会话”吃掉 → 宿主的 resume 在 TUI 里永远不可达。`/guard resume` 是
        // 不依赖那个名字的入口；status 则补上“门到底关没关”这一眼。
        ctx.effect?.(() => commands.register({
            name: 'guard',
            description: 'session guard console: status / pause / resume / cancel (TUI-safe wrapper; /resume is shadowed by dsh-tui local commands)',
            input: { hint: '[status|pause|resume|cancel] [force|safe] [confirm] [rerun|skip]' },
            handler: (invocation) => {
                const sid = String(invocation?.agent?.id ?? '');
                if (!sid)
                    return { kind: 'error', text: 'guard: no session for this command' };
                const tokens = tokensOf(invocation?.rawInput);
                const wantsJson = tokens.includes('--json');
                const sub = String(tokens.shift() ?? 'status').toLowerCase();
                if (sub === 'status') {
                    let state;
                    try {
                        state = bridge.state(sid) ?? {};
                    }
                    catch {
                        state = {};
                    }
                    const primitives = Object.entries(state)
                        .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
                        .slice(0, 10)
                        .map(([key, value]) => `${key}=${String(value)}`);
                    const paused = state.paused === true || state.queueLocked === true;
                    // 契约：单行 <=100（上限），实际取 80 —— 80 列终端下也不横向溢出。
                    const clipLine = (text, width = 80) => {
                        const value = String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+$/, '');
                        return value.length <= width ? value : `${value.slice(0, width - 1)}…`;
                    };
                    const lines = [
                        clipLine(`guard — ${paused ? 'paused/locked' : 'open'}`),
                        clipLine(`  state      ${primitives.join(' ') || '(no live state in this host)'}`),
                        clipLine('  map        /guard resume [confirm] [rerun|skip]   ·   /guard pause [force|safe]   ·   /guard cancel'),
                    ];
                    if (wantsJson) {
                        return {
                            kind: 'success',
                            text: JSON.stringify({ ok: true, cmd: 'guard', sub: 'status', data: { paused, state: primitives } }),
                        };
                    }
                    return { kind: 'success', text: lines.join('\n') };
                }
                if (sub === 'pause') {
                    const opts = {};
                    for (const token of tokens) {
                        if (token === 'force' || token === 'safe')
                            opts.mode = token;
                        if (token === 'stop' || token === 'wait')
                            opts.reason = token;
                    }
                    return pauseGate.pause(sid, opts);
                }
                if (sub === 'resume') {
                    return bridge.resumeSession(sid, {
                        confirm: tokens.includes('confirm'),
                        choice: tokens.includes('skip') ? 'skip' : 'rerun',
                        reason: 'command',
                        by: 'command:guard',
                    }).pause;
                }
                if (sub === 'cancel') {
                    bridge.stepResume(sid, { bypass: false, reason: 'command' });
                    return pauseGate.cancel(sid);
                }
                return { kind: 'error', text: `guard: unknown subcommand "${sub}"\n  next: /guard status` };
            },
        }));
    };
    ctx.inject?.(['commands'], (c) => installSessionGuardCommands(c));
    // ── 后端自动重试（D9）：冻结/门控期间让路，绝不绕过会话门 ──
    const retry = createRetry({
        ctx: ctx,
        getSettings: readCfg,
        isFrozen: (sessionId) => {
            const st = bridge.state(sessionId);
            if (st.queueLocked)
                return true;
            if (st.paused)
                return true; // 自研会话门真暂停
            if (st.pausedStep)
                return true; // v0.2.0：step 门挂起同样让路，绝不绕过会话门
            if (st.taskControl && st.taskControl.paused)
                return true;
            return false;
        },
    });
    retryRef = retry;
    // ── 设置子板块 ──
    // 0.1.7：设置表单由 Config 的 volatile 字段自动生成，无注册调用；
    // 配置经 apply 的组合条目读取（readCfg → resolveEntryConfig）。
    // ── 状态机驱动（30s tick）──
    // 入峰：只暂停「最近目标为官方或 unknown」的 running 会话（providerGuard 关闭时退回全部）；
    // 退峰：先放行挂起的请求，再按 deferredResume / offPeakAutoResume 决定续跑（见 wiring.js）。
    async function onEnterPeak(cfg) {
        await wiring.onEnterPeak(cfg);
    }
    async function onLeavePeak(cfg) {
        await wiring.onLeavePeak(cfg);
    }
    function tick() {
        try {
            const cfg = readCfg();
            const next = computeState(cfg, new Date());
            if (lastState === null) {
                lastState = { ...next };
                // 首次 tick 若已在高期：不能只记基线就返回——那会漏掉「启动时已在运行的会话」的入峰。
                // （stepLevelPause 开时 onEnterPeak 只 arm step 门，不会瞬间误暂停。）
                if (next.state === 'PAUSED_PEAK')
                    void onEnterPeak(cfg);
                return;
            }
            const t = transition(lastState, next);
            if (t.enter) {
                lastState = { ...next };
                void onEnterPeak(cfg);
            }
            else if (t.leave) {
                lastState = { ...next };
                void onLeavePeak(cfg);
            }
            else {
                lastState = next;
            }
        }
        catch (e) {
            ctx.logger?.error?.(`[session-guard] tick failed: ${String(e?.message || e)}`);
        }
    }
    ctx.effect?.(() => { ctx.timer.interval(tick, 30_000); }, 'session-guard: tick');
    tick();
    // ── 修正表自动刷新：启动后立即核对一次，之后每小时 ensureFresh ──
    // 当年 +（11/12 月）次年；已有表 24h 内不重抓，指纹一致不写盘（见 holiday-store.js）。
    const holidayRefresh = () => {
        void holidays.ensureFresh({ autoFetch: readCfg().holidayAutoFetch === true })
            .catch((e) => ctx.logger?.warn?.(`[session-guard] holiday refresh failed: ${String(e)}`));
    };
    ctx.effect?.(() => { ctx.timer.interval(holidayRefresh, 3_600_000); }, 'session-guard: holiday refresh');
    holidayRefresh();
    // ── HTTP 路由 ──
    // 0.1.5 compat：注册失败只记日志，不让 apply 抛错炸掉宿主插件加载（#5926 教训）。
    // webServer.register 前缀路由 + SSE 在 0.1.5 契约不变（packages/host/webserver WebRoute）。
    const webServer = ctx.webServer;
    if (webServer && typeof webServer.register === 'function') {
        ctx.effect?.(() => {
            try {
                return webServer.register({
                    kind: 'prefix',
                    path: '/session-guard',
                    handler: async (req, res) => {
                        try {
                            const url = new URL(req.url ?? '/', 'http://dsh.local');
                            const method = req.method ?? 'GET';
                            const json = (code, payload) => {
                                res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
                                res.end(JSON.stringify(payload));
                            };
                            // GET /session-guard/state?session=<id>
                            if (method === 'GET' && url.pathname === '/session-guard/state') {
                                const sessionId = url.searchParams.get('session') ?? '';
                                if (!sessionId)
                                    return json(400, { ok: false, error: 'missing session' });
                                const st = bridge.state(sessionId);
                                return json(200, {
                                    ok: true,
                                    state: st,
                                    // v0.2.0：PRD §6.2 的 `paused: { step, turn }` 形状（顶层，兼容既有 state.paused 布尔）
                                    // step = 已拉门；manual = 已请求但还没到边界（按钮同样显示「继续会话」）
                                    // v4.2.11（issue #3）：request = 请求级 hold。它也属于「已暂停」，
                                    // 旧投影不含这一项 → 峰期新会话被挂住时按钮仍显示「暂停会话」，用户找不到放行入口。
                                    paused: {
                                        step: st.pausedStep === true,
                                        turn: st.paused === true,
                                        manual: st.stepManual === true,
                                        request: st.requestHeld === true,
                                        any: st.pausedAny === true,
                                    },
                                    stepGate: {
                                        held: st.pausedStep === true,
                                        manual: st.stepManual === true,
                                        since: st.stepHeldSince,
                                        bypass: st.stepBypass === true,
                                    },
                                    requestGate: {
                                        held: st.requestHeld === true,
                                        since: st.requestHeldSince,
                                    },
                                    target: wiring.targets.get(sessionId),
                                    held: wiring.deferrals.has(sessionId),
                                    deferred: wiring.deferrals.isDeferred(sessionId),
                                });
                            }
                            // GET /session-guard/events?session=<id> —— SSE：step 门状态变化即时推送
                            if (method === 'GET' && url.pathname === '/session-guard/events') {
                                const sessionId = url.searchParams.get('session') ?? '';
                                res.writeHead(200, {
                                    'content-type': 'text/event-stream; charset=utf-8',
                                    'cache-control': 'no-cache, no-transform',
                                    connection: 'keep-alive',
                                });
                                res.write(': connected\n\n');
                                const client = { sessionId, res };
                                sseClients.add(client);
                                sseSend(client, { type: 'step', sessionId, state: stepGate.state(sessionId) });
                                // v4.6.0：连上就先给一份 pause 快照，避免「已暂停」要等下一次变化才显示。
                                try {
                                    const ps = pauseGate.state(sessionId) || {};
                                    sseSend(client, {
                                        type: 'pause',
                                        sessionId,
                                        state: {
                                            paused: ps.paused === true,
                                            forced: ps.forced === true,
                                            interruptedTool: ps.interruptedTool ?? null,
                                            deferredTools: ps.deferredTools ?? null,
                                            any: bridge.state(sessionId).pausedAny === true,
                                        },
                                    });
                                }
                                catch {
                                    /* 初始快照失败不影响后续推送 */
                                }
                                const keepAlive = setInterval(() => {
                                    try {
                                        res.write(': ping\n\n');
                                    }
                                    catch {
                                        /* 连接已断开 */
                                    }
                                }, 25_000);
                                const ka = keepAlive;
                                if (typeof ka.unref === 'function')
                                    ka.unref();
                                const cleanup = () => {
                                    clearInterval(keepAlive);
                                    sseClients.delete(client);
                                };
                                req.on?.('close', cleanup);
                                res.on?.('close', cleanup);
                                return undefined;
                            }
                            // GET /session-guard/provider?provider=<id> —— 官方判定诊断（排查误判用）
                            if (method === 'GET' && url.pathname === '/session-guard/provider') {
                                const provider = url.searchParams.get('provider') ?? '';
                                if (!provider)
                                    return json(400, { ok: false, error: 'missing provider' });
                                return json(200, { ok: true, verdict: wiring.directory.describe(provider) });
                            }
                            // GET /session-guard/settings
                            if (method === 'GET' && url.pathname === '/session-guard/settings') {
                                const cfg = readCfg();
                                return json(200, { ok: true, settings: cfg, taskControlAvailable: detectTaskControl(ctx) });
                            }
                            // GET /session-guard/status —— 全局当前阶段（状态徽标轮询用）
                            // 峰谷判定：固定北京时间（BILLING_TIMEZONE），与 DeepSeek 官方计费一致
                            // 周末/休息日判定：用配置时区；holidayMode 开启时查修正表（法定假=休，补班周末=工作）
                            if (method === 'GET' && url.pathname === '/session-guard/status') {
                                const cfg = readCfg();
                                const now = new Date();
                                const wcUser = wallClock(cfg.timezone, now);
                                const wcBilling = wallClock(BILLING_TIMEZONE, now);
                                // 与 time.shouldPause 同口径：weekendMode 开启时，用户时区或北京时区的休息日
                                //（周末/法定假）都算 weekend；关闭时不做休息日豁免，窗口内即 peak。
                                const weekend = cfg.weekendMode === true
                                    && (isRestForSettings(cfg, wcUser) || isRestForSettings(cfg, wcBilling));
                                const peak = cfg.enabled === true && !weekend && isInPeak(wcBilling, cfg.peakWindows || []);
                                return json(200, {
                                    ok: true,
                                    status: {
                                        phase: weekend ? 'weekend' : peak ? 'peak' : 'off-peak',
                                        weekend,
                                        holidayMode: cfg.holidayMode === true,
                                        holidays: holidays.info(),
                                        peak,
                                        state: lastState,
                                        enabled: cfg.enabled,
                                        weekendMode: cfg.weekendMode,
                                        providerGuard: cfg.providerGuard === true,
                                        stepLevelPause: cfg.stepLevelPause === true,
                                        held: wiring.deferrals.size(),
                                        deferred: wiring.deferrals.deferredSize(),
                                        stepHeld: stepGate.heldIds().length,
                                        timezone: cfg.timezone,
                                        billingTimezone: BILLING_TIMEZONE,
                                        now: now.toISOString(),
                                    },
                                });
                            }
                            // GET /session-guard/diag —— 运行时诊断：settings 服务形状 + 已注册 namespace 列表
                            if (method === 'GET' && url.pathname === '/session-guard/diag') {
                                const settings = ctx.settings;
                                const hasSettings = !!settings && typeof settings === 'object';
                                const hasRegister = typeof settings?.register === 'function';
                                let namespaces = null;
                                let describeErr = null;
                                try {
                                    const d = typeof settings?.describe === 'function' ? settings.describe() : null;
                                    namespaces = Array.isArray(d) ? d.map((x) => x?.ns) : d;
                                }
                                catch (e) {
                                    describeErr = String(e?.message || e);
                                }
                                return json(200, {
                                    ok: true,
                                    diag: {
                                        hasSettings,
                                        settingsType: hasSettings ? (settings.constructor ? settings.constructor.name : typeof settings) : typeof settings,
                                        settingsKeys: hasSettings ? Object.keys(settings) : [],
                                        hasRegister,
                                        hasGet: typeof settings?.get === 'function',
                                        hasDescribe: typeof settings?.describe === 'function',
                                        namespaces,
                                        describeErr,
                                        ns: NS,
                                        schemaOk: !!SettingsSchema && typeof SettingsSchema === 'function',
                                        providerGuard: readCfg().providerGuard === true,
                                        configurableProviders: wiring.directory.entries().length,
                                        held: wiring.deferrals.size(),
                                        deferred: wiring.deferrals.deferredSize(),
                                        stepGate: {
                                            held: stepGate.heldIds(),
                                            bypass: stepGate._bypassed(),
                                            timeoutMs: readCfg().stepGateTimeoutMs,
                                            enabled: readCfg().stepLevelPause === true,
                                        },
                                    },
                                });
                            }
                            // POST /session-guard/rpc { action, sessionId, ... }
                            if (method === 'POST' && url.pathname === '/session-guard/rpc') {
                                const chunks = [];
                                let total = 0;
                                let tooLarge = false;
                                for await (const c of req) {
                                    total += c.length;
                                    if (total > MAX_RPC_BODY_BYTES) {
                                        tooLarge = true;
                                        break;
                                    }
                                    chunks.push(c);
                                }
                                if (tooLarge)
                                    return json(413, { ok: false, error: 'request body too large' });
                                const body = Buffer.concat(chunks).toString('utf8');
                                let parsed = {};
                                try {
                                    parsed = body ? JSON.parse(body) : {};
                                }
                                catch {
                                    return json(400, { ok: false, error: 'invalid json' });
                                }
                                const sessionId = String(parsed.sessionId ?? '');
                                if (!sessionId)
                                    return json(400, { ok: false, error: 'missing sessionId' });
                                const action = String(parsed.action ?? '');
                                if (action === 'stopNextTurn')
                                    return json(200, { ok: true, result: await bridge.stopNextTurn(sessionId, parsed) });
                                // v4.6.0：`resume` / `stepResume` / `resumeForce` 三别名全部收敛到 resumeSession。
                                // - `resume`：`confirm` 由请求体给（**不再隐式 true**），缺省 false → 可能返回 needConfirmation。
                                //   返回合并形状 `{step, pause, needConfirmation, resumed}`。
                                // - `stepResume`：UI 按钮旧名，**保留旧返回形状**（`result` 即 step 结果，
                                //   含 `released`）一个版本，老客户端读 `result.released` 不会破。
                                // - `resumeForce`：**保留旧隐式 confirm:true 语义**一个 release 周期，
                                //   供未适配的老调用方（脚本/外部 UI）使用；rc.5 前删除。
                                if (action === 'resume' || action === 'stepResume' || action === 'resumeForce') {
                                    const legacyStepShape = action === 'stepResume';
                                    const merged = bridge.resumeSession(sessionId, {
                                        confirm: action === 'resumeForce' ? true : parsed.confirm === true,
                                        choice: parsed.choice === 'skip' ? 'skip' : 'rerun',
                                        reason: typeof parsed.reason === 'string' && parsed.reason !== '' ? parsed.reason : 'rpc',
                                        by: `rpc:${action}`,
                                    });
                                    return json(200, {
                                        ok: true,
                                        result: legacyStepShape ? merged.step : merged,
                                        needConfirmation: merged.needConfirmation === true,
                                    });
                                }
                                if (action === 'stepPause')
                                    return json(200, { ok: true, result: bridge.stepPause(sessionId) });
                                if (action === 'state')
                                    return json(200, { ok: true, state: bridge.state(sessionId) });
                                return json(400, { ok: false, error: `unknown action ${action}` });
                            }
                            return json(404, { ok: false, error: `unknown ${method} ${url.pathname}` });
                        }
                        catch (e) {
                            ctx.logger?.error?.(`[session-guard] route error: ${String(e?.message || e)}`);
                            res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
                            res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
                        }
                    },
                });
            }
            catch (e) {
                ctx.logger?.error?.(`[session-guard] webServer.register failed (routes disabled): ${String(e?.message || e)}`);
            }
        }, 'session-guard: routes');
    }
    // ── settings webServer 桥（M4/T20-b 泛化）：describe/mutate 两端点 ──────
    // 双轨数据源的桥轨：≤0.1.5（settingsScope 死路/无服务）时 client
    // BridgeDocHandle 经此读写宿主 settings 服务。getSettingsSvc 惰性取
    // （cordis ctx.get 永不 throw）——宿主 settings 解析早晚不影响注册。
    // 置于 prefix 路由之后（routes[0] = /session-guard 前缀，契约与测试锚定）。
    // fail-open：注册失败 error 告警（对齐 L474 风格），不炸插件加载。
    try {
        registerSettingsBridgeRoutes(ctx.webServer, () => settingsSvcRef, NS);
    }
    catch (error) {
        ctx.logger?.error?.(`[session-guard] settings bridge registration failed: ${String(error?.message || error)}`);
    }
}
