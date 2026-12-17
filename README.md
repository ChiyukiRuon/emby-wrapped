# Emby Wrapped

基于 Emby Playback Reporting 播放记录生成年度观影报告。用户可以回顾自己的观影经历，服务器管理员还可以查看全服年度趋势、热门作品和播放高峰。

主部署方式为 **Emby 插件 + 可下载的年度前端资源包**。服务器安装一次插件，管理员可以从 GitHub Releases 下载或手动导入年度 ZIP，预览并发布报告。兼容的年度包可以随时切换或回滚，用户仍在原来的地址查看报告。

## 快速安装

1. 将 `Emby.Wrapped.dll` 放入 Emby Server 的插件目录，确认已安装 Playback Reporting，然后重启 Emby。
2. 用管理员账号打开 Emby 后台的「插件 → Emby Wrapped」，选择统计年份。
3. 在「年度资源包」中填写 GitHub 仓库和版本下载资源包，或导入同一发布者签名的 ZIP。
4. 在「生成与发布」中生成草稿，分别预览个人和服务器报告。可立即发布，也可为最新年度指定发布时间。
5. 在「首页横幅」中选择是否在 Emby Web 首页展示个人报告入口。发布当年报告后默认展示 7 天。安装目录只读时，请按[首页横幅接入说明](docs/setup.md#首页横幅)引入脚本。

以 2026 年为例，个人报告地址为 `/wrapper/2026`，服务器报告地址为 `/wrapper/2026/server`。普通用户打开服务器报告会跳转至同年的个人报告。页面会尝试复用同源 Emby Web 登录，无法复用时提示登录。

## 从源码构建

开发机需要 .NET 8 SDK、Node.js 24.11+ 和 pnpm 9.9。Emby 服务器无需单独部署 Node.js 或 Docker 服务。

```sh
pnpm install --frozen-lockfile
pnpm build:release
```

产物在 `artifacts/plugin/Emby.Wrapped.dll` 和 `artifacts/emby-wrapped-年份-版本.zip`。2024、2025、2026 分别打包，当前沿用同一主题。首次本机构建会生成 `.wrapped-keys/private.pem`，请单独保管和备份私钥。

详见[插件安装、年度包发布与快照迁移](docs/setup.md)、[统计口径与开发计划](docs/development-plan.md)和[旧版 Web 预览](docs/web-preview.md)。插件已在本地 Docker 的 Emby 4.10.2.0 上验证，实际部署时仍需核对媒体库关联、封面和反向代理。
