# Tenon

只在 modules 实现通用能力，宿主 API 限于 adapters。跨模块通过 ../<id>/index。保留发布过的 UUID。玩法只写在 examples 和 tests。修改公开接口时一起更新示例与测试。

- Node 24 下执行 npm ci 和 npm test。
- 安装 Creator 3.8.8 后按 tests/README.md 运行 npm run creator。
- 浏览器检查统一通过 tools/test-browser.cjs 的 openBrowser()，独立上下文，finally 关闭连接。禁止直接反复启动浏览器。
