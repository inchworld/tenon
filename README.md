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

参考 [启动](examples/start.ts)、[设置](examples/settings.ts)、[奖励](examples/reward.ts)。在游戏侧从 tenon-api 相对导入。启动入口管理应用服务，场景、回合和界面分别清理自己的资源。

正式构建在独立干净检出中设置 CREATOR 指向 3.8.8 可执行文件。用 Creator 导出目标配置，启用 sourceMaps、关闭 debug，buildPath 设为 project://build，outputName 使用 Tenon 目标名。运行 `node node_modules/@inchworld/tenon/tools/build.mjs wechat config/wechat.json`，再运行 `npm run tenon -- check wechat --out build/wechat`。来源不明时停止发布。详见仓库 tests/README.md。
