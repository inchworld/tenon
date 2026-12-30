# Tenon

只在 modules 实现通用能力，宿主 API 限于 adapters。跨模块通过 ../<id>/index。保留发布过的 UUID。玩法只写在 examples 和 tests。修改公开接口时一起更新示例与测试。

- Node 24 下执行 npm ci 和 npm test。
- 模块契约在 modules/<id>/index.ts 顶部（@summary/@limit/@example/@verify）。新增或修改模块说明时同步更新契约，执行 node tools/catalog.mjs --check，并重新生成 docs/catalog.md（node tools/catalog.mjs --markdown > docs/catalog.md）。
- 用 @keywords 提供检索词，平台限制写在 @support <目标> <模式> <说明>。每个模块在 examples/quickstart.ts 有一段以 // @module <id> 开头的最小示例。同步更新示例并运行 npm run test:tools。
- 安装 Creator 3.8.8 后按 tests/README.md 运行 npm run creator。
- 浏览器检查统一通过 tools/test-browser.cjs 的 openBrowser()，独立上下文，finally 关闭连接。禁止直接反复启动浏览器。
