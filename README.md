# Tenon

Cocos Creator 3.8 的轻量 TypeScript 基础层。Creator 3.8.8、Node 24、npm、Git。MIT。

**1.0.0-rc.1 候选版**适合在测试工程中试用。微信、抖音的真实广告、分享、好友榜和云服务仍需在授权设备上完成[真机验收](tests/README.md#k-的真机步骤)。升级已有游戏前请备份存档。

## 接入

在游戏目录安装固定标签，也可将标签替换为已审核的完整提交。

```sh
npm install @inchworld/tenon@git+https://github.com/inchworld/tenon.git#v1.0.0-rc.1
```

合并 `"tenon": "tenon"` 到 package.json 的 scripts，保留 Creator 设置。提交声明和 package-lock.json。游戏 .gitignore 追加 `/node_modules/`、`/assets/tenon/`、`/assets/tenon.meta`、`/.tenon/`，每行一项。

创建 assets/tenon-api.ts，只保留需要的具名导出。场景或 Prefab 单独引用的组件也要保留。

```ts
export { createAudio } from './tenon/audio/index'
export { createStorage } from './tenon/storage/index'
export { createAds } from './tenon/ads/index'
export type { RewardedResult } from './tenon/ads/index'
```

关闭编辑器，运行 `npm run tenon -- sync web`、`npm run tenon -- check web`，再打开 Creator。提交入口及其 Creator 生成的 .meta。目标可换成 wechat 或 douyin。升级只更改该游戏的 Git 引用、锁和必要适配。回退一起恢复它们，执行 npm ci、sync 和 check。单独评估存档降级。

把以下内容合并进游戏 AGENTS.md。游戏 CLAUDE.md 保留原文并引用 `@AGENTS.md`。

```markdown
## Tenon
- 先看 assets/tenon-api.ts。缺少入口时，在确保没有路径冲突后创建。
- 查 node_modules/@inchworld/tenon/README.md 的「按任务选模块」，只读相关模块的 index.ts 和示例。以本工程安装的提交为准。
- 自主选用已有能力。在 assets/tenon-api.ts 增删具名导出，游戏只从该文件导入 Tenon。
- 已有锁文件但缺依赖时执行 npm ci。改入口或切平台后，先运行 npm run tenon -- sync web，再运行 npm run tenon -- check web。按实际目标替换 web，预览时两条命令都追加 --preview。
- 修改游戏后执行项目类型检查（如 npm run typecheck 或本地 tsc --noEmit）和相关行为测试。check 只核对同步、边界和入口具名导入，无法验证完整类型或运行效果。
- 不直接修改 node_modules、生成目录或其元数据。游戏不调用 wx、tt。不擅自升级框架。
- 游戏规则留在游戏侧。先找现成能力，缺少专属玩法时直接在游戏实现。报告实测结果和未验证项。
```

## 按任务选模块

先查游戏的 `assets/tenon-api.ts`，只补缺少的导出。示例在仓库内从 `../modules/…/index` 导入，复制到游戏时改为相对指向 `tenon-api`。表中列出常用组合，按实际需求取舍。

| 任务 | 入口与示例 | 游戏侧要验证的行为 |
| --- | --- | --- |
| 广告复活、双倍奖励 | `ads.createAds`、`audio.createAudio`、可选 `preview.previewAd` · [rewardButton](examples/reward.ts) | 同一局复用同一对象。示例连点返回 busy，无资格返回 unavailable。只有实际调用 grant 才算发奖，切局后即使广告完成也不能发奖。 |
| 静音、音量记忆 | `audio.createAudio`、`storage.createStorage` · [settings](examples/settings.ts) | 切场景、前后台和重启后保持静音，取消静音时恢复两路音量。 |
| 老玩家存档升级 | `storage.createStorage` · [scoreSlot](examples/migrate.ts) | 覆盖首次直接写入、旧键、旧版和新用户。检查 recovered，无法恢复时保留原档并报告错误。 |
| 每日签到 | `storage.createStorage`、`config.loadConfig` · [启动](examples/start.ts) | 游戏定义可信时间、跨天规则和领取记录，重复点击不重复结算。 |
| 弹窗与资源释放 | `ui.createUI`、`asset.createAssets`、`core.createScope` · [启动](examples/start.ts) | 退出场景时清理弹窗与租用，处理尚未加载完的资源。 |
| 大厅、设置页和安全区 | `pages.createPages`、`viewport.bindViewport` · [布局](examples/release.ts) | 页面复用时解绑旧监听，检查短屏、长屏和横竖屏。 |
| 赛季最高分、好友榜 | `rank.createFriendRank`、`rank.maxRankScore` · [seasonBoard](examples/leaderboard.ts) | 每个用户和赛季各用一个实例。保留本地最高分，示例只把上报值限制到 maxRankScore。抖音可切总榜，微信只用好友榜。 |
| 低端机掉帧 | `metrics.frameStats`、`performance.FrameRate`、可选 `pool.createPool` · [pacing](examples/release.ts) | 记录慢帧，检查降档、交互恢复和资源回收。 |

例如在 `assets/tenon-api.ts` 导出 `export { createAds, type RewardedAds, type RewardedResult } from './tenon/ads/index'`，同级游戏脚本使用 `import { createAds, type RewardedAds, type RewardedResult } from './tenon-api'`。表中的模块前缀用来定位目录。

### 存档升级时的读写顺序

需要合并最高分等历史数据时先 `read()`，比较后再 `write()`。首次直接写入也会验证旧键或运行旧版本的迁移函数。验证通过后只提交本次写入的新值，不会自动合并。迁移函数和旧键解码函数应保持无副作用。

当前记录损坏时可以读取有效备份，结果标记 `recovered: true`。无法恢复、缺失迁移步骤、旧键解码失败或发现未来版本时，不要捕获错误后写入默认值。旧键只在新存档为空时读取，迁移后原键保留。

### 接入检查

- `sync` 和 `check` 会检查通过相对路径从入口具名导入或再导出的名字，包括别名。报 `Missing export` 时，核对报错行的原名、入口导出的别名和 `export type`。游戏仍需用自己的 TypeScript 配置检查参数、类型和值的用法。
- 项目已有类型检查脚本时优先用它。若已安装本地 TypeScript，可在游戏 scripts 中加 `"typecheck": "tsc --noEmit"` 并执行 `npm run typecheck`。若 tsconfig 继承 Creator 生成的配置，首次同步后打开对应版本编辑器生成依赖，再复查。
- `'wx'` 和 `'tt'` 可用作渠道文本。宿主对象访问（包括全局对象的下标访问）仍限对应适配器。切换平台后按新目标重新同步。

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
| [config](modules/config/index.ts) | 加载、校验与深度冻结 |
| [pool](modules/pool/index.ts) | 对象复用与容量管理 |
| [ads](modules/ads/index.ts) | 激励视频按位置检查，支持点击即播、展示回调和冷启动重试 |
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
| [cloud](modules/cloud/index.ts) | createCloudSave，云函数读写、版本冲突和数据校验 |
| [rank](modules/rank/index.ts) | createFriendRank，按最佳分串行上报、微信子域翻页、抖音好友榜和总榜 |
| [recording](modules/recording/index.ts) | recordGame，抖音录屏分享和微信原生对局回放按钮 |

参考 [启动](examples/start.ts)、[设置](examples/settings.ts)、[奖励](examples/reward.ts)。在游戏侧从 tenon-api 相对导入。启动入口管理应用服务，场景、回合和界面分别清理自己的资源。

按任务查看 [屏幕和平台示例](examples/release.ts) 及 [平台配置](examples/release.md)。只引入用到的接口。bridge 和 fullscreen 是自动解析的共享依赖。可用 `platform.supports` 探测接口，仍要处理拒绝、超时和账号未开通。Web 默认不模拟登录、广告、好友或云存档成功。

## 测试驱动

仅需本地验证激励视频的游戏才导出 `previewAd`。运行 `npm run tenon -- sync web --preview`，在游戏里用 `createAds({ hint: 'test' }, { driver: previewAd('cancelled') })`，可选 completed、cancelled、unavailable（入口不可用）或 noFill（入口可用，点击后暂无广告）。测试驱动仍走相同的广告互斥和关闭判断。示例见 [initServices](examples/release.ts)。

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
