# 复验 Tenon

本页随 npm 包提供。下列测试脚本、回放补丁和 Creator 工程模板只在源码仓库中提供。复验框架时检出游戏 package-lock.json 中锁定的完整提交，在仓库根目录运行命令。接入游戏时按 [README](../README.md) 执行同步、检查、游戏类型检查和行为验证。

## 1.6.0 回归

`npm run test:tools`（也由 `npm test` 纳入）运行 `tests/tools.test.mjs` 和 `tests/ai-loop.test.mjs`：

- `tools.test.mjs` 检查 40 个模块的四项必填契约和生成的目录。逐个追加 `explain` 建议，检查别名、冲突、值与类型导出，并在三端验证最终入口。
- 同一组测试还覆盖三端伪宿主、预览切换、安装后的子路径、缺文件后重试、过期清单和类型错误。失败时核对 stdout 为空、stderr 含一份 JSON，并保留 `doctor` 的多项诊断和 `typecheck` 的编译输出。绕过入口和漏导出时，`doctor` 与 `check` 应给出相同的错误码。
- `ai-loop.test.mjs` 先只同步 storage 和 platform，验证没有 core 时仍读取游戏代码。然后给已导出部分类型的入口补上广告模块，执行 sync、check、doctor、typecheck 和 Node 行为测试，切换微信和预览环境后再切回 Web。
- 独立奖励任务从空入口检索激励视频和自动存档，使用返回的 `usage` 与 `examplePaste`。按 doctor 的提示补全引擎类型，记录命令数、检索与说明输出的字节数、环境修复次数。微信和抖音伪宿主直接加载游戏脚本，检查取消、连点、切局、单次发奖和重开恢复。另一份临时工程编译所有模块的最小示例。这些是可重复的自动化验收，不代表不同模型的独立成功率。
- `tools.test.mjs` 还检查中文短句、平台降级、类型导出与别名、继承配置缺失、脚本未覆盖、间接 cc 依赖、加载器目标冲突和累计时钟。时间推进测试也覆盖回调内部再次排程与同一时刻的执行顺序。

测试夹具用本机 npm 安装本地 Git 快照，`npm run test:tools` 会提供所需的 `npm_execpath`。完整测试另用 `tests/cli.test.mjs` 检查场景引用、模块循环、类型诊断、大小写和 UUID 错误的 Code 与 Fix。按下文运行 `npm run creator` 和 `npm run test:browser`，其中移动 Web 预览会解析 build、check --out 和 pack 的 JSON。微信、抖音真机验收另按 K 的步骤操作。

## 1.5.0 回归

执行 `node --test tests/runtime15.test.mjs`，覆盖资源与 bundle 悬挂、预热整体超时、内存告警冷却、调度时间预算、异步列表失效、诊断与启动、弹窗退出与迟到回调、配置回退与实验冻结。使用原有 Creator 和共享浏览器流程验证打包后的接口。

## 性能和运营模块

用 `node --test tests/optimization.test.mjs tests/diagnostics.test.mjs` 复验设备分级、内存告警、预热取消和超时、Prefab 租用、组内互斥、缓存淘汰、阶段计时、诊断异常及实验配置回退。npm test 同时检查 strict 开关。Creator Web 构建通过共享浏览器验证预热跨帧、真实 Prefab 实例复用和诊断回调。

真机上分别测试微信和抖音的内存告警及场景退出，检查降档后池中活跃节点仍有效，并记录首屏时间、P95、超预算帧数、纹理峰值和池命中率。广告请求应各有一条诊断，完播后切局不发奖，超时返回后迟到的关闭事件不应再次结算。用业务自己的配置接口检查断网、超时、过期和回滚。

## 无凭据检查

使用 Node 24、npm 和 Git，在干净检出执行 `npm ci` 和 `npm test`。Windows 和 Linux 的 CI 执行同样的命令。npm 需要能访问依赖或已有缓存。项目使用本地 TypeScript，严格检查业务与框架源码，Creator 第三方声明文件通过 skipLibCheck 隔离。

| 验收 | 复现入口与断言 |
| --- | --- |
| A、B、E | `tests/install.test.mjs` 临时创建两个 Git 快照，只在临时仓库打标签。A 按标签安装，B 按提交安装。检查各自的解析提交、实际 bin、公开类型及所有示例。三端切换后升级 A，再恢复 package.json 和锁文件并执行 npm ci。逐次检查 B 的行为和目录摘要。 |
| C、D | `tests/cli.test.mjs` 每项使用独立的临时游戏副本，覆盖共享依赖、空入口、别名、无变化时间戳、损坏的锁、循环和越界引用、缺失驱动、UUID、全新检出及已有清单中的旧 Prefab、链接、人工编辑、陌生目录及替换中断。 |
| G、H | `tests/runtime.test.mjs` 覆盖逆序清理、资源引用、100 次弹窗、30 次退出、池、静音、隔离、迁移、损坏和未来存档。逐步让候选、备份、活动记录写入及清理失败。旧客户端允许读取已提交的旧版本，禁止覆盖新版本候选。 |
| I | `tests/hosts.test.mjs` 在明确注入的 Web 替身和两个真实适配器的伪宿主上测试。完整观看仅认 isEnded 为 true。旧抖音宿主没有可确认的 destroy 时，本次进程停止接受后续请求。微信分享只报 requested。 |
| 平台和屏幕 | `tests/release.test.mjs` 对双端驱动注入伪宿主，覆盖登录、上报、更新、广告互斥、录屏、启动参数、早期复访、榜单和云存档。用模拟 SQL 连接池检查用户隔离和并发版本冲突。屏幕用纯函数和模拟事件检查非对称安全区、旋转、短暂错误尺寸、胶囊及注销。 |
| 通用能力 | `tests/integration.test.mjs` 覆盖广告重试和展示、分享解绑、事件映射、榜单串行与翻页、旧存档导入、音效预热、帧率和布局。CLI 在三端逐一编译运行预览驱动并恢复正式文件。 |
| L | `tests/session.mjs` 创建已有 Game 和 SettingsPage 的独立工程。npm test 回放实际会话补丁 `tests/session-result.patch`，再用 `tests/session-check.mjs` 检查行为。另有游戏示例 [settings.ts](../examples/settings.ts)。 |
| 任务练习 | `tests/tasks.test.mjs` 为复活、迁移和榜单分别安装本地 Git 快照，编译安装包中的示例并执行与新会话相同的行为检查。 |
| 盲测回放 | `tests/blind.test.mjs` 在不含参考答案的安装包上应用三份独立会话补丁，运行同步、编译和行为检查。 |

改模块时先跑 `npm run test:runtime`，改同步工具时跑 `npm run test:cli`。也可单独执行 `node --test tests/view-lifecycle.test.mjs tests/platform-lifecycle.test.mjs` 检查页面重入、挂载失败、资源清理、后台创建存档、旧解绑和录屏超时。完整验收仍执行 `npm test`，覆盖类型检查、真实安装与升级、独立游戏回放。

1.2.1 的存档故障回归可用 `node --test tests/partitions.test.mjs tests/large-save.test.mjs tests/save.test.mjs` 复验。覆盖恢复代次变化、中断后旧实例重试、清单和镜像回读异常、清理失败、同槽重入、云端确认落盘失败和真实修订冲突。浏览器回归还会在弹窗显示期间改变父层尺寸，分别在遮罩存在及移除后点击中心和四角，核对底层按钮收到 0 次和 5 次触摸。宿主替身验证录屏监听复用、广告异常与迟到事件，真机需另行核对同一广告实例复用时的事件归属。

可用 `node --test tests/large-save.test.mjs tests/save.test.mjs tests/audio.test.mjs tests/viewport.test.mjs` 验证候选回读异常、首次云恢复失败重试、写入期间修改、音源停止与广告占用失败、窗口布局重入和重复通知合并。Web 正式构建还会在首次候选回读时注入一次异常，重试并重新打开核对进度。云端与小游戏宿主使用替身。

存档回归还覆盖旧键与未知候选保护、分块迁移中断、同步刷新期间登记新值和混合云配置。默认校验下对含 32 KiB 未变字段的存档连续做 100 次简单更新，在刷新前检查 JSON 调用次数。自定义校验仍要验证引用隔离。

### 激励视频模式

`node --test tests/ad-modes.test.mjs tests/hosts.test.mjs tests/integration.test.mjs` 验证禁用、空 ID 模拟完成、预览环境限制、无填充、连点和切局，以及两端真实驱动在伪宿主上的完成判断。安装测试分别编译三端正式和预览代码。执行 `npm run creator` 后，`npm run test:browser` 在 Web 正式包点击无 ID 的 Reward，检查返回 unavailable。在移动 Web 预览包点两次，检查第一次完成、第二次无资格且总共发奖一次。

### 简单存档与云同步

`node --test tests/save.test.mjs tests/release.test.mjs` 检查合并写入、后台刷新、释放、坏档恢复、迁移、直连和服务端协议、离线重启、迟到的回执、并发冲突和用户隔离。平台 SDK 用替身，云环境权限仍需真机验证。安装测试编译 [autosave.ts](../examples/autosave.ts) 并检查预览禁用直连。Creator Web 正式包用实际计时器和 localStorage 验证自动保存后重开。

在两端各自的授权测试环境按[直连说明](../examples/release.md#官方云数据库直连)创建私有集合。账号 A 通关后在另一设备恢复，账号 B 使用同样的槽名不能看到或修改 A 的进度。断网修改并切后台，重启联网后检查未确认修改只上传一次。两台设备修改不同道具数时检查冲突提示和两种选择。核对重复首写、条件更新、权限拒绝、未来版本及切换账号。不要提交真机身份或密钥。

### 事件、弹窗与榜单回归

运行 `node --test --test-name-pattern="stale unsubscribe|queued popup during cleanup|cleanup cancelling|release example" tests/runtime.test.mjs tests/integration.test.mjs`。检查旧解绑函数不会移除新订阅，弹窗清理中打开或取消下一项只会启动一次加载，榜单示例串行上报、失败可重试且玩家之间互不影响。`npm run creator` 还会在各目标的最终 ZIP 中验证重复解绑。

### 性能基准

- 在两版 Creator 3.8.8 桌面 Web 正式构建上交替执行 `npm run bench:incremental -- "<对应工程的 web/build/web 目录>"`。省略目录时读取最近一次构建。可加 `--reverse` 反向排列规模，`--json` 输出统计数据。固定 1 MiB 字符串，比较 32 至 4,096 页单页变化、同值、重开和复读。另测带背包的进度更新 10 次加一次提交，以及 256 KiB 普通槽主档写入前失败后的同值重试。同步组预热 4 次、采样 21 次，跨帧组预热 1 次、采样 5 次。时间为毫秒，读取和写入量按 Store 接口传递的字符串长度统计。详见[1.3.0 与 1.2.1 同机实测](https://github.com/inchworld/tenon/blob/v1.3.0/tests/incremental-results.md)。

- `npm run bench:progress` 在 Creator Web 构建中测量 100 次进度增量与一次提交、约 1 MiB 分块存档的新开和复读。可用 `npm run bench:progress -- "<旧工程的 web/build/web 目录>"` 测试旧版，缺少的方法自动跳过。snapshot 每次读取整份快照，field 每次读一个字段，batch 汇总后只更新一次，旧版 batch 只读一次快照。+ valid 表示使用自定义校验。open 和 reuse 分别新建与复用分块槽，sliced 表示跨帧。预热 6 次，采样 31 次。peak 是最长连续执行段，time 含等待，单位毫秒。以同机交替多轮结果为准。

- Node 24 执行 `npm run bench`。使用内存存储、模拟宿主和页面。先设置 60 帧，再重复请求同一档位与音量各 600 次。依次挂载 100 个不同页面，缓存容量设为 3。预加载固定并发 3，首项等待，其他项立即完成，报告首项完成前强制 GC 后的堆增量。小幅波动或负增量是测量噪声。
- 按下文运行 `npm run creator` 后执行 `npm run bench:web`。它加载最近一次测试工程的 Web 桌面构建，使用隔离浏览器上下文与 localStorage。可用 `npm run bench:web -- "<旧工程的 web/build/web 目录>"` 对照已有构建。先核对构建来源，修改源码后需要重新构建。不要同时运行其他负载。
- 两端共用同一计时函数，预热 6 轮，记录 31 轮的中位数与 P95，单位毫秒。事件与设备信息按批次计时并换算到表中次数。背包为约 64 至 1024 KiB 的 JSON 对象数组。分别测量变更写入、相同值写入、读取，以及 64 KiB 连续 10 次立即保存与只提交末次状态的耗时。旧版没有合并接口时省略该行。
- `node --test tests/performance.test.mjs` 检查调用次数、资源释放和行为契约。耗时与堆增量用于同机比较，不设跨设备绝对阈值。小游戏宿主耗时、渲染和功耗需在真机复测。
- `node --test tests/large-save.test.mjs` 检查 1 MiB 快照、逐步写入与回读、中断恢复、迁移、并发冲突、待办更新和三端调度。Web 构建的默认跨帧保存由 `npm run test:browser` 复验。
- 构建后运行 `npm run bench:save`，也可追加 `-- "<旧工程的 web/build/web 目录>"`。使用约 1 MiB 背包，分别测首次建档、复用槽更新、重开槽更新。旧版没有异步接口时只测同步。每组预热 6 次，再测 31 次。跨帧路径传入带计时的动画帧回调。`peak` 是每次保存最长的连续执行时间，`overBudget` 统计其超过 16.67 ms 的次数，`gap` 是保存期间最大的相邻帧回调间隔，`elapsed` 是到提交完成的总耗时，含等待。50 和 95 表示中位数和 P95，单位毫秒。帧间隔受浏览器刷新率与其他任务影响。

运行 `node --test tests/partitions.test.mjs` 检查独立副本、增量读写、跨页提交、中断、清理、迁移与三端导入。构建后运行 `npm run bench:parts`，追加 `-- "<旧工程的 web/build/web 目录>"` 可测旧版整档。使用同一批背包数据，分别测首次建档、单页更新、分散更新、全量更新和重读。比较不同页长与紧凑编码，计时包含取值和编码。每组预热 6 次后测 31 次。最大连续耗时与端到端时间均为毫秒，写入量统计传给存储的 ASCII 值，含清单和临时记录。

### UUID 基准

`tests/uuids.json` 保存提交 `9c03098` 中 119 个受管 .meta 文件的路径和 UUID，以及后续新增的资源。测试直接读取基准，浅克隆也能复验。发布新资源时追加新路径和 UUID，旧项保持不变。失败时从原提交恢复元数据，不能用当前输出重新生成基准来消除失败。三端驱动共享 UUID，分别按源码路径比对。

### 独立任务

在源码仓库执行以下命令之一。每次创建一个临时的最小 TypeScript 游戏工程，输出目录和任务描述。将该目录作为新会话的工作区，只给出任务描述。保留同级的 source 仓库供 npm 重装。盲测快照在第一次 Git 提交前排除下表三个示例及题目验收说明。正常安装和参考解测试仍包含这些示例。

临时游戏中用 `npm run typecheck` 检查类型。做 Node 行为自测时先执行 `npm run compile:task`，在 CommonJS 测试中用 `require('./build/task/Task.js')` 加载编译结果，避免直接执行 TS 时无法解析无扩展名导入。每次改动后重新编译。

| 创建命令 | 自动验收 |
| --- | --- |
| `npm run task -- revive` | Web，模拟取消、暂无广告、连点、切局、资格撤销和成功后再次点击。参考 [reward.ts](../examples/reward.ts)。 |
| `npm run task -- migrate` | Web，检查旧键导入、零分、读取 v1 后写入 v2、重复读取、损坏及未来存档。参考 [migrate.ts](../examples/migrate.ts)。 |
| `npm run task -- rank` | 抖音，使用伪宿主检查断网上报、恢复重试、并发去重、切榜与赛季隔离。参考 [leaderboard.ts](../examples/leaderboard.ts)。 |

完成后在源码仓库执行 `npm run task -- revive "<游戏目录>"`，将 revive 换成相应任务名。验收先运行目标 check，再编译并在独立 Node 进程执行游戏代码，不会代为同步。只运行自己信任的工程。`npm test` 会检查所有参考解。自动检查不代表新会话已完成盲测。

### 首轮独立盲测记录

Windows、Node 24.14.1，三个游戏使用同一份本地测试快照 `1163aa85cf1f57271d238a8258a9c2df22d5a2c5`。各会话没有继承其他会话的对话，能查阅各自安装包的源码、接入说明和其他示例。三份原始提交在首次外部验收时均通过，随后也通过了补充检查。原始改动保存在源码仓库 `tests/blind/` 下。

| 任务 | 模型与补丁 | 实际观察与改进 |
| --- | --- | --- |
| 广告复活 | GPT-6.2 Sol · `revive.patch` | 会话自行处理 Node 的 TS 导入解析。练习工程现提供编译命令。示例补齐 busy 和 unavailable，按资格与回合对象防止重复发奖。 |
| 存档迁移 | GPT-6.2 Sol · `migrate.patch` | 会话用写前预读保护旧档。复现了旧版直接写入跳过解码的问题后，将校验移入存档模块。回放保留原补丁中的预读。 |
| 抖音赛季榜 | GPT-6 Sol · `rank.patch` | 会话仅对上报值限幅。示例采用同一策略，新增超限去重和登录期间取消展示的断言。 |

回放检验当前库对历史提交的兼容性。每题只运行了一个模型，行为检查使用广告、存储和抖音宿主替身。真机步骤见下文。

### 设置页回放

单独复跑 L 用 `npm run session -- --replay`。重新做盲测用 `npm run session`，在输出的 anonymous 目录启动全新 AI 会话，仅给下面一段话。检查新增导出、同步、类型编译、重启、切场景、前后台和广告。这个工程没有预设可视场景，在 Creator 使用回放结果时把 Toggle 绑定到 muteToggle，勾选事件连到 onMuteToggleChanged。初始音乐 0.7、音效 0.35。

> 给设置页加一个静音开关。关闭声音后，切换场景、播放广告或切到后台再回来都保持静音。重新启动游戏后记住上次选择。重新打开声音时，恢复玩家原来的音量。

## F、J 和可交互设置页

本机安装 Creator 3.8.8 和 Chrome，关闭测试工程。PowerShell 执行以下命令。

```powershell
$env:CREATOR = 'C:\ProgramData\cocos\editors\Creator\3.8.8\CocosCreator.exe'
npm run creator
npm run test:browser
```

`tests/creator.mjs` 在系统临时目录用本机 empty-2d 模板、引擎的空场景与 Widget 构造两个场景和带 TenonView 的旧 Prefab。首次导入后提交入口元数据，升级包，三个目标从同一游戏提交各自克隆。每种目标从最终 ZIP 加载 Creator 生成的 core，验证事件派发与逆序解绑，防止编译器将 Set 展开成单项数组。另用独立检出构建 web-mobile 预览，验证正式 pack 拒绝预览记录，再校验预览 ZIP。每个工作区有自己的缓存、依赖、构建输出和 .tenon 记录。临时目录路径写入本机 .creator-test，便于查看和手工复测。Web 预览使用本地构建页面和共享浏览器。并发、串行复用检查比较进程 PID 与 localStorage。全程不连接日常浏览器。

`tests/creator/Probe.ts` 首次启动自动从 First 切到 Second，输出 TENON_READY 与组件有效性。等 Second 出现后点 Sound ON、Reward、Next scene，再刷新。保持 Sound OFF，点开后两路恢复为 0.6 和 0.4。Web 无真实广告位，Reward 返回 unavailable。测试音源用程序生成的单频测试音。浏览器首次播放可能需要手势。

`tests/creator/` 中的三份配置取自 3.8.8 实际构建日志导出的任务参数，替换示例名、输出目录和测试 appid，注入场景列表。正式游戏从该补丁版本构建面板导出自己的配置。仅接受可核对的干净构建和匹配的内置启动脚本。不要改写已生成的项目模板、分包或 SDK。每个目标在独立的干净游戏检出中运行。以下为微信示例。

```sh
npm ci
npm run tenon -- build wechat config/wechat.json
npm run tenon -- check wechat --out build/wechat
npm run tenon -- pack wechat
```

抖音把 wechat 换成 douyin。构建命令按同一目标执行 sync、Creator 和记录，控制台见 .tenon/creator.log。核对 .tenon/build-目标.json 的游戏提交、Tenon 提交、配置、全量输入输出摘要、压缩脚本来源和引擎通用字符串。测试在分包中加入另一端 SDK，再验证失败，移除后复检。缺少来源、陌生插件、未验证的启动脚本或额外模板会阻止放行。升级引擎需要重新审阅模板和映射。审计信任本机 Creator、内置构建钩子和本地记录。源码映射只留在受控构建环境，检查不会自动上传或发行。

同步冲突时先备份用户文件，按诊断恢复受管文件和原清单，再执行 sync。中断后同一命令自动恢复，部分输出留在 .tenon/txn-* 以便找回。不要重建 UUID 或只删除清单。需要降级时恢复游戏适配、依赖和锁，保留存档备份，高版本记录用兼容版本读取。

构建测试会解开三个 ZIP，核对启动入口，确认排除了 .map。微信的开放数据域脚本和抖音的提前监听脚本必须与已安装包中对应适配器的源码一致，选择相应模块后才会安装。混入另一端的分包后 check 和 pack 都必须拒绝。浏览器依次切到 375×812、844×390 和 768×1024，验证 750×1334 的内容完整落入安全区。

## K 的真机步骤

仅在有授权的测试游戏中进行。分别在两份独立工程的目标配置填入测试 appid，在 assets/units.ts 为 bonus 指定对应渠道的真实激励视频单元。使用平台开发者工具在授权设备预览。禁止把密钥或发布令牌放入客户端。

1. 记录设备、系统、宿主、基础库、游戏提交、Tenon 提交和测试时间。确认启动后两次 TENON_READY，旧 Prefab 可交互。
2. 打开声音并触发手势，确认测试音。静音后切场景、切后台、重启、点击 Reward，保持静音。再次开启确认原始音量恢复。
3. 分别完整观看、提前关闭、连点、切局后迟到、无填充。完整观看仅当前局显示一次 Granted once。额外验证抖音第二广告位切换和销毁失败分支。
4. 点击 Share，检查宿主实际面板、取消与可确认回调。回前台不能触发成功。分平台记录实际结果，缺少测试资格时保持受阻。
5. 将[平台示例](../examples/release.md)接到测试游戏的真实入口。检查异形屏、横竖屏、前后台恢复、振动和广告避让。验证 Banner 显隐、插屏关闭、更新提示和保存后重启。到统计后台核对测试事件。
6. 验证分享 query、抖音侧边栏冷启动和热返回、录屏分享、微信回放按钮、好友授权同意和拒绝、双账号榜单。用真实云环境检查登录换取会话、双账号隔离和双设备同时写档。保存脱敏结果，禁止提交密钥、凭证或好友数据。

接口依据见 [Creator 命令行构建](https://docs.cocos.com/creator/3.8/manual/zh/editor/publish/publish-in-command-line.html)、[微信激励视频](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createRewardedVideoAd.html)、[微信分享](https://developers.weixin.qq.com/minigame/dev/api/share/wx.shareAppMessage.html)、[抖音激励视频](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/ad/incentive-ads)、[销毁与切换广告位](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/ads/rewarded-video-ad/rewarded-video-ad-destroy) 和 [抖音分享](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/forward/logic)。

## 平台扩展验收记录

Windows、Node 24.14.1、npm 11.11.0、Creator 3.8.8。

- npm ci、npm test 通过，37 项检查无跳过。独立游戏回放通过。切换目标按路径核对 .meta 内容，允许不同驱动以不同顺序发现共享依赖。单独引入 viewport 和 sidebar 均只生成所需模块。
- npm run creator 通过。升级后测试游戏快照 e92b0e936d88af2b124c0a8fc86b8686b138f8b6，Tenon 测试快照 966fc03936446d0f66af71b6ea718fe888c3268b。Web、微信、抖音分别核对构建目录下的 64、71、66 个文件及目录。两个小游戏目标都拒绝了混入另一平台的分包。解压后分别有 33、38、35 个文件，未包含 .map 或服务端换码代码。测试工程使用占位 AppID 和空广告位。
- npm run test:browser 通过。共享浏览器隔离、场景切换、旧 Prefab、静音、重启和三种窗口尺寸均通过。
- 平台回调、服务器换码、SQL 连接池和开放数据域使用替身测试。没有部署云服务、登录真实账号或执行 K 的真机检查。平台审核、投放和数据到账仍需对应游戏复验。

## 早期验收记录（扩展前）

Windows、Node 24.12.0、npm 11.6.2、Git 2.49.0、Creator 3.8.8。临时仓库的提交仅标识本次运行，每次重跑会变化。

| 验收 | 结果 | 证据 |
| --- | --- | --- |
| A、B、C、D、E | 通过 | 干净克隆 npm ci 与 npm test。快照 9499bcf2975212b3f8114d565c30b48c124f2738、dbc920cb1b5745e96c2ee45049b02b3bbf302047。四次目标编译、升级、回退与故障恢复通过。 |
| F | 通过 | npm run creator 首次导入和升级后 Web 构建预览。First、Second、First 三次均加载 TenonView，旧 Prefab 摘要一致。npm run test:browser 验证共享 PID、隔离及开关。 |
| G、H、I | 通过 | 总检查 18 项全过，零跳过。生命周期、事件、存档和广告契约使用可控时钟、存储和伪宿主。 |
| J | 通过 | 游戏提交 5f28acfdc7b5257aafd4ab426c1e5d458ba7b905，框架快照 190ef93156a816b5475c372b286d810bdd8c0075。三个独立检出分别核对 Web 63、微信 68、抖音 65 个文件及目录。两端混入另一端分包均失败，移除后复检通过。 |
| K | 受阻 | 无已授权的双端真机、测试游戏与广告单元。未上传、未验证真实投放和分享。 |
| L | 通过 | 独立 Codex 会话只收到指定任务，修改 Game、SettingsPage 和入口。npm test 的额外回放验证静音、重启、广告、前后台和两路音量。 |

尚未完整验收。正式发布前需完成 K。Linux 由 CI 复验。
