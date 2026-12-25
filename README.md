# Tenon

Cocos Creator 3.8 的轻量 TypeScript 基础层。Creator 3.8.8、Node 24、npm、Git。MIT。

## 接入

在游戏目录执行 `npm install @inchworld/tenon@git+https://github.com/inchworld/tenon.git#<完整提交或固定标签>`，将占位符替换为已审核版本。合并 `"tenon": "tenon"` 到 package.json 的 scripts，保留 Creator 设置。提交声明和 package-lock.json。游戏 .gitignore 追加 `/node_modules/`、`/assets/tenon/`、`/assets/tenon.meta`、`/.tenon/`，每行一项。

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
- 查 node_modules/@inchworld/tenon/README.md，按任务只读相关模块的 index.ts 和用例。以本工程安装的提交为准。
- 自主选用已有能力。在 assets/tenon-api.ts 增删具名导出，游戏只从该文件导入 Tenon。
- 已有锁文件但缺依赖时执行 npm ci。改入口或切平台后，先运行 npm run tenon -- sync web，再运行 npm run tenon -- check web，并验证改动。按实际目标替换 web。
- 不直接修改 node_modules、生成目录或其元数据。游戏不调用 wx、tt。不擅自升级框架。
- 游戏规则留在游戏侧。先找现成能力，缺少专属玩法时直接在游戏实现。报告实测结果和未验证项。
```

## 索引

| 源码 | 用途 |
| --- | --- |
| [core](modules/core/index.ts) | 事件、计时和逆序清理 |
| [platform](modules/platform/index.ts) | 构建目标与宿主能力 |
| [lifecycle](modules/lifecycle/index.ts) | 订阅前后台变化 |
| [asset](modules/asset/index.ts) | Bundle 请求合并与资源租用 |
| [ui](modules/ui/index.ts) | 弹窗队列、分层与 Prefab 输入遮罩 |
| [audio](modules/audio/index.ts) | 音乐、音效、暂停和广告占用 |
| [storage](modules/storage/index.ts) | 游戏隔离的版本化 JSON 存档 |
| [config](modules/config/index.ts) | 加载、校验与深度冻结 |
| [pool](modules/pool/index.ts) | 对象复用与容量管理 |
| [ads](modules/ads/index.ts) | 单次激励视频，广告位由游戏按目标传入 |
| [share](modules/share/index.ts) | 分享请求与可确认结果 |
| [device](modules/device/index.ts) | deviceInfo、onWindowResize、vibrate，系统、窗口、安全区和振动 |
| [viewport](modules/viewport/index.ts) | bindViewport、fitSurface、edgeOffset，按设计尺寸缩放、避让胶囊和处理长屏 |
| [launch](modules/launch/index.ts) | launchOptions、currentEntry、onEntry，冷启动、热启动和分享参数 |
| [sidebar](modules/sidebar/index.ts) | hasSidebar、openSidebar、fromSidebar，抖音侧边栏复访 |
| [banner](modules/banner/index.ts) | createBanner，微信原生模板或旧 Banner、抖音 Banner |
| [interstitial](modules/interstitial/index.ts) | createInterstitial，插屏与激励视频互斥 |
| [update](modules/update/index.ts) | onUpdate、applyUpdate，更新就绪后由游戏确认重启 |
| [analytics](modules/analytics/index.ts) | reportEvent，按游戏授权和平台事件配置上报 |
| [login](modules/login/index.ts) | login 获取临时凭证，服务端换取会话 |
| [cloud](modules/cloud/index.ts) | createCloudSave，云函数读写、版本冲突和数据校验 |
| [rank](modules/rank/index.ts) | createFriendRank，微信开放数据域、抖音好友榜 |
| [recording](modules/recording/index.ts) | recordGame，抖音录屏分享和微信原生对局回放按钮 |

参考 [启动](examples/start.ts)、[设置](examples/settings.ts)、[奖励](examples/reward.ts)。在游戏侧从 tenon-api 相对导入。启动入口管理应用服务，场景、回合和界面分别清理自己的资源。

按任务查看 [屏幕和平台示例](examples/release.ts) 及 [平台配置](examples/release.md)。只引入用到的接口。bridge 和 fullscreen 是自动解析的共享依赖。可用 `platform.supports` 探测接口，仍要处理拒绝、超时和账号未开通。Web 不模拟登录、广告、好友或云存档成功。

## 本地构建和打包

每个目标用独立干净检出，设置 CREATOR 指向 3.8.8 可执行文件。用 Creator 导出目标配置，启用 sourceMaps、关闭 debug，buildPath 设为 project://build，outputName 使用 web、wechat 或 douyin。游戏 .gitignore 加上 /build/ 和 /releases/。

```sh
npm ci
npm run tenon -- build wechat config/wechat.json
npm run tenon -- pack wechat
```

build 包含 sync、Creator 构建和来源检查。选用微信好友榜或抖音启动来源时，使用此命令安装对应宿主脚本。pack 会复核提交、配置、输入和输出，再生成 `releases/<目标>-<游戏提交>-<内容摘要>.zip`，排除 .map，不上传或提审。仅检查用 `npm run tenon -- check wechat --out build/wechat`。详见仓库 [验收步骤](tests/README.md)。
