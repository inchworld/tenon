# Tenon

Cocos Creator 3.8 的轻量 TypeScript 基础层。Creator 3.8.8、Node 24、npm、Git。MIT。

**1.6.0** 支持按任务搜索模块、查看平台限制与[最小示例](examples/quickstart.ts)，并在本地检查游戏入口、同步状态、脚本覆盖范围和类型。用 `@inchworld/tenon/testing` 加载已同步的游戏脚本，在 Node 中控制三端伪宿主。参阅[模块目录](docs/catalog.md)和[更新记录](CHANGELOG.md)。

**1.5.0** 合并资源加载、性能分级、弹窗超时与实验回退修复，新增按帧调度、虚拟列表、诊断和启动计时。参阅[运行时示例](examples/runtime.ts)和[迁移说明](CHANGELOG.md)。

**1.4.0** 新增可选的性能分级、分帧预热、Prefab 池、阶段计时、弹窗分组、广告诊断和实验配置。参阅[接入示例](examples/optimization.ts)和[升级说明](CHANGELOG.md)。微信、抖音的真实广告、录屏、分享、好友榜和云服务仍需在授权设备上完成[真机验收](tests/README.md#k-的真机步骤)。

## 接入

在游戏目录安装固定标签，也可将标签替换为已审核的完整提交。

```sh
npm install @inchworld/tenon@git+https://github.com/inchworld/tenon.git#v1.6.0
```

合并 `"tenon": "tenon"` 到 package.json 的 scripts，保留 Creator 设置。提交声明和 package-lock.json。游戏 .gitignore 追加 `/node_modules/`、`/assets/tenon/`、`/assets/tenon.meta`、`/.tenon/`，每行一项。

创建 assets/tenon-api.ts，只保留需要的具名导出。场景或 Prefab 单独引用的组件也要保留。

```ts
export { createAudio } from './tenon/audio/index'
export { createStorage } from './tenon/storage/index'
export { createGameSave } from './tenon/save/index'
export { createAds } from './tenon/ads/index'
export type { RewardedResult } from './tenon/ads/index'
```

关闭编辑器，运行 `npm run tenon -- sync web`、`npm run tenon -- check web`，再打开 Creator。提交入口及其 Creator 生成的 .meta。目标可换成 wechat 或 douyin。升级只更改该游戏的 Git 引用、锁和必要适配。回退一起恢复它们，执行 npm ci、sync 和 check。单独评估存档降级。

把以下内容合并进游戏 AGENTS.md。游戏 CLAUDE.md 保留原文并引用 `@AGENTS.md`。

```markdown
## Tenon
- 先看 assets/tenon-api.ts。缺少入口时，在确保没有路径冲突后创建。
- 先用 `npm --silent run tenon -- search 存档 --target web --json` 按任务查找能力，替换关键词和实际目标。需要总览时用 list。检查 support 和 notes，preview 仅供预览，conditional 有限制，unsupported 不支持。运行时仍需探测宿主能力。
- 用 `npm --silent run tenon -- explain save --json` 获取最小示例 usage 和所需的增量导出 examplePaste。检查 corrections 与 conflicts，按需补充导出。需要完整类型时追加 --full。以本工程安装的提交为准。
- 自主选用已有能力。在 assets/tenon-api.ts 增删具名导出，游戏只从该文件导入 Tenon。`@inchworld/tenon/testing` 只用于 assets 之外的 Node 行为测试，不要写进游戏资源。
- 已有锁文件但缺依赖时执行 npm ci。改入口或切平台后，先运行 npm run tenon -- sync web。把 web 换成实际目标，预览时给 sync、check 和 doctor 都追加 --preview。
- 每次修改游戏后依次执行 npm run tenon -- check web、npm run tenon -- doctor web、npm run tenon -- typecheck 和相关行为测试。失败时按输出的 Code 和 Fix 处理。check 核对生成文件、UUID 和场景引用，doctor 只读检查环境、入口、游戏导入和同步清单。
- Node 行为测试放在游戏 tests/ 目录。从 `@inchworld/tenon/testing` 导入 createHost、loadTenon 和 flush。先同步测试平台，传 createHost(target) 的 env 给 loadTenon({ target, env })。用 use('./assets/Game.ts') 执行实际游戏脚本，断言玩家可见结果。用 control.completeVideo(true|false) 控制广告，control.hide()/show() 触发前后台。伪宿主不替代真机和浏览器验证。
- 不直接修改 node_modules、生成目录或其元数据。游戏不调用 wx、tt。不擅自升级框架。
- 游戏规则留在游戏侧。先找现成能力，缺少专属玩法时直接在游戏实现。报告实测结果和未验证项。
```

## 发现与自检（1.6.0）

以下命令在游戏目录通过 `npm run tenon -- <verb>` 调用，均支持 `--json`。脚本解析 JSON 时用 `npm --silent run tenon -- doctor web --json` 这样的形式，避免 npm 自身的提示混入输出。成功时从 stdout 读取结果，失败时退出码为 1，从 stderr 读取含 `{ ok: false, code, message, fix }` 的对象。doctor 还会返回完整的 `checks`，顶层错误对应首个失败项。typecheck 的编译诊断在 `output` 中。文本错误包含 `Tenon:`、`Code:`、`Fix:` 三段。

| 命令 | 用途 |
| --- | --- |
| `tenon list [--target web\|wechat\|douyin] [--full]` | 默认只列出 id、摘要和 support。限定平台会排除 unsupported 和 missing，保留带标记的预览、条件支持。 |
| `tenon search <关键词> [--target web\|wechat\|douyin] [--full]` | 按模块名、导出名、关键词和契约匹配。多个词用引号包住，如 `search "广告 复活"`。 |
| `tenon explain <模块> [--full]` | 查看限制、依赖、最小示例、签名和已有别名。加 --full 查看完整 TypeScript 声明及辅助类型。 |
| `tenon doctor <目标> [--preview]` | 只读检查入口、锁、平台降级、配置继承、引擎类型、脚本覆盖、静态图、游戏导入和同步清单。生成目录内容、UUID 和场景引用仍由 check 核对。 |
| `tenon typecheck` | 按游戏的 tsconfig 构建 TypeScript 程序并检查诊断，优先用游戏本地版本，不打开编辑器或写入产物。JSON 的 diagnostics 提供错误位置和 TS 编号。 |

以给游戏增加本地自动存档为例，在游戏根目录运行以下两条命令。

```sh
npm --silent run tenon -- search 自动存档 --target web --json
npm --silent run tenon -- explain save --json
```

按目标搜索没有可用结果时，先看 `unavailable` 中的模块和原因。按 `examplePaste` 向 `assets/tenon-api.ts` 追加示例必需的导出，把 `usage` 放在 assets 根目录下的游戏脚本中，按需调整游戏 ID、默认值和相对路径。`paste` 包含模块全部可追加的导出，与 `examplePaste` 二选一。已有别名会反映在示例中。先处理 `corrections` 中需要替换的类型导出，遇到 `conflicts` 请另取别名并重新查询。

`support` 中 portable 表示通用实现，native 依赖平台 API，conditional 有额外条件或降级，preview 仅限允许模拟的预览环境，unsupported 不支持，missing 缺少驱动。用 explain 查看 `notes`。例如 Web 可同步 login 以便共用代码，但实际调用会返回 unsupported。运行时仍应检查 `platform.supports('login')` 等能力。

`requiresCreatorTypes` 表示模块本身或依赖用到了 cc。继承 Creator 配置的工程首次检出后，用 Creator 3.8.8 生成 `temp/tsconfig.cocos.json`。独立 Node 类型检查工程可以安装 `npm install -D @cocos/creator-types@3.8.8`，将 `"@cocos/creator-types/engine"` 加入 `compilerOptions.types`。入口及 assets 下的游戏 TypeScript 脚本都必须被当前配置直接或间接包含，生成的 tenon 目录和声明文件不单独计入覆盖要求。

Creator 3.8.8 默认工程继承 ES2015。若 Tenon 的 `Promise.finally` 等报 TS2550，在游戏根目录 `tsconfig.json` 的 `compilerOptions` 中合并 `"lib": ["ES2020", "DOM", "DOM.Iterable"]`，保留项目已有的其他库。类型库不会给旧宿主补运行时能力。若 `cc.d.ts` 或 `jsb.d.ts` 自身报错，先核对引擎版本。信任声明时可加 `"skipLibCheck": true`，这会跳过所有声明文件的内部检查，游戏脚本仍按声明检查。保留 `extends`，不要修改 temp 下的生成配置。

模块契约写在 `modules/<id>/index.ts` 顶部注释（`@summary`、`@limit`、`@example`、`@verify`），是目录的唯一来源。`node tools/catalog.mjs --check` 校验契约完整性，`node tools/catalog.mjs --markdown > docs/catalog.md` 生成[模块目录](docs/catalog.md)。

常见错误码：

| Code | 含义与处理 |
| --- | --- |
| `E_USAGE` / `E_TARGET` | 命令或目标写法错误，按 usage 修正。 |
| `E_UNKNOWN_MODULE` | 入口或 explain 引用了不存在的模块；运行 `tenon list --json`。 |
| `E_MISSING_ENTRY` / `E_MISSING_EXPORT` | 缺少 `assets/tenon-api.ts` 或其中缺具名导出；按 Fix 补上后 sync。 |
| `E_IMPORT_BOUNDARY` / `E_HOST_ACCESS` | 游戏只从入口导入 Tenon。测试工具留在 assets 外，宿主调用留在对应适配器。 |
| `E_PARSE` / `E_INVALID_ENTRY` / `E_GRAPH_TYPE` | 按位置修正语法，核对入口的具名导出、别名与 `export type`。 |
| `E_TYPE_ONLY` | 函数或类作为运行时值调用时，需要值导出和值导入。接口只用于类型位置。 |
| `E_TSCONFIG` / `E_TYPE_COVERAGE` / `E_MISSING_CREATOR_CONFIG` | 检查配置继承、遗漏的脚本、noCheck 和 Creator 生成的配置文件。 |
| `E_MODULE_CYCLE` / `E_MISSING_SOURCE` / `E_MISSING_DRIVER` / `E_SOURCE_CONFLICT` | 检查依赖链与目标平台，恢复锁定版本的模块与适配器。 |
| `E_ASSET_REFERENCE` / `E_CASE_CONFLICT` | 恢复场景或 Prefab 仍在引用的模块导出，或修正冲突的文件名大小写。 |
| `E_LOCK` / `E_OUTPUT_CHANGED` / `E_MANIFEST` / `E_INTERRUPTED` | 锁文件不符、生成目录被改、清单异常或上次替换中断；先备份人工改动，再 sync。 |
| `E_UUID` | UUID 非法、冲突或被改动；从 Git 恢复 `.meta`，不要重建 UUID。 |
| `E_MISSING_TSCONFIG` / `E_MISSING_TYPESCRIPT` / `E_MISSING_CREATOR_TYPES` / `E_TYPECHECK` | typecheck 的环境或类型错误，按 Fix 安装依赖或修复报错。 |

### Node 行为测试

`@inchworld/tenon/testing` 是独立的 Node 子路径（不在游戏包内），只用于游戏 `tests/` 等 assets 之外的行为测试，不会被 Creator 编译。

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadTenon, createHost, flush } from '@inchworld/tenon/testing'

test('reward completes only when the host ends the video', async () => {
  const { env, control } = createHost('wechat')
  const use = loadTenon({ target: 'wechat', env }) // 默认读取当前游戏的 assets/tenon
  const { createAds } = use('ads')
  const ads = createAds({ mode: 'real', units: { bonus: 'unit' } })
  const pending = ads.showRewarded('bonus')
  await flush()
  control.completeVideo(true)
  assert.equal((await pending).status, 'completed')
})
```

- `loadTenon({ root, target, preview, env, source })` 默认从游戏 `.tenon/manifest.json` 读取目标和预览状态，检查入口及实际加载的同步文件。显式选项不符时报 `E_SYNC_MODE`，伪宿主不符时报 `E_HOST_TARGET`。切换平台或模式后先 sync，再创建新加载器。`use('ads')` 取已同步模块，`use('tenon-api')` 取游戏入口，`use('./assets/Game.ts')` 加载游戏脚本。只有 `source: 'package'` 才直接加载包内模块与驱动。
- `createClock()` 的 `now()` 从 0 开始。两次 `advance(50)` 累计推进 100 毫秒，按到期时间执行，时间相同时按注册顺序执行。新注册且在本次推进范围内到期的任务也会执行。`run()` 推进到调用时最后一个待执行任务的到期时间。
- `createHost(target, options)` 返回 `{ env, control }`：`env` 注入 `wx`/`tt`/浏览器替身；`control.storage`、`control.report`、`control.videos`、`control.menu` 记录调用，`control.completeVideo(ended)`、`control.hide()/show()`、`control.resize()`、`control.memoryWarning()` 触发事件。
- `fakeVideo()`、`memoryStore()`、`createClock()`、`deferred()`、`flush()` 可单独组合。伪宿主与 Node 加载只验证逻辑契约，不替代 Creator 构建、浏览器和真机验证。

## 按任务选模块

先查游戏的 `assets/tenon-api.ts`，只补缺少的导出。示例在仓库内从 `../modules/…/index` 导入，复制到游戏时改为相对指向 `tenon-api`。表中列出常用组合，按实际需求取舍。[模块目录](docs/catalog.md)和 `tenon explain <id>` 给出完整模块列表、限制与导出。

| 任务 | 入口与示例 | 游戏侧要验证的行为 |
| --- | --- | --- |
| 广告复活、双倍奖励 | `ads.createAds`、`audio.createAudio` · [setupBonus 和 rewardButton](examples/reward.ts) | 同一局复用同一对象。示例连点返回 busy，无资格返回 unavailable。只有实际调用 grant 才算发奖，切局后即使广告完成也不能发奖。 |
| 静音、音量记忆 | `audio.createAudio`、`storage.createStorage` · [settings](examples/settings.ts) | 切场景、前后台和重启后保持静音，取消静音时恢复两路音量。 |
| 老玩家存档升级 | `storage.createStorage` · [scoreSlot](examples/migrate.ts) | 覆盖首次直接写入、旧键、旧版和新用户。检查 recovered，无法恢复时保留原档并报告错误。 |
| 每日签到 | `storage.createStorage`、`config.loadConfig` · [启动](examples/start.ts) | 游戏定义可信时间、跨天规则和领取记录，重复点击不重复结算。 |
| 弹窗与资源释放 | `ui.createUI`、`asset.createAssets`、`core.createScope` · [启动](examples/start.ts) | 退出场景时清理弹窗与租用，处理尚未加载完的资源。 |
| 大厅、设置页和安全区 | `pages.createPages`、`viewport.bindViewport` · [布局](examples/release.ts) | 页面复用时解绑旧监听，检查短屏、长屏和横竖屏。 |
| 赛季最高分、好友榜 | `rank.createFriendRank`、`rank.maxRankScore` · [seasonBoard](examples/leaderboard.ts) | 每个用户和赛季各用一个实例。保留本地最高分，示例只把上报值限制到 maxRankScore。抖音可切总榜，微信只用好友榜。 |
| 低端机掉帧 | `metrics.frameStats`、`performance.FrameRate`、可选 `pool.createPool` · [pacing](examples/release.ts) | 记录慢帧，检查降档、交互恢复和资源回收。 |

例如在 `assets/tenon-api.ts` 导出 `export { createAds, type RewardedAds, type RewardedResult } from './tenon/ads/index'`，同级游戏脚本使用 `import { createAds, type RewardedAds, type RewardedResult } from './tenon-api'`。表中的模块前缀用来定位目录。

### 1.5.0 运行时扩展

新增功能均按需导入。以下名称对应 `assets/tenon-api.ts` 的具名导出，[完整示例](examples/runtime.ts)包含场景回收。

| 模块 | 用法 |
|---|---|
| [scheduler](modules/scheduler/index.ts) | `createScheduler()` 的 schedule 接收 run、priority、group 和 maxWaitMs。每帧调用 runFrame(预算毫秒, 最低优先级)。run 返回 false 表示下一帧继续。超期任务可在预算为零时执行一步，优先级过滤仍生效。耗时任务需主动拆成同步小步，调度器不能抢占正在运行的工作。cancel(group) 和 dispose 清除队列。 |
| [virtual-list](modules/virtual-list/index.ts) | `createVirtualList` 用固定行高、列数和缓冲行维护可视区。update(总数, 偏移, 视口高度, 强制刷新) 后用 at、visibleRatio、offsetFor 查询绑定、可见比例和滚动位置。数据换序请强制刷新。异步写入前调用 binding.valid()。节点创建、定位、复原、销毁由游戏使用 Prefab 实现。 |
| [diagnostics](modules/diagnostics/index.ts) | `createDiagnostics` 仅收模块与错误码，附加上下文仅允许 page、tier、version。使用固定的非敏感标识，禁止传入玩家信息。按模块和错误码合并，默认最近 32 类，每分钟最多向可选 report 发送 10 次，本身不联网。 |
| [timing](modules/timing/index.ts) | `createStartup(now, start)` 从同一时钟的起点记录首次 mark，切后台调用 interrupt 标记样本，read 返回相对毫秒。没有引擎前时间戳时只标作场景启动耗时。 |
| [asset](modules/asset/index.ts) | `createAssets(loader, {timeoutMs,retries})` 默认单次 10 秒，0 关闭，最多额外重试 5 次，默认 0。失败后可重新获取。preload 第五参数和 warmup 第二参数可传 deadlineMs。前者在到期时返回所有未成功项，后者标记未完成任务为 timeout。引擎请求可能继续，绑定前做失效检查。 |
| [quality](modules/quality/index.ts) | pressureCooldownMs 设置内存告警后的升档冷却时间，默认 0 兼容旧行为。冷却结束后仍需五个健康窗口。onChange 第三个参数为 pressure、slow 或 recovered。resetWindow 清除连续计数，保留内存冷却。前后台切换显式重置，正常长帧计入统计。 |
| [ui](modules/ui/index.ts) | createUI 接收 timeoutMs、onFailure。加载默认 15 秒超时，单项可覆盖，0 关闭。超时拒绝 open 的 Promise 并推进队列。tags 用于跨组互斥。state 返回 queued、loading、visible、closing 或 undefined。closeAsync(key, leave) 保留互斥直到退出 Promise 结束，直接 close 或 closeGroup 强制回收。 |
| [experiments](modules/experiments/index.ts) | retryDelaysMs 最多五次，仅重试超时和请求错误。onDecision 提供来源、版本、尝试次数、缓存异常和 accepted、timeout、fetch、invalid、expired、rollback 或 conflict。createExperiment 用 stage 暂存新版本，beginRound 生效，真正使用时调用 expose，每实例每版本一次。disable 立即切回对照，恢复需更高版本。 |

### 可选的性能和运营能力

以下接口从 1.4.0 开始提供。完整接入见 [optimization.ts](examples/optimization.ts)。在游戏的 `assets/tenon-api.ts` 中按需选用下列导出。

```ts
export { createQuality, type QualityBudget, type QualityTier } from './tenon/quality/index'
export { warmup, type WarmupTask, type WarmupResult } from './tenon/warmup/index'
export { createPrefabPool } from './tenon/prefab-pool/index'
export { createPool } from './tenon/pool/index'
export { frameStats } from './tenon/metrics/index'
export { createTimings } from './tenon/timing/index'
export { createUI } from './tenon/ui/index'
export { createPages } from './tenon/pages/index'
export { createAds, type AdDiagnostic } from './tenon/ads/index'
export { createConfigSource, experimentGroup } from './tenon/experiments/index'
```

**性能分级**。用 `createQuality({ startupMs, memoryMB, onChange })` 建立场景预算。可显式指定 initial。缺少数据时以 medium 开始。启动达到 5 秒或内存不超过 2048 MB 时初始为 low，内存至少 6144 MB 且启动不超过 2 秒时为 high。每个前台采样窗口调用一次 `quality.sample(stats.read(), 60)`，随后重置帧统计。30 FPS 目标传 30。连续两个过载窗口降一档，连续五个健康窗口升一档。微信和抖音宿主支持内存告警时自动降至 low，其他入口可调用 pressure()。退出时 dispose()。预算只提供建议值，游戏按需调整特效数量、裁减缓存和启动后续任务。可用 budgets 覆盖默认值。

| 档位 | 并发 | 特效倍率 | 页面数 | 空闲池倍率 |
| --- | ---: | ---: | ---: | ---: |
| low | 1 | 0.4 | 1 | 0.25 |
| medium | 2 | 0.75 | 2 | 0.5 |
| high | 4 | 1 | 4 | 1 |

**资源预热**。轻量预载仍用 asset.preload。分帧用 `const batch = warmup(tasks, { concurrency: 2, perFrame: 2, timeoutMs: 5000, progress })`。每个任务提供唯一 key、可选 group 和 priority，以及 run(cancelled)。优先级大的先启动，同级按输入顺序执行。默认并发 3，每个绘制间隔最多启动 3 项，每项从启动起计时 10 秒。进度回调依次接收结果、已结束数和总数。`await batch.done` 按输入顺序返回 ready、failed、timeout 或 cancelled。调用 batch.cancel(group) 取消一组，省略组名取消整批。已开始的引擎加载可能继续执行，超时会释放调度名额。绑定前调用 cancelled()，失效时释放迟到的资源租用。停止绘制期间不会自动开始下一帧任务，切场景记得取消。

**对象池**。`createPool` 增加 valid、prewarm(n)、trim(keep) 和 stats()。预热目标和裁减上限按空闲数量计算，trim 不影响正在借用的对象。stats 提供创建、借出、峰值、空闲、命中、销毁统计。Prefab 池用 `createPrefabPool({ load: () => assets.acquire(path, Prefab), capacity, reset })`，等待 ready()、prewarm() 或 borrow()。归还时框架先移出父节点，reset 负责停动画、解绑监听和复原状态。先销毁池，再释放资源所有者。

**性能监控**。`frameStats(60).read()` 保留原字段及超过 34 ms 的慢帧定义。对同一实例调用 budget() 可读超目标帧数、最长连续超预算帧数及超过 50、100、200 ms 的累计次数。帧预算包含 0.5 ms 计时容差。修改目标后新建采样器。阶段计时用 `const end = timings.start('page.mount')`，在 finally 中调用 end()。同名计时可重叠，read() 按名称返回次数、总耗时、均值和最慢耗时。使用有限个固定名称，reset() 会使上一轮未完成的计时失效。

**弹窗与页面**。createUI 的 group 让不同组并行，同组按 priority 从大到小排队，同优先级先进先出。已开始的加载和显示不会被抢占。policy 为 exclusive 时，若同组已占用，本次请求直接返回 false。相同 key 仍共用同一请求。退出页面调用 closeGroup(group)，迟到的面板自动释放。原 queue 选项仍使用默认队列。pages.trim(n) 按最近使用顺序保留 n 个缓存，当前可见页被移出缓存后等到切页再销毁。

**广告和实验**。createAds 的第二参数可提供 diagnostic(event)，每次请求结束回调一次，包含 requestId、placement、status、可选 code、loadMs、showMs 和 totalMs。showMs 从调用 show 开始，包含观看和首次失败重试的展示耗时。诊断不会自动上报。正式统计请区分模拟环境，过滤错误文本中的敏感内容。发奖仍由游戏确认完播和当前领取资格。

`createConfigSource({ defaults, valid, fetch, cache })` 由游戏注入异步请求和可选的同步读写缓存。每个环境、配置键使用独立实例。refresh() 合并并发请求，默认超时 5 秒。响应为 `{ version, expiresAt, data }`，版本为递增正整数，过期时间按 Unix 毫秒计算。同版本只接受内容序列化一致且有效期不缩短的续期。失败、版本回退或数据无效时优先使用未过期缓存，再用校验通过的 defaults。返回只读 data、version 及来源 remote、cache 或 default。需要回滚时用更高版本发布已知可用配置。实验分组用 `experimentGroup(key, subject, groups)`，同一实验保持分组名称、顺序、整数权重和本地匿名标识稳定。采集曝光和发放奖励由游戏决定。

### 休闲游戏自动存档

在游戏入口导出 `createGameSave`，每个玩家和槽只保留一个实例。只在本地保存时可省略 `cloud`。完整示例见 [openProgress](examples/autosave.ts)，两端环境配置见[官方云数据库直连](examples/release.md#官方云数据库直连)。

```ts
import { createGameSave } from './tenon-api'

async function openGame() {
  const save = createGameSave({
    gameId: 'puzzle',
    defaults: { level: 1, hints: 0, sound: true },
    onError: console.warn,
  })
  await save.load()
  save.update({ sound: !save.get('sound') })
  return save
}
```

- `load()` 有本地记录时立即返回并在后台查询云端。首次无本地记录时等待一次云端读取，网络失败仍可使用默认值并报告错误。本地损坏无法恢复时抛错，不能清空重建。云端较新且本地无待办时先保存再通知 `onRestore(data)`。
- **首次已读到云档但本地保存失败时，`load()` 会拒绝。** 保留同一实例，解决存储问题后重新调用 `await save.load()`。成功前不要开始游戏、发奖或用默认值重建。示例 [openProgress](examples/autosave.ts) 在这种错误上提供 `retry()`。
- `save.get('level')` 只读一个顶层字段。原始值直接返回，数组和对象只复制选中的分支，缺失字段返回 `undefined`。需要整份独立快照时使用 `save.data`。两者都包含尚未提交的修改。
- 只保存 JSON 对象，用 `update(patch)` 浅合并。默认校验只检查顶层字段及类型。更新小对象或数组时，框架只复制补丁，未修改的背包等字段不随每次更新复制。嵌套数据和数值范围请指定 `valid`，校验器仍接收整份独立副本。根对象的 `toJSON` 仍按整档处理。可以合并的变更先在游戏中汇总，例如 `completeLevel(bonusHints)` 一次提交关卡和本关捡到的提示数。需要单独确认的奖励仍逐笔处理。
- 默认从首次修改起合并 250 毫秒，`autosaveMs: 0` 改为每次本地写入。重要奖励调用 `save.flush()` 立即保存。开启云端后有变化时默认每 60 秒同步，间隔通过 `syncIntervalMs` 调整。通关可调用 `await save.sync()`，它先写本地，再同步云端。本地模式返回 false。并发调用共用当前请求，上传期间的后续修改留给下一轮。
- 切后台先写本地并尝试上传，回前台再次核对。退出或切换账号前调用 `save.dispose()` 刷新本地并注销监听。写盘失败需处理异常后重试。进程突然终止可能丢失合并窗口内的修改。`dirty` 表示尚未写入本地，`pending` 表示尚未确认上云。已写盘的待办可在重启后重试。
- 云端已确认、但本地保存回执失败时，可能出现 `dirty === true` 且 `pending === false`。请保留实例并重试 `flush()`，避免重复结算。加载期间释放实例后，尚未完成的 `load()` 会拒绝。
- `version` 默认 1，`migrate` 按源版本逐步转换业务数据。自动存档使用独立槽，原有 `createStorage` 和分块存档不自动迁入。环境、集合、玩家或槽名改变都会切换本地副本，发布前固定这些配置。需要从本地模式升级时，先备份和读取旧槽，再按游戏规则核对云端并迁入。

### 存档升级时的读写顺序

首次保存时如果写入候选后回读抛错，或候选已核对但主档写入失败，请保留同一实例并重试写入。原实例会重新核对记录。自动存档在前台会延长连续失败后的重试间隔，成功后恢复正常。重要结算可显式重试 `flush()`，不要重复发奖。重启后如果只剩候选记录，先备份原始键值，核对候选、版本和旧键，不能自动把候选当作已提交的进度。

需要合并最高分等历史数据时先 `read()`，比较后再 `write()`。首次直接写入也会验证旧键或运行旧版本的迁移函数。验证通过后只提交本次写入的新值，不会自动合并。迁移函数和旧键解码函数应保持无副作用。

当前记录损坏时可以读取有效备份，结果标记 `recovered: true`。无法恢复、缺失迁移步骤、旧键解码失败或发现未来版本时，不要捕获错误后写入默认值。旧键只在新存档为空时读取，迁移后原键保留。

### 高频更新与缓存

- `slot.write(value)` 仍同步保存。一个存档槽由一个写入方持有，复用同一实例可减少重复解析。槽会保留最近校验过的主档和备份字符串；校验规则应保持稳定。大存档按独立更新的数据分槽，避免每帧写入。
- 可以丢弃中间状态时，用 `slot.defer(() => latestValue)` 替换待保存的取值函数，`slot.dirty` 表示有待写入状态。调用 `slot.flush()` 时才取值并同步提交。没有待办时返回 false，失败抛错并保留请求，成功的直接写入也会清除待办。提交前 `read()` 仍读持久化数据，进程退出会丢失未提交的改动。参见 [bufferedProgress](examples/release.ts) 的定时、后台与退出处理。重要结算立即保存并处理异常。
- 大存档用 `await slot.writeAsync(value)`，合并多次改动后用 `await slot.flushAsync()`。参见 [inventorySaves](examples/release.ts)。调用时同步取值并序列化，随后按帧校验、写候选、备份、更新主档，每次写完都回读。首次建档没有旧档可回退，候选和主档在同一段写完。格式和键名不变。单次序列化、校验或宿主写入仍可能耗时较长。两个方法都可在末尾传入返回 Promise 的暂停函数，默认等下一帧，帧回调不可用或停滞时用定时器。
- 等待 Promise 成功后再确认保存。每个槽同时只启动一次异步保存，重叠调用会拒绝。等待期间的 `defer` 留给下一次提交，`dirty` 只跟踪待提交的取值函数。异步刷新失败后保留待办，检查错误和已提交状态再重试。切后台可用同步 `flush()` 抢先提交待办，单独调用 `writeAsync` 不会生成待办。同步写入成功或等待时检测到记录变化，原异步任务会拒绝，调用方需处理该异常。仍须保证同一存档只有一个写入方。
- `createPages(parent, 3)` 最多缓存三个指定保留的页面，包含当前缓存页，优先淘汰最久未使用的页面。默认不限制数量，传 0 禁用缓存。`pages.evict(prefab)` 和 `pages.clearCache()` 分别清理指定或全部缓存，当前页会保留到卸载。
- `applyFrameRate(rate)` 跳过已成功应用的相同档位。回前台时用 `applyFrameRate(rate, true)` 重新通知宿主。页面和帧率示例见 [screen 与 pacing](examples/release.ts)。

### 大存档只保存修改页

背包、地图等数据可按稳定的页名拆分。必须同时生效的金币和道具变更放在同一实例、同一次提交中。每个存档只允许一个写入方。下面的例子把两个数值一起保存。

```ts
const save = createStorage(gameId).partitioned('run', {
  version: 1,
  valid: (v): v is number => Number.isSafeInteger(v),
})
save.set('coins', 900)
save.set('potion', 1)
await save.flushAsync()
const snapshot = await save.readAsync()
if (snapshot.found) console.log(snapshot.value.get('coins'))
```

- `set(name, value)` 立即序列化一页并调用 `valid(value, name)`。批量建档可用 `defer(name, supplier)` 跨帧取值，调用方应为同一批次提供不可变数据。每页最后一次操作生效，`remove(name)` 暂存删除。用稳定 ID 或固定页号，可先试每页 8–32 KiB，再根据更新频率和真机开销调整。每件物品单独存一页会放大清单开销。页、清单、临时记录均须满足宿主单键限制。
- `read()` 同步读取，`await readAsync(pause?)` 默认按帧分批。两者只读已发布的整批，返回独立的 Map。建议在加载时先调用一次 `readAsync()`，之后复用实例。复读仍会读取和校验各页，清单与已核对的页原文均未变化时省去重复计算校验值。
- 跨帧读取累计达到 131,072 个 UTF-16 码元或 128 页时，在下一页前让出执行权。旧版本读取和迁移仍按 32 页限制。可传入返回 Promise 的暂停函数。等待期间清单、临时记录或版本变化会拒绝本次读取，重新读取后再使用进度。单页解析、校验及自定义迁移函数仍同步运行。如果每页校验开销较大，请复测最长连续执行时间。
- `flush()` 同步提交，`flushAsync(pause?)` 默认按帧分批，写入新一版返回 true，无变化时返回 false。`dirty` 跟踪待办和待提交的迁移。等待期间新修改留到下一批，异步提交不可重叠，切后台可用同步提交抢先完成。
- 有待办时，若重新读取发现只剩另一代存档可恢复，读写会报 `save changed`。请停止旧实例的重试，重新开槽读取完整进度，核对业务记录后再决定如何处理旧待办。同代镜像恢复仍可继续提交。
- 两份清单轮换，页写入新键并回读验证，再发布清单。只写变化页和另一份清单还缺少的副本。常驻约两份数据，整档替换时预留约三份及元数据空间。校验值用于检测意外损坏。遇到损坏会尝试同代副本或完整旧版本，留意 `recovered` 和 `interrupted`。中断后的临时页会在下一次刷新时清理。清理失败不会撤销已发布的提交。写入报错后先重读确认，避免重复发奖。检测到其他写入方时重新开槽核对进度，不能直接重放旧修改。
- `migrate` 按源版本逐步转换整份 Map，读取后需显式刷新持久化。普通槽和分块槽使用独立键，同名不会自动导入或双写。[openPagedInventory](examples/release.ts) 演示首次导入旧档、紧凑编码及分页更新。旧客户端只看到导入时保留的旧进度，降级前需显式导出或恢复备份。云存档协议独立，不会自动同步这些页。

### 接入检查

- 场景或 Prefab 使用 `TenonView` 时，在入口保留 `export { TenonView } from './tenon/ui/index'`。全新检出缺少该组件也会报错。请根据诊断补回导出，保留原有 UUID。

- `sync` 和 `check` 会检查通过相对路径从入口具名导入或再导出的名字，包括别名。报 `Missing export` 时，核对报错行的原名、入口导出的别名和 `export type`。游戏仍需用自己的 TypeScript 配置检查参数、类型和值的用法。
- 修改游戏后运行 `npm run tenon -- check <target>` 和 `npm run tenon -- doctor <target>`，再运行 `npm run tenon -- typecheck` 和相关行为测试。项目已有类型检查脚本时也可继续用它。若 tsconfig 继承 Creator 生成的配置，首次同步后打开对应版本编辑器生成依赖，再复查。
- `'wx'` 和 `'tt'` 可用作渠道文本。宿主对象访问（包括全局对象的下标访问）仍限对应适配器。切换平台后按新目标重新同步。Node 行为测试放在 `tests/`，用 `@inchworld/tenon/testing` 加载已同步模块与伪宿主。

## 索引

| 源码 | 用途 |
| --- | --- |
| [core](modules/core/index.ts) | 事件、计时和逆序清理 |
| [platform](modules/platform/index.ts) | 构建目标与宿主能力 |
| [lifecycle](modules/lifecycle/index.ts) | 订阅前后台变化 |
| [asset](modules/asset/index.ts) | Bundle 请求合并、租用和限并发预热 preload |
| [ui](modules/ui/index.ts) | 弹窗队列、分层与 Prefab 输入遮罩 |
| [pages](modules/pages/index.ts) | createPages 挂载和缓存 Prefab，requireNode 校验节点路径和组件 |
| [audio](modules/audio/index.ts) | 音乐、可打断音效、oneShot 叠播、duck 压低背景音、广告占用 |
| [storage](modules/storage/index.ts) | 版本化 JSON、legacy 旧存档导入、rawStore 原始键值 |
| [save](modules/save/index.ts) | createGameSave，自动保存、后台刷新、离线重试和云端恢复 |
| [config](modules/config/index.ts) | 加载、校验与深度冻结 |
| [pool](modules/pool/index.ts) | 对象复用与容量管理 |
| [ads](modules/ads/index.ts) | 激励视频支持 disabled、mock 和 real，按广告位检查，支持点击即播、展示回调和冷启动重试 |
| [environment](modules/environment/index.ts) | previewBuild 区分测试数据，isPreview 额外检查宿主环境 |
| [preview](modules/preview/index.ts) | previewAd 可选测试驱动，仅 --preview 同步模拟实现 |
| [share](modules/share/index.ts) | share 分享请求与可确认结果，shareMenu 菜单注册和解绑 |
| [device](modules/device/index.ts) | deviceInfo、onWindowResize、vibrate、createHaptics 振动节流 |
| [performance](modules/performance/index.ts) | FrameRate 自动降档、交互恢复，applyFrameRate 设置引擎与宿主帧率 |
| [metrics](modules/metrics/index.ts) | frameStats 固定内存统计慢帧、P95、P99、绘制次数与纹理峰值 |
| [viewport](modules/viewport/index.ts) | bindViewport、fitSurface、fitBackdrop、pageMargins，安全区、全屏背景与长屏边距 |
| [launch](modules/launch/index.ts) | launchOptions、currentEntry、onEntry，冷启动、热启动和分享参数 |
| [sidebar](modules/sidebar/index.ts) | hasSidebar、openSidebar、fromSidebar，抖音侧边栏复访 |
| [banner](modules/banner/index.ts) | createBanner，微信原生模板或旧 Banner、抖音 Banner |
| [interstitial](modules/interstitial/index.ts) | createInterstitial，插屏与激励视频互斥 |
| [update](modules/update/index.ts) | onUpdate、applyUpdate，更新就绪后由游戏确认重启 |
| [analytics](modules/analytics/index.ts) | reportEvent、createAnalytics，按授权开关、事件映射与公共字段上报 |
| [login](modules/login/index.ts) | login 获取临时凭证，服务端换取会话 |
| [cloud](modules/cloud/index.ts) | createCloudSave，官方云数据库直连、云函数读写、版本冲突和数据校验 |
| [rank](modules/rank/index.ts) | createFriendRank，按最佳分串行上报、微信子域翻页、抖音好友榜和总榜 |
| [recording](modules/recording/index.ts) | recordGame，抖音录屏分享和微信原生对局回放按钮 |

参考 [启动](examples/start.ts)、[设置](examples/settings.ts)、[奖励](examples/reward.ts)。在游戏侧从 tenon-api 相对导入。启动入口管理应用服务，场景、回合和界面分别清理自己的资源。

按任务查看 [屏幕和平台示例](examples/release.ts) 及 [平台配置](examples/release.md)。只引入用到的接口。bridge 和 fullscreen 是自动解析的共享依赖。可用 `platform.supports` 探测接口，仍要处理拒绝、超时和账号未开通。Web 默认不模拟登录、广告、好友或云存档成功。

## 激励视频三种模式

游戏在 `assets/tenon-api.ts` 导出 `createAds` 和所需类型，例如 `export { createAds, type AdsConfig } from './tenon/ads/index'`。在游戏脚本中创建一次并复用实例。

```ts
import { createAds, type AdsConfig } from './tenon-api'

const config: AdsConfig = { mode: 'mock', units: { bonus: '', revive: '' } }
const ads = createAds(config, { showFirst: true })

// 用 ads.isSupported('bonus') 控制按钮显隐。
async function onBonusClick() {
  const result = await ads.showRewarded('bonus')
  return result.status === 'completed'
}
```

| mode | 广告位与按钮 | 点击结果 |
| --- | --- | --- |
| `disabled` | 所有位置均不可用，游戏隐藏或禁用按钮 | 返回 `unavailable`，不请求广告 |
| `mock` | 在允许的预览环境中，`units` 已声明的位置可用，ID 可以为空 | 默认直接返回 `completed`，不请求平台。正式构建或无法识别的环境返回 `unavailable` |
| `real` | 按平台填写真实 ID。空 ID、未声明的位置或缺少宿主支持时不可用 | 只有宿主明确报告完整观看才返回 `completed`。没有填充、取消或出错都不发奖 |

本地调试时先运行 `npm run tenon -- sync web --preview` 和 `npm run tenon -- check web --preview`，使用 localhost 或 127.0.0.1 打开。微信、抖音换用对应目标。可在配置中设置 `mockOutcome: 'cancelled'`、`'unavailable'` 或 `'noFill'`。最后一种保留按钮，点击才返回不可用。未声明的广告位始终不可用。

上线前切到 `real` 并配置 ID，或选择 `disabled`。省略 `--preview` 重新同步和检查。销毁时调用 `ads.dispose()`。发奖前还要核对本局资格，防止连点和切局后重复发奖。旧式 `createAds({ bonus: '广告位 ID' })` 继续可用。三种模式只控制激励视频。

## 测试驱动

使用三种模式无需额外导出 `previewAd`。原有 `previewAd` 测试驱动仍可单独注入。模拟视频和真实视频共用全屏互斥、释放和关闭判断。示例见 [initServices](examples/release.ts)。

- `--preview` 放在 sync、check、build、pack 命令末尾。预览包名带 `-preview-`，正式检查会拒绝预览清单。恢复正式构建时省略该参数。
- 用 `previewBuild` 隔离榜单和统计。仅当 `isPreview()` 为真时能拿到模拟驱动，限 Web 回环地址、微信 develop/trial、[抖音 development/preview](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/foundation/system/system-information/tt-get-env-info-sync)。无法识别时返回 undefined，createAds 会按正常配置调用宿主。纯测试场景应先检查驱动是否存在。
- 没有引入预览能力的游戏无需配置环境。游戏仍负责广告位、发奖资格、防重复与存档时机。

## 本地构建和打包

每个目标用独立干净检出，设置 CREATOR 指向 3.8.8 可执行文件。用 Creator 导出目标配置，启用 sourceMaps、关闭 debug，buildPath 设为 project://build，outputName 使用 web、wechat 或 douyin。Web 配置可以选 web-desktop 或 web-mobile。游戏 .gitignore 加上 /build/ 和 /releases/。

```sh
npm ci
npm run tenon -- build wechat config/wechat.json
npm run tenon -- pack wechat
```

build 包含 sync、Creator 构建和来源检查。选用微信好友榜或抖音启动来源时，使用此命令安装对应宿主脚本。pack 会复核提交、配置、输入和输出，再生成 `releases/<目标>-<游戏提交>-<内容摘要>.zip`，排除 .map，不上传或提审。仅检查用 `npm run tenon -- check wechat --out build/wechat`。详见仓库 [验收步骤](tests/README.md)。

### 使用已有的 Creator 构建脚本

保留游戏自己的模板和资源处理时，先按目标执行 sync 和 check。构建完成后可在 Node 24 中调用 `import { archive } from '@inchworld/tenon/tools/pack.mjs'`，将 `archive('build/web-mobile')` 返回的字节写入 ZIP。它排除源映射，拒绝私钥、私有配置和符号链接。自定义流程自行验证入口、目标和构建来源。需要完整审计时仍使用 build 和 pack。

小游戏自定义构建按入口选择脚本。微信自绘排行榜从 `@inchworld/tenon/adapters/wechat/rank/bind.js` 复制开放数据域绑定器，抖音使用 launch 时把 `@inchworld/tenon/adapters/douyin/launch/early.js` 插在 game.js 最前面一次。详见 [平台配置](examples/release.md)。
