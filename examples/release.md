# 小游戏接入速查

只复制 [release.ts](release.ts) 中任务需要的函数，在游戏中统一从 tenon-api 导入。框架不自动申请权限、发奖励、上报数据或重启游戏。宿主接口可能因为权限、基础库版本或平台配置而失败。调用处处理异常，场景退出时注销监听和释放实例。

## 界面和设备

- 在居中的全屏 Canvas 下准备内容节点。UITransform 锚点用 (0, 1)，尺寸与传入的设计宽高一致。不要让 Widget 再覆盖该节点的位置。背景用居中的同级节点。bindViewport 返回清理函数。
- `bindViewport` 在首帧、回前台和尺寸变化时立即布局。窗口与画布接连报告相同尺寸时，共用一次已安排的零延时复测，再读取最新安全区和胶囊位置。不要依赖布局回调的次数计数。
- fitSurface 将引擎左下原点安全区换算到左上原点，再与平台窗口或浏览器 CSS 安全区取交集。胶囊底部额外留 4 个逻辑像素，暂时读不到时先预留 44，再有限次重测。已另外布局的场景可传 avoidCapsule=false。cover 用于铺满背景，edgeOffset 只移动游戏指定的边缘控件。
- deviceInfo 返回宿主逻辑像素。不要将设计坐标直接传给广告或分享按钮。横竖屏变化时按新窗口重新定位。vibrate 返回是否成功。

## 启动和复访

`onForeground` 只要还有订阅者，就会向新订阅者回放最近观察到的前后台状态。最后一次解绑会移除宿主监听。小游戏首次订阅且没有历史状态时默认前台。希望跨场景跟踪可见性时，在应用入口持有订阅，退出时一起释放。

启动时订阅 onEntry。launchOptions 保留冷启动来源，currentEntry 读取最近一次前台参数。分享参数在 query。Tenon 的抖音构建在 game.js 开头监听 onShow，保存场景脚本加载前到达的事件。仅使用 Creator 面板构建会跳过这一步。

按[抖音侧边栏指南](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/Introduction-for-tech)，先用 hasSidebar 检查入口，点击后调用 openSidebar。只有最新启动参数包含 homepage 和 sidebar_card 时 fromSidebar 才成立。游戏负责入口、奖励资格和防重复。开发者工具可模拟场景 021036，真机再查冷启动和热返回。

## 广告、录屏和榜单

录屏停止超时或失败后，如果还没收到宿主的结束事件，再次使用同一录屏管理器会抛出 `busy`。请保持分享按钮不可用，等下一次用户操作再尝试。宿主一直不返回终止事件时，本次进程内该管理器可能持续不可用。

- 两端分别配置广告单元。微信默认使用 [createCustomAd](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createCustomAd.html) 原生模板，旧广告位显式传 legacy=true。抖音使用 [Banner](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/ad/banner-ad) 和 [插屏](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/ad/interstitial-ad)。Banner 可 show、hide 和 dispose。插屏返回 closed 只表示关闭，只有激励视频 completed 才进入奖励判断。全屏广告期间按需调用 audio.holdForAd，在 finally 中释放。
- 用户操作后启动 recordGame，录制 5 至 300 秒。stop 或自动结束后从 done 取 clip。用户再次点击时调用 clip.share。[抖音录屏](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/guide/open-ability/forward/video) 使用本次 videoPath。[微信回放按钮](https://developers.weixin.qq.com/minigame/dev/api/game-recorder/wx.createGameRecorderShareButton.html) 需要传 button 坐标，展示按钮后仍需用户点击，退出时调用返回值的 hide。仅保留最近一次回放，分享片段最多 60 秒。
- 同一个榜单始终传同一个 key，只提交刷新后的最佳整数分数。抖音把 key 用作 [zoneId](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/open-capacity/game-rank/setImRankData)，用 [getImRankList](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/open-capacity/game-rank/getImRankList) 展示好友榜。微信在游戏中配置 [SubContextView](https://docs.cocos.com/creator/3.8/api/zh/class/SubContextView)，等该节点可见且有尺寸后从点击事件调用 show。授权后开放数据域默认每页十人，好友数据留在子域。可传第三个参数 `{pageSize: 6, suffix: '分'}`，用 `page(1)`、`page(-1)` 翻页，关闭时调用 `hide()`。获取不到本人身份时不猜测名次。自有构建管线可在开放数据域单独复用 [bindRank](../adapters/wechat/rank/bind.js)，传入宿主、每页人数和本地绘制函数。Tenon 构建会安装 openDataContext/index.js，已有自定义开放数据域会停止构建以避免覆盖。

- 抖音展示前调用非强制登录，分区需要 3.5.0 及以上，relation 可以是 friend、all 或 default。登录期间调用 `hide()` 会取消待展示的请求。已经打开的原生榜由宿主控制翻页和关闭，此时 `hide()` 返回 false。
- 每个用户和分区使用单独实例。`submitBest` 只按本实例已成功提交的值去重。跨重启的历史最高分由游戏提供，断网后下一局仍应重试最高分。接口要求 0 到 `maxRankScore` 之间的整数。若游戏允许更高分数，可只对上报值执行 `Math.min(best, maxRankScore)`，不要修改本地存档。
- `onNewRecord(score, allowMetrics)` 和 `showFriends()` 默认共用一个单用户榜单。使用 `initServices` 时，把返回的 `board` 同时传给 `onNewRecord(score, allowMetrics, board)` 和 `showFriends(board)`。切换账号或赛季时换用对应实例，避免共用上报队列和最高分记录。
- 在启动阶段用 `shareMenu(() => card, {timeline:true})` 设置微信朋友和朋友圈菜单或抖音分享菜单，保存返回的解绑函数。抖音主动分享支持 [模板、描述和邀请](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/open-capacity/retweet/share-param)。菜单注册不代表实际分享完成。
- 激励视频按[三种模式](../README.md#激励视频三种模式)配置。没有 ID 时，在允许的预览构建中用 `initServices({ mode: 'mock', units: { hint: '' } }, false)`，点击后 `request()` 默认返回完成。正式使用时切换到 `real` 并填入对应平台 ID，关闭时用 `disabled`。用 `available()` 控制按钮。示例只在真实模式记录展示统计。
- `createAds(config,{showFirst:true})` 从点击直接尝试展示，首次 show 拒绝后加载并重试一次。用 `isSupported(placement)` 同时检查广告位与宿主，`showRewarded(placement,onShown)` 的展示通知只用于统计。

## 账号、统计和更新

login 只取一次性 code。[抖音登录](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/open-capacity/log-in/tt-login) 默认在此封装中使用 force=false，可能只返回 anonymousCode。需要账号时在用户操作后调用 login(true)。按游戏实际会话方案在服务端换取身份，不记录临时凭证，不把密钥放进客户端。

Node 服务器按游戏选用[微信换码](../adapters/wechat/login/session.cjs)或[抖音换码](../adapters/douyin/login/session.cjs)。调用 `await exchange({appid, secret}, request.body)`，第一个参数只来自服务端配置。返回的 id 和 anonymous 留在服务端，区分应用、渠道和匿名身份，再由自己的认证系统签发游戏会话。不要记录请求 URL 或把换码原始响应交给客户端。参见[微信 code2Session](https://developers.weixin.qq.com/minigame/dev/api-backend/open-api/login/auth.code2Session.html) 和[抖音小游戏 code2Session](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/server/log-in/code-2-session)。

按平台后台定义事件和字段，获得同意后再调用 reportEvent。返回 true 表示调用已发出。微信使用 [reportEvent](https://developers.weixin.qq.com/minigame/dev/api/data-analysis/wx.reportEvent.html)，抖音使用 [reportAnalytics](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/api/javascript-api/data-analysis/tt-report-analytics)。启动时订阅 onUpdate，收到 ready 并保存进度、确认重启后再调用 applyUpdate。参考 [抖音更新机制](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/framework/runtime/update-mechanism) 和 [微信小游戏官方声明](https://github.com/wechat-miniprogram/minigame-api-typings)。

## 官方云数据库直连

每次选择一种配置。直连使用 `{ mode: 'database', env, collection }`，服务端使用 `{ mode: 'server', env, service, path }`，其中 `path` 可省略。切换模式时创建新的配置对象，避免把旧模式字段带入。微信和抖音正式构建的 `createGameSave` 会在读写前拒绝混合配置。旧版没有指定 `mode` 的 `{ env, collection }` 仍可使用。

[openProgress](autosave.ts) 使用 `createGameSave` 和 `platform`，把这两个名字分别从 `./tenon/save/index` 和 `./tenon/platform/index` 导出到游戏入口。调用 `await openProgress(gameId, profile, { wechat: wechatEnv, douyin: douyinEnv })`，传入已开通的公开环境 ID。省略某端的 ID 时该端只使用本地存档。Web 和 Tenon 预览构建只使用本地副本。不要把密钥、访问令牌或管理员凭据放入客户端。

首次加载已取回云档却无法保存到本地时，示例会抛出带 `cause` 和 `retry` 的错误。让游戏停留在加载界面。存储恢复后，在重试按钮回调里调用 `await error.retry()` 取得进度，沿用原来的存档实例。重试仍可能失败，请继续处理错误。其他加载错误没有这个入口，应先核对原因和原始记录。

1. 微信按[小游戏云开发指南](https://docs.cloudbase.net/quick-start/frameworks/wechat-minigame-native)开通支持原生文档 SDK 和文档级隔离的环境，创建 `saves` 集合。按[创建者权限规则](https://docs.cloudbase.net/database/security-rules/)限制用户只能读写自己的记录。使用 `wx.cloud.database({env})`，查询条件中的 `_openid: '{openid}'` 由平台解析。若所选环境不支持此隔离方式或条件更新，使用下面的服务端模式，不能放宽为公共读写。
2. 抖音按[小游戏进度存储指南](https://developer.open-douyin.com/docs/resource/zh-CN/developer/tools/cloud/develop-guide/local-develop/douyincloud-basedon-app/mini-game-how-to-use-cloud)开通文档型云数据库，创建 `saves` 并设置“仅创建者可读写”。使用 `tt.createCloud({envID})` 获取实例，等待 `cloud.database()` 后调用 [Collection API](https://developer.open-douyin.com/docs/resource/zh-CN/developer/tools/cloud/api-reference/cloud-database/client/sdk-collection)。该端依靠集合权限隔离不同用户。
3. 同一账号在各设备使用稳定的 `profile` 和 `name`，默认分别为 `default` 和 `progress`。设备支持多账号时传入每个账号独立的非敏感标识。切换前先释放旧实例。两端身份独立，不做跨平台合并。发布前用两个真实账号检查互不可读写。

直接设置 `cloud: { mode: 'database', env, collection: 'saves' }` 即可开启。每条记录含 `slot`（游戏、档案和槽名的 JSON 数组字符串）、`revision`（正整数）和 `payload`（含格式版本和数据的 JSON 字符串）。身份和文档 ID 由平台设置。若平台允许，配置平台所有者字段与 `slot` 的联合唯一索引，勿单独将 `slot` 设为全局唯一。首次创建后回读，重复记录会停止写入并报错，需在控制台核对备份后处理。仅客户端查询和新增无法保证并发首写的唯一性。

已有记录更新时按文档 ID、槽名和旧版本进行条件写入。自动同步错误通过 `onError` 报告，可查 `save.error`。网络失败后再次同步会先读云端。两端同时修改时保留本地记录，用 `save.data` 和 `save.conflict` 展示两份数据。明确选择后再执行 `await save.resolve('local')` 或 `await save.resolve('cloud')`，不要对消耗品直接取最大值。云端未来版本、记录缺失或校验失败时先核对数据，不要重发奖励。

直连只适用于允许玩家自行修改本人进度的场景。需要可信发奖或强制执行版本规则时可传 `cloud: { mode: 'server', env, service }` 使用下方服务端路径。自行控制发送时机也可以使用低层 `createCloudSave({env, collection}, valid)`。

## 可选云存档

createCloudSave 接收当前平台的公开环境配置和数据校验函数。只用本地存档时无需部署云服务。下列示例在服务端部署，勿放进 assets。可改用已有的数据库并保留同一接口。

1. [微信云开发](https://docs.cloudbase.net/quick-start/frameworks/wechat-minigame-native) 使用 env 和云函数名 service。函数通过 [getWXContext](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram) 获取 OPENID。[抖音云](https://developer.open-douyin.com/docs/resource/zh-CN/developer/tools/cloud/api-reference/cloud-function/client) 使用 env、服务 ID service 和 path（默认 /save），只接受[可信云网关](https://developer.open-douyin.com/docs/resource/zh-CN/developer/tools/cloud/function-service/invoke-sever/login)传递的 X-TT-OPENID。关闭可绕过网关的公网入口，拒绝缺失身份的请求。
2. [服务端示例](cloud-save.cjs) 提供 MySQL 建表语句和 save 函数。pool 是服务端配置的 mysql2/promise 连接池。owner 使用服务端验证的渠道、应用和玩家标识组合。示例限制单份 JSON 到 64 KiB。根据游戏校验字段并限制写入频率。不要信任请求体中的身份和分数。
3. 读取发送 `{op:'read',key}`，空档返回 `{revision:0}`。写入发送 `{op:'write',key,revision,value}`，服务端按旧版本条件更新，成功返回 `{revision,value}`，冲突返回 `{conflict:true}`。遇到冲突或写入超时先重新读取，按游戏规则合并。本地存档和云端互不自动覆盖。

```js
// 微信云函数，cloud 已初始化，pool 只在服务器创建
exports.main = async (event) => {
  const { APPID, OPENID } = cloud.getWXContext()
  if (!APPID || !OPENID) throw Error('Unauthorized')
  return save(pool, JSON.stringify(['wechat', APPID, OPENID]), event)
}

// 抖音云受信任的 POST 路由，appId 来自服务端配置
app.post('/save', async (req, res, next) => {
  try {
    const id = req.get('X-TT-OPENID')
    if (!id || !appId) return res.sendStatus(401)
    res.json(await save(pool, JSON.stringify(['douyin', appId, id]), req.body))
  } catch (error) {
    next(error)
  }
})
```

### 页面和前后台

同一个缓存 Prefab 连续 mount 时，先清理上一次绑定，再原位复用节点。切走时用 clear，退出场景时 dispose。使用 onGameVisibility 订阅 Creator 的 EVENT_HIDE 和 EVENT_SHOW，返回值用于注销。它只接收后续事件，适合需要与引擎同步的拖拽取消和视频恢复。需要初始状态和宿主通知时用 onForeground。

榜单实例的 show('all') 和 show('friend') 可以共享上传队列。微信用户拒绝好友授权时 show 拒绝并返回消息为 denied 的错误。用 maxRankScore 限制上报值，游戏可以保留更高的本地纪录。
