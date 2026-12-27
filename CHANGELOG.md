# Changelog

## [Unreleased]

### Fixed

- **发布收口补齐 `dsh-*` 线标签同步**：`scripts/release-slice.mjs` 在正式手发布后按 CI 工作流第 ⑦ 步的口径，把每个 `dsh-*` 线标签重指到刚发布的正式版（查询/写入失败只告警，不回滚已发布的版本）。根因是本地走 `release-slice` 发布不经过 CI，4.7.45 / 4.7.46 两轮修复发布后线标签仍停在 4.7.44，`dsh-0.1.2` / `dsh-0.1.5` / `dsh-0.1.7` / `dsh-0.2.0` / `dsh-0.2.1-rc.2…rc.5` 的宿主拿不到这两轮修复；registry 上的 8 个标签已按本口径回填到 4.7.46。
- **多语言更新日志标注覆盖截止**：`CHANGELOG.de/ja/ko/fr/it/ru/es/pt.md` 自 4.3.0 起未再跟随英文更新，此前文件内没有任何提示；现于各文件首节前注明「翻译更新到 4.3.0，4.3.1 起见英文 CHANGELOG」，不再让停更的翻译冒充完整记录。

## 4.7.48 — 2026-12-27

**正式版**：与 `4.7.48-rc.1` 同构建转正（代码一致，经 rc 通道验证）。

**适配 DSH 0.4.0-alpha.2+：Timer 服务迁入 `std` 命名空间（`std:timer`）；旧线不再激活，`engines.dsh` 下界收紧为 `>=0.4.0-alpha.2-0`。**

- **DSH 0.4.0-alpha.2+ Timer 服务迁移**：Cordis 将 Timer 移入 `std` 命名空间（键 `timer` → `std:timer`，`ctx.timer` → `ctx.std.timer`）。`inject` 改声明 `std:timer`，tick（30s）与假日刷新（1h）两处调度改读 `ctx.std.timer.interval`，`HostTimer`/`ApplyCtx` 类型同步。旧宿主没有 `std:timer` 提供方，本插件不再在 `<=0.4.0-alpha.1` 线激活；`engines.dsh` 下界相应收紧为 `>=0.4.0-alpha.2-0`。验证见 `tests/index-apply.test.mjs`（inject 含 `std:timer`、不再硬依赖 `timer`，并断言两次 `ctx.std.timer.interval` 调用的周期）。

## 4.7.47-rc.1 — 2026-12-24

**适配 DSH 0.4.0-alpha.1：请求结束事件补齐 connect API 异常拦截；宿主声明上界抬到 `<0.5.0-0`。**

- `src/retry.ts` 新增 `agent/request-finish` 监听：对带 `failure` 的 error/aborted 结束事件按同一 connect 家族规则记录异常并阻断 `next`，成功与其他 finish 放行；旧 `agent/request-error` 监听保留兼容。
- `engines.dsh` 与 `@deepseek-ai/dsh-*` peer 上界同步为 `<0.5.0-0`；`dsh.plugin.json` 与 STAR 哨兵随版本同步。
- 验证：typecheck + 461/461 tests，BDD anchors 4/4；rc 通道发布不改变 `latest`。

## 4.7.46 — 2026-12-19

### Fixed

- connect（`trae` / `workbuddy` 家族）provider 的 API 异常不再重试：`agent/request-error` 以 `{ prepend: true }` 挂在最外层，判定为该家族的 API 异常后**不调用 `next()`**，宿主 `llm-retry` 看不到这次失败；同一回合的 `turn/end error` 也会跳过本插件自己的自动重试并清掉待发定时器（等过 grace 也不补发）。非 connect provider 与豁免码（`ABORTED` / `CONTEXT_WINDOW_EXCEEDED` / `IMAGE_OFFLOAD_REQUIRED`）语义不变。
- 新增 `src/connect-api.ts`（零依赖纯逻辑）：`isConnectProvider` / `isConnectApiAnomaly` / `connectApiLabel`，按家族前缀与结构化 `failure.code` 判定，不读上游易变文案；日志留痕 `connect API anomaly trae:RATE_LIMIT`，新回合、成功/取消回合与用户消息都会清理异常记录。
- 测试：新增 `tests/connect-api.test.mjs`（家族/异常码/豁免码矩阵/标签稳定性）与 `tests/retry-connect-api.test.mjs`（fake waterfall 短接、turn/end 跳过、记录清理、排队定时器取消、fail-open）；BDD 阶梯新增切片 39（`src/connect-api.ts` → `bdd/connect-api.feature`，4.7.46），`4.7.44` / `4.7.45` 记为在阶梯外发布。
- 预发布 `4.7.46-rc.1` 与本版同 commit 构建；本仓历史只记正式版，rc 不出独立小节。

## 4.7.45 — 2026-12-19

吸收 `drscrewdriver/dsh-session-guard#7`（作者 xuezhi123go）的 7 项修复；Windows 测试路径断言与 A 口径时区断言在本轮补齐。

### Fixed

- 退峰误恢复：`onLeavePeak` 只恢复本插件因入峰而暂停的会话（`pausedByPeak` 所有权集合），不再碰用户手动暂停或手动锁队列的会话；step 门超时升级与 request-guard error 路径会登记归属，`offPeakAutoResume=false` 时清空集合。
- 自动重试冷却：冷却期内再次失败会排到冷却结束再试，第 2、3 次重试不再丢失；定时器到点读取实时配置，仅因冷却未到会重新排期；`turn/end` completed/aborted、用户消息与合成回合 `turn/start` 会清除定时器，取消幽灵重试。
- 时区峰谷：`weekendMode` 开启时，北京时间的休息日（周末/法定假）同样全天非峰，并纳入下一退峰时刻候选；status 路由的 weekend 判定同步为双日历口径。
- 首次 tick 入峰：插件启动时已处于高峰会立即触发 `onEnterPeak`（为运行中会话布防），不再只记录基线；`onEnterPeak` 末尾安排精确退峰释放定时器。
- `providerGuard=false` 退回纯时间拦截：不再全部放行，峰时对所有 provider 一律按时间判定拦截（hold/error 仍按 `deferredMode`）。
- RPC 请求体上限 256KB：`POST /session-guard/rpc` 累计请求体超过 256KB 即返回 `413 { ok:false, error:'request body too large' }`，防止内存放大。
- `storeRoot()` 不再叠加 `.dsh`：`DSH_HOME` 已是 dsh 家目录，状态改存 `$DSH_HOME/session-guard`；未设置时仍为 `~/.dsh/session-guard`，`DSH_SESSION_GUARD_STATE_DIR` 仍优先。

### 行为变化与升级提示

- **`providerGuard=false` 语义反转**：旧版是全部放行，新版是峰时一律拦截（与 README / settings 注释一致）。依赖旧行为的用户请显式配置官方源列表，或关闭高峰自动处理。
- **状态目录变更，旧状态不自动迁移**：设置 `DSH_HOME` 时，状态从 `$DSH_HOME/.dsh/session-guard` 改为 `$DSH_HOME/session-guard`。旧目录中的暂停、队列锁与节假日缓存不会被读取；升级后需重新暂停/锁定，或手动把旧目录文件移到新目录。未设置 `DSH_HOME` 时默认 `~/.dsh/session-guard` 路径不变。
- **时区口径（A 保守双日历）**：用户本地或北京任一为休息日即非峰，所以「北京工作日 + 用户本地周末」仍不暂停；本轮只消除「北京休息日 + 用户工作日」的误暂停，不声称严格北京计费口径。

## 4.7.44 — 2026-12-18

### Fixed

- providerGuard：内置官方路由补上 DSH 0.3 的账号登录路由 `deepseek-account`（默认端点 `api.deepseek.com`），未显式配置 `baseURL` 时也能在高峰正确拦截；显式指向中转的 `deepseek-account` 仍按实时端点判非官方、不误拦（#8）。

## 4.7.43 — 2026-12-17

### Fixed

- step 边界拉门通知的 `source.kind` 改为 producer-owned `plugin:session-guard`（附 `form: 'notice'`），不再写入宿主 v4 拒绝的裸 `plugin`；通知构造抽到 `src/hold-notice.ts`，`index.ts` 的 `onHold` 统一调用。

## 4.7.42 — 2026-12-16

- 宿主 0.3.0-rc.2：4 条 host peer 枚举尾部补 `0.3.0-rc.2`（dsh-client-locale、dsh-client-ui-renderer、dsh-client-ui-settings、dsh-client-ui-slots）。

## 4.7.41 — 2026-12-13

- 依赖上界放开：engines.dsh 抬到 <0.4.0-0（宿主 0.3.0-rc.1 可直接装载）。
- 纯声明面变更，工具契约、参数与输出 schema 均未改动。

## 4.7.3 (2026-12-09)

**设置卡样式对齐宿主设置表单（纯视觉，无配置语义变化）。**

- 下拉控件不再抹掉箭头：`<select>` 从标签行右侧移到标签下方独占一行，并补 12px chevron，和文本行同一节奏；旧版 `appearance:none` 后没有替代指示，看起来像普通输入框。
- 文本/下拉控件统一为官方设置字段度量（`fields.module.css`）：34px 高、`0.5px var(--dsw-alias-border-l4)` 边、`bg-layer-3` 底、`--dsw-radius-md` 圆角，并补 `:focus-visible` 与 hover 态。
- 开关对齐 `ui-primitives` Switch：36×20 轨道、16px 拇指、`translateX(16px)`、选中态 `--dsw-alias-brand-primary`，补键盘焦点环。
- 行距与字重对齐宿主表单：标签 13px/500、说明 12px/1.5、行内边距 12px、分隔线 0.5px；卡片圆角改用 `--dsw-radius-lg` 令牌。

## 4.7.0

**TypeScript 全量化：host 半 24 个模块 + client 半 13 个全部 strict TS，构建产物仍为入库的 `lib/`。**

无行为变化（4.6.0 的恢复等效修复单独发布，可独立回滚）。版本阶梯 `4.7.0-rc.1 … rc.4 → 4.7.0`。

- **构建形态**：`tsconfig.host.json`（`tsc` emit `src/**/*.ts` → `lib/`，NodeNext / strict）+ `tsconfig.client.json`（`noEmit` 类型检查，bundle 仍由 `tsdown` 出 `lib/client.js`）。新增 `build:host` / `build:client` / `typecheck`；`pretest` 先 build，测试统一 import `../lib/*.js`。
- **入口切换**：`package.json` 的 `main` / `exports["."]` 与 `dsh.plugin.json` 的 `main` 全部指向 `./lib/index.js`（原为 `./src/index.js`）。`files` 追加 `lib/`、排除仅构建期用的 `src/types/`。
- **新增 `_tools/gate-lib-sync.mjs`**：把 `lib/` 对拍变成可执行断言——临时目录重构建后逐字节比对 + 孤儿产物检测 + 入口存在性 + 版本三方对齐。CI 与 release 门禁链统一为 `build → typecheck → lint → test → lib-sync`（`_tools/release-matrix.json` 同步并重渲染 `release.yml`）。
- **类型真源**：`src/types/host.d.ts`（ctx / agent / session / goals / jobs / subagents / webServer / timer / commands / logger 的最小声明，全可选以保留鸭子探测语义）、`src/types/node-shims.d.ts`（本插件实际用到的 Node API；本仓依赖树离线安装，`@types/node` 不可得，故本地声明而非引入装不上的 devDependency）。
- **client 收紧**：`SettingsScope.mode` 补 `'bridge'` 第三态（≤0.1.5 线桥轨快照的 `mode`）；`LocaleNamespaceMap` 并入 `'session-guard': SessionGuardKey`，slot 注入的 `t` 因此在编译期做键级检查。
- **strict 改造暴露并修掉的三个真实缺陷**：① `renderContributor` 引用 apply 作用域的 `ctx`（模块级函数 → 未定义标识符）；② `BridgeDocHandle.mutate` 是 `private`，与 `SettingsScope` 的公开可选 `mutate` 冲突；③ `SettingsScope.mode` 缺 `'bridge'` 导致桥兜底分支无法赋值。
- **测试**：新增 `tests/resume-equivalence.test.mjs`（见 4.6.0）；全量 **389 tests / 389 pass / 0 fail**（4.6.0 基线 366）。静态闸（`source-kind` / `bridge-deferrals-shell`）改为按 `.ts`/`.js` 试扩展名读源码，重命名批次不会让它们假红。
- **locale 棘轮下压**：按钮文案全部搬进 10 语字典（新增 19 个 `pause.*` 键，键数 35 → 54），C-ui 硬编码 58 → 54。

## 4.6.0

**恢复三入口统一 + 确认面（P0）：UI「继续会话」按钮与 `/guard resume` 逐项等效，真暂停放得掉。**

- **事故根因**：三条恢复路径各自演进——UI 按钮走 `stepResume`（只放 step 门 + 请求级 hold，**从不调 `pauseGate.resume`**）、`/guard resume` 走 `pauseGate.resume`、RPC `resume` 走 `gate.resume`（硬编码 `confirm:true`）。于是「真暂停时点按钮什么也没发生」，而命令却能恢复。
- **唯一入口** `bridge.resumeSession(sessionId, {confirm, choice, reason, by})`：顺序固定为 ① `stepResume`（放门 + 结算请求级 hold + 置 bypass）→ ② `pauseGate.resume`（`confirm`/`choice` 原样透传），合并返回 `{step, pause, needConfirmation, resumed}`。**不吞 `needConfirmation`**：需要确认时暂停快照原样保留、`resumed=false`。
- **四处收敛**：`/resume`、`/guard resume`、RPC `resume` / `stepResume` 全部改走它；`resumeForce` 保留一个 release 周期的旧隐式 `confirm:true` 语义（rc 后续删除）。`gate.resume` 的 `confirm` 缺省改为 **false**（与命令一致），不再硬编码 true。
- **UI 确认面**：`needConfirmation === true` 时按钮下方就地展开三选一——**重新执行（confirm+rerun）/ 跳过（confirm+skip）/ 保持暂停**；仅 `resumed === true` 才做乐观更新。绝不隐式确认：重新执行可能已部分执行的工具必须是一次明示选择。
- **状态投影补齐**：`bridge.state().pausedAny` 纳入 **turn 级真暂停**（`pausedState.paused`），新增 `pausedTurn` 字段；`readPauseState()` 认 `paused.turn` / `state.pausedTurn`。此前真暂停时按钮仍显示「暂停会话」，用户根本点不到恢复入口——这是本次事故的直接成因。
- **SSE 增 `pause` 事件**：`pauseGate` 在 `markPaused` / `clearPaused` 时经 `onChange` 推送，连接建立即给一份快照；client 与 `step` 推送同权合并。此前 pauseGate 暂停/恢复只能靠 10s 轮询收敛（点完要等一整轮才变字，体感像「没反应」）。
- **新增 `tests/resume-equivalence.test.mjs`**：5 种暂停来源（force+中断工具 / safe+延迟工具 / 仅 step 门 / 仅请求级 hold / 未暂停）× 3 条入口 × {未确认, 已确认} 共 19 例，失败信息直接指名**是哪条入口**不一致；另含「未确认不清快照」「skip 原样透传」「step 门与请求级 hold 同时结算」等不变量。
- 按钮文案搬进 10 语字典（`pause.*`，19 键）；`tests/pause-button-text.test.mjs` 增「10 语键集与 zh 完全一致」断言。

## 4.6.0-rc.1

**暂停资源范围补齐（P0）：暂停会话时一并停其后台任务与子会话，并按四态如实上报。**

- 之前 `pause` 只停当前 agent 回合，完全不管 `run_in_background` 起的后台 job 与子代理/子任务会话——它们在峰期继续烧 token。现在按会话作用域收干净。
- 新增 `src/resource-scope.js`：`collectPauseScope` 编排 list → **settlement shield（先挂 `jobs.wait`）→ kill → 停子会话 → 有界补杀循环（3 轮×250ms）→ drain → settle**。活跃口径照抄宿主 `activeJobCount`（`running || stopping`）。
- **四态如实上报**（写进暂停快照 `scope`）：`killedJobs` / `interruptedChildren` / `unknown` / `partial`，服务缺失归 `unsupported`（≠ unknown）。禁止把「请求了」写成「停了」；轮外仍活跃/未捕获的一律进 `unknown` 并标 `partial`，绝不报「干净暂停」。
- 子会话经官方 `subagents.interruptByUser(childSessionId)` 停止（缺该方法时退化 `agent.cancel`，仍失败进 unknown）；`jobs.kill(id, sessionId, reason)` 的 caller 传本会话 id，依赖宿主 `JOB_FOREIGN_SESSION` 越权栅栏。
- 服务经 `ctx.get('jobs')` / `ctx.get('subagents')` **鸭子探测**，不写进 `inject`；缺服务的宿主静默降级（标 unsupported），暂停主线照常完成。
- 新增三配置（默认全开，关掉是逃生舱）：`pauseStopsJobs` / `pauseStopsChildren`（bool，默认 true）、`pauseScopeDrainMs`（默认 3000，min 500）；设置卡「纳入子代理请求」下方新增两个开关（走 10 语字典）。
- 顺带修 `describeToolPurpose()` 的 bash-only：改 `['bash','pwsh'].includes(info.name)`，Windows 上 force-pause 的 pwsh 命令不再退化成 `JSON.stringify` 弱文案。
- 新增 `tests/pause-scope.test.mjs`（23 例）+ `tests/pause-scope-wiring.test.mjs`（仿真 jobs/subagents 驱动真实 `createPauseGate()`，断言 kill 参数、shield 先于 kill、四态进快照、开关关闭整维度不动、服务缺失 unsupported）。全量 366 tests / 366 pass / 0 fail。

## 4.5.0

**重试模块加固（四项）：失败分档不再被回显参数击穿 + 瞬时 429 不误判额度耗尽 + 断网挂起（默认关）+ 记录 `turn/start.reason`。**

- **① 失败分类改分档判定（P0）**：`src/retry.js` 新增 `classifyFailure({code,status,message})`，判定顺序固定为 code 白名单 → HTTP status → 才降级文本。此前 `MALFORMED_RESPONSE` 的 message 会原样回显模型的工具参数，参数里带 `auth` / `permission` 就把一次可重试的失败判成永久、会话不再续跑。现在命中 code 白名单即定档，**完全不读 message**（getter 哨兵单测钉死）。`isTransientFailure()` 保留为薄封装，签名与语义向后兼容。
- **② 瞬时 429 不再判额度耗尽（P1）**：移除旧的 `insufficient` 与 `quota` 组合正则——`insufficient_quota` 在多家上游是 tpm/rpm 限流（瞬时），文本层面与「额度耗尽」不可区分；真账务由 402 与 `billing`/`payment`/`insufficient balance` 等明确词覆盖。
- **③ 断网挂起（P1，新 `src/offline.js`）**：网络类失败（`TRANSPORT`/`TIMEOUT`/`DNS`/`CONNECTION`）在 `retryPauseWhenOffline` 打开时进入挂起循环，只重探、不发请求；探测走 host 侧 `node:os` 网卡 + 一次 `node:dns` 解析，**零 HTTP 请求**，代理环境下只查网卡，探测自身抛错则 fail-open。**「挂起不消耗 `retryMaxConsecutive`」与开关解耦**——即便关掉挂起，断网失败也不计入重试预算。默认 **关**（跟着默认关的主开关走）。用户消息 / 新回合 / 冻结 / 关闭开关四个触发点都取消挂起。
- **④ 记录 `turn/start.reason`（P1）**：`onEvent` 新增 `case 'turn/start'` 记 `s.turnReason`，`turn/end` 时若本回合 reason 不在「模型发起」白名单内则视为宿主合成回合，不重试、不计 consecutive。白名单保守：无 reason / `unknown` 视为模型回合（宿主 0.2.3-alpha.2 实测 `turn/start` 只有 `{turn}`，无 reason 字段）。
- **顺带修一处隐藏死代码**：`schedule()` 的预检此前把 `{ ...s, pending: true }` 传进 `shouldRetry`，而后者首行即 `if (s.pending) return false`——导致**整个自动重试路径从未真正发出过任何一次续跑**。预检改传真实状态 `s`（去重仍由上方 `if (s.pending) return` 保证）。新增的挂起/合成回合判定正是接在这条被激活的路径上。
- 新增 `tests/retry-classify.test.mjs` / `tests/retry-offline.test.mjs` / `tests/retry-turnreason.test.mjs`；`tests/*.test.mjs` 为 glob，自动进 CI。全量 **336 tests / 336 pass / 0 fail**（基线 293）。
- 设置面 `src/settings.js` 加 `retryPauseWhenOffline`（默认 false）与 `retryOfflineCheckMs`（默认 15000，schema `min(3000)`）两键；设置卡「自动重试」下方新增开关，文案走 10 语字典（`settings.retryPauseWhenOffline` / `.desc`），不增硬编码（locale 棘轮仍 58）。

## 4.4.3 (2026-11-26)

**设置卡底栏 Star 快车道：★ 直接打开仓库页（不再只静默收起），隐藏独立成 ×。**

- 新增 `src/client/star-row-copy.ts`（由 `_tools/star-row/sync.mjs` 从 kit 真源生成，禁手改）：GitHub 图标 + owner/repo 链接 ｜ 求星话术 ｜ ★ CTA ｜ × 隐藏。
- **修 S 档旧缺陷**：点 ★ 此前写成 `starDismiss()`，与「别打扰我」合流，仓库页一次都没打开过。现在 ★ 走锚点 click 打开 `REPO_URL`（不写 dismissed），× 才写 `dsh.star.<ns>.dismissed=1` 并收话术与两钮；链接段永留。
- 真源 `STAR:EXTENDED` 段单源维护，A/L 档副本由 sync 整段剥除，已发布 A/L 仓零 diff。
- 文案 10 语按 `documentElement.lang` 前缀自选；样式只走 `--dsw-alias-*` 令牌与 `currentColor`，零硬色。

## 4.4.1 (2026-11-25)

- feat(guide): 「重新查看引导」入口从卡底移到卡顶（`sgCardBody` 首位、`GuidePanel` 之前），与其他八个接了统一引导的插件同形态。跳过标记与三步正文逐字未动（`dsh.guide.session-guard.skipped`）。

## 4.4.0 (2026-11-24)

- **新增首次使用引导（3 步）**：设置卡首次打开时先教三件事——它会替你踩刹车（峰期暂停、退峰续跑、周末模式）、判定口径按官方源（默认只拦 DeepSeek 官方源）、状态永远可见（输入框右侧徽标 + 手动暂停按钮）。写在卡片最上方，不打断既有表单。
- **引导支持十语外壳 + 恒定可见的 Skip**：标题 / 跳过 / 上一步 / 下一步 / 开始使用 / 重新查看引导七个词自带 zh·en·ja·ko·fr·de·it·ru·es·pt 十语，按 `<html lang>` 取词，认不出的语言落 en——绝不出现空白。步骤正文当前为 zh / en，其它语种走回退链落 en。
- **重开入口**：卡片底部恒定一行「重新查看引导」，跳过或看完之后就地重开，不需要清浏览器存储。跳过与「开始使用」都写 `dsh.guide.session-guard.skipped`，即「看过就不再自动弹」。
- **引导件是跨插件统一件**：`src/client/guide.tsx` 由 `mine-dsh-plugins/_tools/guide-kit/guide.tsx` 生成（顶部有勿手改横幅），九个自有插件共用同一套交互。样式注入与存储访问全部能力探测 + try/catch，引导本身绝不成为卡面渲染的失败点。
- **新增语言守卫棘轮**：`tests/locale-guard.mjs` + `tests/_locale-baseline.json` 钉住硬编码 CJK 计数只降不升；引导件两个文件按设计登记白名单（引导外壳刻意独立于插件字典）。
- **全量**：293 tests / 293 pass / 0 fail。

## 4.3.0 (2026-11-19)

- **内置 2027 全年放假表：34 条 = 29 放假日 + 5 调休补班日**（国务院公告 `content_7085102`，经 holiday-cn 机读；快照指纹 `sha256:8f999d47…9780331af`）。此前内置档只有 2026，2027 完全依赖联网抓取——离线部署、或钉了 `DSH_SESSION_GUARD_HOLIDAY_FETCH=0` 的机器，在 2027 会把春节 10 天长假与 5 个补班周末全判成普通工作日。现在内置打底，**不联网也有正确的休息日语义**。
- 5 个补班日：`2027-01-31`（日）、`2027-02-14`（日）、`2027-05-08`（六）、`2027-09-26`（日）、`2027-10-09`（六）——全部落周末，照常走入峰窗口；春节 2/5–2/13、国庆 10/1–10/7 全天非峰。
- 联网行为不变：远端指纹与内置一致时只记核对时间（不写盘）；不一致则在 24h 预算内覆盖内置并落缓存——**内置是兜底，不是枷锁**。
- **测试**：新增 `BUILTIN_2027` 结构断言（34/29/5、补班日必须落周末、春节与国庆连续段、年份自洽、**指纹钉住快照**——上游改表即红，提示同步内置档）；`BUILTIN_TABLES` 双年与排序去重断言；store 夹具整体迁到 2028（2026/2027 都已内置，只有 2028 还能测「内置缺表 → 联网补」），并补断「断网档下 2027 春节补班仍被识别」。
- 一并带上 bump 到 4.2.13 后未发布的内容：pt-BR 语言包（运行词典 + package 元数据 + README/INSTALL/CHANGELOG 镜像）、peer 声明面追加 `0.2.2-rc.2`…`rc.5`。
- **全量**：291 tests / 291 pass / 0 fail（lint 干净）。

## 4.2.12 (2026-11-17)

- **修复 issue #4：4.2.11 的 `requestHeld` 投影是死的，按钮永远显示「暂停会话」**。4.2.11 给 `bridge.state()` 加了请求级 hold 投影，但判定入口是 `typeof deferrals.has === 'function'`；而 `index.js` 传给 `createBridge` 的 deferrals 只是个晚绑定壳，**只有 `settle` / `clearDeferred` 两个方法**。于是：
  - `st.requestHeld` 恒为 `false`，`/state` 里派生自它的 `paused.request` / `paused.any` / `requestGate.held` 全是 `false`；
  - 客户端 `readPauseState()` 恰好只认这三处、不读顶层 `held`，所以峰期被挂起时按钮仍是「暂停会话」；
  - 用户点一下只是登记 `manualPause`（按钮翻成「继续会话」），再点才真正放行 —— **表现为「要点两下」**。
- **修法**：壳补齐 `has` / `list` 两个转发方法，未就绪时返回中性值（`false` / `[]`）而不是抛错 —— 构造期 `deferralsRef` 还是 `null`，而 `/state` 随时可能被读到。
- **不变量钉死**：新增 `tests/bridge-deferrals-shell.test.mjs`，从 `bridge.js` 源码里抽出**所有** `deferrals.<name>` 读取点，逐一断言 `index.js` 的壳里有同名键。以后 `bridge.js` 多读一个方法，测试立刻红 —— 不需要有人记得回来同步改壳。这正是 4.2.11 漏掉的那道防线。
- **全量**：289 tests / 289 pass / 0 fail（lint 干净）。
- i18n: add Portuguese (pt-BR) locale — runtime dictionary, package metadata and README/INSTALL/CHANGELOG mirrors.

## 4.2.11 (2026-11-17)

- **修复 issue #3：峰期新会话的请求级 hold 没有手动放行入口**。峰期（如 09:00–12:00）新建会话发第一条消息，请求在 `agent/request` 被 `deferrals.hold()` 挂起；但 step 门只在 `step > 1` 才拉，首条请求停在 step 1，**step 门从未参与**。于是：
  - 按钮显示「暂停会话」（`pausedStep=false`），点一下只是登记 `manualPause`、按钮翻成「继续会话」；
  - 再点触发 `stepResume()`，而 `stepGate.release()` 因无门可放返回 `{released:false}`，**连 bypass 都不置**；
  - 结果请求纹丝不动，只能等退峰 `releaseAll`、abort 或卸载插件才解除。
- **修法三处**：
  1. `bridge.stepResume()` 现在同时结算**请求级 hold**（`deferrals.settle(id, reason, 'release')`，让挂住的 promise 以原 config 继续发出）并清掉延后记录；且**只要用户显式要继续就置 bypass**，不论门来自 step 级还是请求级——否则下一个请求立刻被同一峰期再挂一次，「继续」退化成「点一下放一条」的假放行。
  2. `request-guard` 新增 `isBypassed` 依赖，判定顺序里在「峰期 + 官方源」之后认这个 bypass（fail-open：探测抛错则退回正常拦截，不得当作已放行）。`wiring` 把 step 门的 bypass 集合接进去——step 门与请求门共用同一个「本峰已被用户手动放行」的事实。
  3. 状态投影新增 `requestHeld` / `requestHeldSince` / `pausedAny`，`/state` 的 `paused` 增补 `request` / `any` 并新增 `requestGate`；`readPauseState()` 认这三处，按钮在请求级 hold 时正确显示「继续会话」。
- **顺带修掉报告未提的一个细节**：旧代码点第二次会把 `manualPause` 一并删掉，按钮**又翻回「暂停会话」**，表现为「点两下、按钮闪回去、请求还在挂」。现在 bypass 与 manual 的取舍明确：显式继续 → 置 bypass；显式暂停 → 撤销 bypass（原语义保留）。
- **测试**：`bridge.test.mjs` 新增 5 例（请求级 hold 结算 / 无门也置 bypass / 自动释放不置 bypass / 状态投影认 requestHeld / 无 hold 时行为不变）；`request-guard.test.mjs` 新增 3 例（bypass 会话放行 / 只对指定会话生效 / 探测抛错 fail-open 到正常拦截）。契约测试同步新增字段。
- **全量**：286 tests / 286 pass / 0 fail（lint 干净、build 通过）。

## 4.2.10

- 终端面（dsh-tui / Desktop 命令面板同源）：/guard 终端面 + 拉门时向会话追加 plugin 源消息（TUI 一行反馈）。

4.2.3: host enumeration addendum for DSH 0.2.1-rc.3 (declaration-only bump; contract plane zero diff).

## 4.2.2 (2026-10-18)

- hosts: 追加 0.2.1-rc.2 声明面枚举（34/34 @deepseek-ai/* 宿主 peer 逐包 npm 实测 rc.2 在版；本插件不触 ctx.web provider 与 conversation.input.model.label 槽，代码零改动，纯元数据发版；农场 rc.2 格挂账待命）

All notable changes to `dsh-session-guard` are recorded here. Versions follow semver.

- [English changelog](./CHANGELOG.md)
- [日本語 changelog](./CHANGELOG.ja.md)
- [한국어 changelog](./CHANGELOG.ko.md)
- [Changelog en français](./CHANGELOG.fr.md)
- [Changelog auf Deutsch](./CHANGELOG.de.md)
- [Changelog in italiano](./CHANGELOG.it.md)
- [Changelog на русском](./CHANGELOG.ru.md)
- [Changelog en español](./CHANGELOG.es.md)
- [Changelog em português](./CHANGELOG.pt.md)

## 4.2.1 — 2026-10-17 (host enumeration: +0.2.1-rc.1)

### Fixed
- `engines.dsh` and the four `@deepseek-ai/dsh-client-*` peers append `|| 0.2.1-rc.1` (16-host exact enumeration),
  so the host compatibility gate accepts DSH `0.2.1-rc.1`.
- `dsh.plugin.json` `engines.dsh` aligned to the same 16-host enumeration (was the range `>=0.2.0-rc.1 <0.2.1-0`);
  the gate only reads `package.json`, but the two lists must not diverge.
- README compatibility statements (zh/de/es/fr/it/ru) synced to the enumeration. No behaviour change in this release.

## 4.2.0 — 2026-10-17

### Added
- Statutory-holiday awareness (src/holidays.js + src/holiday-store.js). Builtin 2026 finalized snapshot: 39 rows = 33 rest days + 6 make-up workdays (source: holiday-cn, State Council notices). Strict parse (zero-padded dates, boolean isOffDay, cross-year rows rejected); sha256 fingerprint over the decision fields only — upstream copy/reorder edits cause no false churn. The cache file $DSH_HOME/.dsh/session-guard/holidays/<year>.json self-verifies its fingerprint at load: mismatch discards the cache (builtin fallback) and triggers a re-fetch. Auto refresh: startup check + hourly ensureFresh; relevant years = Beijing current year, Nov/Dec also add next year (the State Council publishes next year in late December, so it lands without a release); jsDelivr primary, raw.githubusercontent fallback, 10 s timeout; refetch only on fingerprint change, then atomic tmp+rename write; 24 h no-refetch budget; consistent hits only bump the check timestamp; fail-open end to end. DSH_SESSION_GUARD_HOLIDAY_FETCH=0 pins offline/builtin mode (tests ride it).
- Declarative settings switches holidayMode and holidayAutoFetch (both default on; auto-form on 0.1.7+). /session-guard/status now exposes holidayMode + holidays[] per year (source / fingerprint / fetchedAt / entry count).

### Changed
- weekendMode upgraded to rest-day semantics: statutory holidays (including ones landing on workdays) are off-peak all day; make-up-workday weekends enter peak gating normally; nextOffPeakInstant lookahead widened 7 -> 14 days and is table-aware. holidayMap rides cfg via readCfg, so shouldPause consumers (scheduler tick / request-guard / step-gate / wiring release timers) pick it up with zero signature churn.

### Fixed
- Family claim rank 1 -> 2, aligned with the frozen weighted rank ladder (single source _tools/family-rank.mjs).

## 4.1.16 — 2026-10-14 (metadata alignment; backfill the missing 4.1.15 entry)

### Fixed

- `dsh.plugin.json` now carries the same version as `package.json`. The published 4.1.15 tarball
  still said 4.1.14 (verified by downloading it from the registry), so the two manifests disagreed in a released artifact.
- No behaviour change in this release.
- Test suite repaired: the structural pin in `tests/settings-bridge.test.mjs` still demanded the
  retired gear entry, so the suite had been red since 4.1.15; it now asserts the opposite (absence).

## 4.1.15 — 2026-10-08 (backfilled: this entry was never written at release time)

### Removed

- The shell-level `shell.overlay` slot injection: the fixed bottom-right gear button and its
  positioned floating layer are gone (`src/client/shell-overlay.tsx` deleted). The settings entry
  now relies on the host settings page alone.

## 4.1.14 — 2026-10-08

### Removed

## 4.1.13 — 2026-10-08

### Fixed — bridge descriptor skeleton on ≤0.1.5 (five-cell gate catch, 2026-10-08)

- **Host describe `value` is a field skeleton on ≤0.1.5** (0.1.0/0.1.5 empirical):
  the old host generations serialize `descriptor.value` as `{enabled:{},…,officialProviders:{}}`
  (one empty object per schema field) while the real merged config lives in
  `descriptor.base` (combined defaults) + `descriptor.user` (user layer).
  `BridgeDocHandle` consumed `value` verbatim, so `officialProviders` arrived as
  `{}` — truthy non-array, invisible to `?? []` — and `ListRow`'s
  `values.join` threw, crashing the whole `dsh-family.tab` slot (guard card +
  IT card + TL nav all died together). `descriptorPlainValue()` now detects the
  skeleton (object whose every own value is an empty plain object — impossible
  for guard's scalar/array config) and rebuilds the effective value as
  `{...base, ...user}` (shallow merge is exact for guard's flat config).
- **Card-field sanitization (defense in depth)**: any card render error kills
  the entire family tab slot on these hosts, so `ListRow` inputs are now
  sanitized at the call sites (`toList()` — non-arrays become `[]`) and the
  `拦截方式` select falls back to `hold` for any non-`error` value. A malformed
  descriptor may degrade one field, never the tab.
- Verified on the five-cell farm gate: describe replays on 0.1.0/0.1.5 now
  yield plain merged values; the seeded `stepGateTimeoutMs: 321123` reads back
  through the bridge on ≤0.1.5 and natively (configForms) on 0.1.7.

## 4.1.12 — 2026-10-08

### Added — settings webServer bridge (M4/T20-b): dual-track card data plane

- **Top-level card registration refactor (prerequisite)**: the three settings
  faces (`dsh-family.tab`, `plugins.bundle.config`, `settings.plugin.item`,
  `shell.overlay`) were registered inside the `onScope` callback of the dual
  scoped-inject waist — on ≤0.1.5 that callback never fires (settingsScope fiber
  never resolves; 0.1.0/0.1.1 lack both services), so the cards never registered
  and a bridge would have had no consumer. All registrations now run at apply
  top level with a `scopeRef` live reference; the callback degrades to a pure
  data arm (perm-gate `client/index.ts` L166-257 shape).
- **Server bridge** (`src/settings-bridge.js`): `describe`/`mutate` endpoints at
  `/api/session-guard/settings/*` (POST-only, `{ok,value|error}` envelope,
  redacted describe filtered to the plugin ns, ops forwarded to the host
  settings service with `expectedRevision` optimistic concurrency, 256 KB cap).
  Registration is fail-open (error log, never blocks plugin load).
- **Client bridge handle** (`src/client/settings-bridge.ts`): `BridgeDocHandle`
  implements the same `SettingsScope` face as the native handles
  (getSnapshot/subscribe/set/unset); describe misses retry within a bounded
  budget (settings service resolving later than card mount) before landing on
  `unavailable`. Card faces read `scopeRef.scope ?? bridgeScope()` — native
  first, bridge fallback (perm-gate T13b dual-track). **Generation split in the
  data arm (five-cell empirical, 2026-10-08 night)**: on 0.1.2/0.1.5 the
  `settingsScope` handle is write-alive but read-dead — `set()` persists to
  settings.yaml while `getSnapshot().value` stays `undefined`, so that arm
  deliberately leaves `scopeRef` empty and the card falls to the bridge (bridge
  mutate lands in the same host service; describe heals the read path).

### Corrected — 4.1.11 publication note

- The 4.1.11 entry said "none of 4.1.5-4.1.10 was published to npm"; **4.1.5
  was published** (npm registry confirms `4.1.5` in versions, and `latest`
  pointed at it until this release line). 4.1.6-4.1.10 indeed never shipped.
  The earlier claim came from reading the npmmirror mirror instead of the
  authoritative registry (registry-pin discipline, B2+).

## 4.1.11 — 2026-10-08

### Fixed — family-section takeover rebuilt (4.1.5 → 4.1.11 arc; none of 4.1.5-4.1.10 was published to npm)

- **4.1.5 "half backfill" root cause**: the takeover body read `props.hooks.tabs`,
  but the host's `bindInjectHooks` strips an inject face's `hooks` key into
  `use<Tab>` props on every generation — the component threw, the slot abdicated,
  and the takeover body never rendered anywhere. It now reads the `useTabs`
  compartment first, with a raw-hooks `useState`/`useEffect` fallback.
- **Apply-time inject registration (4.1.10)**: the slots core fires inject
  factories only on declaration events (= the settings panel opening), so the
  grace-delayed registration of 4.1.7/4.1.8 waited for a declaration that never
  came. The `settings.section` inject now registers at apply time.
- **Deferred yield-election (4.1.11)**: ≤0.1.7 shells give every same-id section
  entry its own nav row — the old "priority-10 shadow stays invisible" assumption
  produced a double 起子插件设置 row on all five farm cells. The factory now waits
  500 ms after the declaration batch and stands down when a `dsh-family` entry is
  already seated (thinking-levels head); it takes over only when TL is absent.
  Verified single-row on all five farm cells (0.1.0 → 0.1.7), pairing with
  dsh-thinking-levels 4.2.0-beta.26's symmetric stand-down.

## 4.0.0 — 2026-09-29

### Changed
- **DSH 0.2.0 line adaptation**: `engines.dsh` and the four `@deepseek-ai/dsh-client-*` peers move to `>=0.2.0-rc.1 <0.2.1-0` (replacing the 0.1.7 ranges); npm dist-tag `dsh-0.2.0`; manifest version aligned to `4.0.0`. The plugin-facing API surface (manifest / settings / HMR / slots / session v4) is unchanged from 0.1.7 — no runtime code changes.
- `@deepseek-ai/cordis` peer floor aligned to `^4.0.4` (the 0.2.0-rc.1 host UI packages declare `~4.0.4`; the previous `^4.0.1` accepted it but understated the floor).

### Fixed
- `src/client/family-section.tsx` landed in version control (it had existed only in the working tree since 3.2.x, so a clean checkout could not build).
- eslint flat config: dropped the core `no-unused-vars` rule — it mis-flags TS type-signature parameters; the typescript-eslint variant is kept, and the lint baseline is green again.
- v4 source-kind static gates (`tests/source-kind.test.mjs`) are now tracked and run in `npm test` (248 tests).

## 3.2.4 — 2026-09-27

### Fixed
- **Session format v4 adaptation (host >= 0.1.7-rc.1)**: the three session-writing paths no longer use the retired `source: { kind: 'plugin', plugin: 'session-guard' }` signature, which the v4 host rejects with `SessionFormatError` (whole round fails). All three now use the producer-owned kind:
  - delayed-resume notice injection (`src/wiring.js`);
  - auto-retry notice injection (`src/retry.js`);
  - pause-resume followup (`src/pause-gate.js`, ```kind: `plugin:${pluginId}````).
  - **tool-result v4 native adaptation (N1)**: `findToolOutcome` in `src/pause-gate.js` now reads the v4 first-class `role:'tool'` message (`toolCallId`/`isError` at message top level) first; the v3 `tool-result` block path is kept as historical fallback. Without this, a failed tool at pause time was reported as completed on resume ("do not re-run") — a silent wrong decision. `src/tool-call-id.js` reads the native top-level id first; stale 0.1.1/0.1.2-era header notes corrected to the three-shape generation table.
  `form` and all other fields are unchanged; the host's own v3-to-v4 migration lifts existing legacy rows, so no historical data is rewritten. Evidence: `@deepseek-ai/dsh-session-format-v3-to-v4@0.1.7-rc.2` validates only that `source.kind` is non-empty and not `'plugin'`.

## 0.4.0 — 2026-09-18 (mis-versioned; superseded by 3.0.0)

### Fixed

- **Version identity.** This line was published as `0.4.0` while `dsh.plugin.json` and this
  changelog already said `3.0.0` — one artifact with two version numbers. `package.json` is now
  `3.0.0`, so the package version, the manifest version and the changelog agree. `0.4.0` is kept
  here as a historical record because npm versions are immutable; `dist-tag dsh-0.1.5` should be
  repointed to `3.0.0` once it is published.
- **Docs.** README/INSTALL (zh/en/ja/ko) no longer describe the sibling line as living on `main`.
  The 0.1.2 line's release branch is **`legacy/0.1.2`** (npm dist-tag `dsh-0.1.2`, version `0.3.1`);
  `main` is frozen at `0.2.0-beta.1`. The duplicated branch fragment in the INSTALL.zh/ja/ko install
  command is fixed, explicit dist-tag install commands are documented, and "2.x / 3.x" is
  now marked as a **line nickname** rather than a version number.

### Notes

- **No source changes** relative to `3.0.0`; `0.4.0` is a packaging-only publish of the same tree.

## 3.0.0 — 2026-09-14

### Changed

- **DSH v0.1.5-rc.2 dedicated line (`compat/0.1.5`).** `engines.dsh` and the `dsh-client-*`
  peer ranges narrow to `>=0.1.5-rc.2 <0.2.0-0` (strict-semver prerelease matching means the
  old `>=0.1.0-rc.7` range never matches `0.1.5-rc.2`); `dsh.plugin.json` gains `engines.dsh`.
  The 2.x / 0.2.x line on `main` keeps serving DSH 0.1.0-rc.7 … 0.1.2-rc.1.
- **`session.events` → `snapshotEvents()`.** DSH 0.1.5 removed the `session.events` array
  accessor (compatibility-guide §20.3). `pause-gate.js` now reads session events through a
  dual-path helper: `snapshotEvents()` first, the legacy `events` array as a defensive
  fallback, `null` (fail-open) when neither exists. Affects `findToolOutcome` and
  `lastUserPrompt` only; event-type matching is unchanged.

### Unchanged

- Zero changes on every other integration seam: the self-held webServer prefix route
  (`/session-guard/rpc`), `settings.register`, the `settings.plugin.item` card slot,
  client injections, and `llm.listConfigurableProviders()` are all verified intact against
  the published 0.1.5-rc.2 bundle (`tools/check-api-drift.ps1`, 12/12 required assertions).

### Pending

- Live smoke on a real DSH 0.1.5-rc.2 host (same status as the perm-gate 0.1.5 line).

## 0.2.0-beta.2 — 2026-09-13

### Fixed (DSH 0.1.5 compat — `compat/0.1.5` branch)

- **Dual-path resume enqueue.** DSH 0.1.5 turns the Inbox into an agent-loop read-only
  projection, so `agent.followup` may no longer exist. The resume flow now tries
  `agent.followup` first, falls back to `agent.send`, and degrades to a warn (never throws)
  when neither is available — a failed enqueue can no longer break resume.
- **Resume messages carry `source.form: 'instructions'`** per the 0.1.5 `ContextFormed`
  message-source contract (`kind: 'plugin'` is a built-in kind; older DSH versions ignore
  the extra field).
- **`webServer.register` is wrapped in try/catch**: a failed route registration now logs an
  error instead of throwing out of `apply` and breaking host plugin loading.
- Verified against the 0.1.5-rc.2 source: the `WebRoute` contract (exact/prefix + SSE) is
  unchanged, so client `fetch('/session-guard/...')` paths need no `/api` prefix.

## 0.2.0-beta.1 — 2026-09-10

### Added

- **Step-level gate (`agent/pre-step`).** During peak hours the turn is now held **before** the
  next step's model request instead of being interrupted at a turn boundary: the session keeps
  running until the next `agent/pre-step`, where the gate holds it (setting `stepLevelPause`, on by
  default). The turn resumes **in place** off-peak — no followup message needed. Hold conditions:
  peak (Beijing time) + not weekend + `step > 1` + official target provider (`providerGuard`) +
  not request-held + not bypassed in this peak window. New module `src/step-gate.js` (pure
  `decideStepHold` + hold / release / abort / timeout engine).
- **`stepResume` port + RPC + `/resume`.** `sessionGuard.stepResume(sessionId, {bypass})`,
  `POST /session-guard/rpc {action:'stepResume'}` and `/resume` all release the gate; a manual
  resume also stops gating that session for the rest of the peak window.
- **Timeout escalation.** `stepGateTimeoutMs` (default 300000) releases the gate and escalates to a
  turn-level **force** pause, so a long peak neither deadlocks nor drips one step every five minutes.
- **"⏸ Pause session" button** (client, slot `conversation.input.right`, id `session-guard-pause`,
  order 20 — left of input-traffic's freeze button). It polls `/session-guard/state` once a second,
  stays disabled while nothing is held, and calls `stepResume` when it is. The status badge moved to
  order 40 and now reports the number of step-held sessions.
- **New settings**: `stepLevelPause`, `stepGateTimeoutMs`.
- **New state**: `GET /session-guard/state` now returns `paused: { step, turn }` and
  `stepGate: { held, since, bypass }`; `/status` returns `stepHeld`; `/diag` returns `stepGate`.
  The service port's `state().paused` stays boolean for compatibility (new field `pausedStep`).

### Fixed

- **Deadlock between a held step and a turn-level pause.** `pauseTask` / `resumeTask` /
  `cancelTask` now release the step gate first: a step hold sits at `agent/pre-step`, where no
  `assistant/message` or `tool/result` can ever arrive, so a `safe` pause used to wait forever and
  never persisted `paused`.

### Changed

- **Peak entry no longer interrupts running turns** when `stepLevelPause` is on (`onEnterPeak` arms
  the step gate instead of calling `stopNextTurn`); with it off the previous turn-level behaviour is
  unchanged.
- input-traffic's freeze button label is now **"Freeze & append"** (`冻结追加` / `凍結して追加` /
  `동결 후 추가`), and its resume label **"Resume & append"** (`恢复追加` / `再開して追加` /
  `재개 후 추가`) — it freezes the turn and keeps queued messages, distinct from the pause button.
- **The pause button is a toggle now**: "Pause session" / "Resume session" (no disabled grey state).
  Clicking "Pause session" calls the new `stepPause` action, which holds the session at the **next
  step boundary** (step 1 included, regardless of peak or provider); "Resume session" calls
  `stepResume`. New port method `sessionGuard.stepPause(sessionId)`.
- **SSE push**: new route `GET /session-guard/events?session=<id>` pushes step-gate state changes the
  moment they happen, so peak auto-holds flip the button to "Resume session" without waiting for a
  poll; the 10s `/session-guard/state` poll remains as a fallback. `/state` now reports
  `paused.manual` and `stepGate.manual`.
- **Styling aligned** with input-traffic's composer button (24px height, 6px radius, 12px font, the
  same border/hover/pressed tokens) for both the pause button and the status badge; styles are
  injected once via `<style data-plugin-css="session-guard-client">`.

## Unreleased

### Added

- **Official-source two-dimensional guard (peak × target provider).** Peak hours now block only
  requests whose target route is a DeepSeek official source; local/third-party providers keep
  running. Verdict order: explicit `officialProviders` id list → live `baseURL` endpoint →
  catalog builtin endpoint (pi-ai's `deepseek`) → builtin id (`deepseek-official`); each verdict
  reports `matchedBy`. New modules: `src/provider.js` (pure), `src/provider-directory.js`,
  `src/deferrals.js`, `src/request-guard.js`, `src/targets.js`, `src/wiring.js`.
- **Request-level backstop (`agent/request`).** Covers sessions started after peak entry and
  sessions switched to an official source mid-run — the 30s tick only handled sessions that were
  already `running` at the transition. Default `hold` mode suspends the request without an error
  and releases it at the exact off-peak instant (`msUntilOffPeak`); `error` mode throws a
  recognizable `PEAK_DEFERRED` failure and records a deferral for off-peak resume.
- **New settings**: `providerGuard`, `officialProviders`, `officialBaseURLs`, `deferredResume`,
  `deferredResumeText`, `deferredMode`, `deferredMaxHoldMs` (default 6h), `guardSubagents`.
- **New routes**: `GET /session-guard/provider?provider=<id>` (verdict diagnostics);
  `/session-guard/status` now reports `providerGuard` / `held` / `deferred`;
  `/session-guard/state` reports the session's last target.
- **Drift guard** `tools/check-api-drift.ps1` asserting the required APIs exist on
  `dsh-v0.1.1-rc.2` / `dsh-v0.1.2-rc.1` / `dsh-v0.1.3-alpha.2` / `dsh-v0.1.5-alpha.1`.

### Changed

- **DSH dual-version support (0.1.0-rc.7 … 0.1.2-rc.1).** One artifact now covers both
  `dsh-v0.1.1-rc.2` and `dsh-v0.1.2-rc.1`. The `tool/result` call-id dual read
  (`content[].toolCallId` first, `source.callId` fallback — both forms appear in replay logs of
  both versions) is extracted to the dependency-free `src/tool-call-id.js` with unit tests.
  `dsh.client.inject` no longer names `@deepseek-ai/dsh-client-runtime` (removed in 0.1.2) or
  `@deepseek-ai/dsh-client-ui-slots` (not a dynamic client row); peer ranges widened to
  `>=0.1.0-rc.7 <0.2.0-0` and the removed package dropped. Added `engines.dsh` and a
  version-compatibility table to the README (ZH/EN).
- **Settings surface stays on the intersection API**: `settings.register` + `settings.get` only;
  `installSection` (0.1.2+) and the removed `installSettingsSection` are never used. Optional
  APIs (`model/selection`, `llm.listConfigurableProviders`, `settings.get`) are feature-probed and
  degrade instead of throwing.
- **`src/retry.js` short-circuits only the exact `PEAK_DEFERRED` sentinel.** 429 / `RATE_LIMIT` /
  `TRANSPORT` / timeout failures remain transient, so DSH's global retry (`dsh-llm-retry` on
  `agent/request-error`) and this plugin's own retry semantics are unchanged. `dsh-llm-retry`
  itself is never touched.
- Badge distinguishes "peak · official only" from "peak · all paused".

## 0.1.4 — 2026-09-09

### Changed

- **Public beta release** of the dual-version line (`0.1.4-beta.1`): version metadata, README
  compatibility table and package metadata aligned for the beta channel.

## 0.1.3 — 2026-09-09

### Fixed

- **package.json encoding restored**: description was corrupted (GB2312 bytes misread as UTF-8); rewritten with correct Chinese text.
- **Missing metadata**: added `repository`, `homepage` fields.
- **peerDependencies corrected**: removed pinned `dsh-llm` exact version; added `cordis`, `dsh-client-runtime`, `dsh-client-locale`, `dsh-client-ui-settings`, `dsh-client-ui-slots` as optional peers matching `dsh.client.inject`.
- Added `dsh.plugin.json` manifest.

## 0.1.2 — 2026-08-28

### Fixed

- **Peak timezone fixed**: 峰谷判定固定北京时间 (`BILLING_TIMEZONE`)，周末判定用配置时区。

## 0.1.1 — 2026-08-24

### Added

- **Backend auto-retry (D9)**: `turn/end` transient failures (error/429/max-tokens) trigger adaptive-backoff `followup(retryText)` resume; permanent failures (auth/balance/model/context limit) stop; user intervention or successful turn resets consecutive failure count.
- **Freeze/gate yield**: retry skips when `isFrozen(sessionId)` is true (queueLocked / paused / taskControl paused), never bypasses the session gate.

### Changed

- `sessionGuard` redundant port now exposes `state(sessionId)` returning `{ queueLocked, lockReason, paused, taskControlAvailable, taskControl }`.
- HTTP route `GET /session-guard/diag` returns runtime diagnostics including retry state.

### Fixed

- Weekend detection now uses `Intl.DateTimeFormat` with the configured timezone instead of bare `getUTCDay()`, fixing an 8-hour boundary bug for Beijing timezone.

## 0.1.0 — 2026-08-18

### Added

- Initial release: peak auto-pause (global), weekend mode, per-session freeze/resume via `sessionGuard` redundant port + RPC bridge, custom session gate (`agent.cancel keepInbox + goals.pause + session/event safe boundary + followup resume`), settings panel (Settings → Plugins → session-guard).
