# Web 工程与发布

[开发说明入口](../DEVELOPMENT.md) · [部署](../../clients/web/DEPLOYMENT.md) · [Web 设计](../design/WEB.md) · [插件协议](../SOURCE_API.md)

## 构建与目录

Web 位于 `clients/web`，使用独立 pnpm workspace。从仓库根目录构建需要 Node.js 24.22.3+（24.x）、pnpm 10.33.2、Rust 与对应目标的 C 编译工具链。容器构建在独立的目标架构阶段编译 Rust。

```sh
pnpm --dir clients/web install --frozen-lockfile
pnpm --dir clients/web verify:structure
pnpm --dir clients/web typecheck
pnpm --dir clients/web build
pnpm --dir clients/web --filter @hentai-park/browser-worker exec playwright install chromium
pnpm --dir clients/web start
pnpm --dir clients/web dev
```

Linux 原生运行还需 Playwright 系统库，可使用 `playwright install --with-deps chromium`。Dockerfile 已安装匹配锁文件的 Chromium 和系统库，不需要宿主机安装浏览器。镜像目前包含构建工具与完整依赖树。

`assets/sources/*.js`、`assets/runtime/park_runtime.js` 是唯一人工维护来源。`build` 生成被忽略的 `clients/web/assets` 副本、polyfill、应用版本和兼容索引，使用真实 SourceHost/QuickJS inspect 计算 manifest 与 SHA-256。插件声明和共享 SDK 原样使用；版本读取根 `pubspec.yaml`。`sources:index` 也重新复制共享资产。启动、开发与 Windows 启动器在产物缺失或共享资产变化时重建，普通 Web 源码修改后执行 `build`。

运行路径从脚本位置确定，`.env` 固定读取 `clients/web/.env`，相对 `DATA_DIR` 和 `DOWNLOAD_DIR` 相对 `clients/web` 解释。默认数据位于 `clients/web/data`。启动器保留项目路径隔离的互斥、Windows Job Object 子进程回收、关闭通知及浏览器自动打开。

构建将工作区锁文件对应的 `park-daemon` 放入 `apps/api/dist/`。实例启动时通过标准输入管道管理子进程寿命，读取它实际绑定的回环端口，每次启动单独生成内部 Bearer 凭据。浏览器继续使用原来同源的会话、CSRF 和 URL。离线内容、文件 Range、酒馆文本版本和历史写入经该通道传输。历史命令在同一 SQLite 事务检查版本，提交进度、实例事件、SSE 修订和幂等回执。离线文件由任务 ID 的 SHA-256 目录及文件资源序号定位。旧客户端草稿保留在相同 origin 的 IndexedDB。

纵向漫画阅读器在上方图片解码改变排版时，会把保存页重新对齐到视口。翻页控件直接写入所选页，滚轮、触摸、键盘或滚动条产生的正文滚动按实际可见页写入。在线章节和离线下载共用这套定位逻辑。

所有测试、夹具、截图和验收产物仅放根 `test/`，不纳入 Git。根 `/test/` 规则与 Web 依赖、产物、数据忽略规则必须保留。

存储页按数据所有者清理。首页卡片使用当前浏览器的 IndexedDB，清理封面会删除应用的具名封面缓存，并刷新后续封面请求的 URL。浏览器管理其 HTTP 缓存的实际回收时间。Service Worker 激活时只淘汰旧版应用外壳缓存。单站 Cookie 操作由 API 撤销该站在用的会话，再由插件宿主串行更新对应站点的 Cookie 分区。

发现首页和分区页共享同一站点的推荐列表。站点栏首次进入视口时才打开对应的 IndexedDB 记录。横向滚动时，先保留链接、标题和操作入口，封面进入可视区域后再请求图片。站点栏的最后一个使用者明确收起或隐藏它时，取消未完成的读取。仅切换路由时保留可复用的请求。

点击刷新推荐时，`refreshBrowseSessions` 把当前筛选范围内的推荐缓存标为过期。已展开且已激活的列表使用原来的 `/works` 请求分别更新，最多四个并行。其他列表下次展开并进入视口时读取新数据。普通网络故障保留旧列表与重试入口。认证失败、拒绝访问和内容不存在时丢弃对应列表及其持久缓存。全站推荐接口仍供独立的站点测速等功能使用。浏览器内保留至多 128 份推荐缓存，仅在超限时遍历记录并按写入时间淘汰。

`app/lazy-view.tsx` 复用同一模块的加载请求。网络中断时在当前内容区显示重试，保留导航和其他已挂载页面的草稿。若部署后的旧模块地址失效，可选择刷新页面来获取新版入口。

## 首屏、数据同步与缓存

首次获取 `GET /api/v1/settings` 会返回设置版本和可选的 `eventSequence`。后者是读取设置之前的全局事件序号，连接 SSE 时写入 `Last-Event-ID`，序号 0 也有效。缺失或过期的游标触发完整同步。设置写入按会话串行校验版本，本地暂存的界面选项与已确认的隐私设置分开。旧会话结束时取消排队中的设置请求。初次连接时校验会话和设置的响应结构。设置读取失败后重新联网，即便会话标识相同，也会重新读取设置。恢复连接仅重试读取，登录和年龄确认仍由用户明确提交。

`POST /api/v1/session/activity` 返回锁状态、认证状态和与会话查询相同的公开标识。旧服务器缺少标识时前台保留二次会话检查。锁定期间停止事件读取，解锁后先重新读取隐私设置，再恢复事件连接。换号、锁定、离线和备份恢复需要分别验证。

| 调用 | 读取范围 | 刷新条件 |
| --- | --- | --- |
| `GET /api/v1/history?uniqueWorks=true` | 按作品取最新历史，时间相同时选较大的行号。首页只取首屏所需页 | 进度、作品或相关偏好变化 |
| `GET /api/v1/history?view=library` | 按来源与作品汇总最后阅读时间、是否仍有未读章节。允许分类筛选，与 `resume`、`uniqueWorks` 互斥 | 收藏按阅读时间排序或筛选未读时使用 |
| `GET /api/v1/downloads?view=summary` | 按来源与作品返回是否有已完成任务及未完成且未取消的任务数 | 导航和收藏筛选使用。下载管理仍请求完整任务 |

两种 `view` 查询均保留分页。旧服务器忽略参数时，前端可从逐条记录计算相同结果。仅有进度变化时保留全局收藏与下载摘要，仅有显示偏好变化时保留已加载的数据列表。筛选可见性、无痕模式与封面模糊仍由已确认的设置控制。

漫画纵向滚动使用有序布局查找可见页，遇到重排会重新对齐锚点。翻页模式只挂载当前及相邻页组。小说定位使用段落范围查找。媒体进度拖动和阅读进度拖动分别测试释放、取消、键盘操作及切换内容后的状态复位。

媒体授权按会话和来源隔离，重复请求复用有效授权与进行中的工作。验证目标、连接时的地址校验、重定向逐跳限制和 Cookie 分区仍生效。读取在队列中等待或传输时均可取消。收到限流、明确等待时间或人工验证提示时停止自动请求，返回可识别的错误。重现网络问题使用本地合成响应，分别记录原始请求数、实际回源数、峰值并发和取消后新请求的等待时间。

## 发布流水线

从默认分支手动运行 `web-release.yml`。镜像版本取自 `clients/web/package.json`，与原生客户端独立。工作流先执行 Web 检查并构建 linux/amd64 镜像；启用发布后构建 linux/amd64 与 linux/arm64，并推送到 Docker Hub。可用架构以对应标签的镜像清单为准。

构建任务仅需仓库读取权限。发布任务在 `release` 环境中读取 `DOCKERHUB_USERNAME` 和 `DOCKERHUB_TOKEN`，目标镜像由仓库变量 `DOCKERHUB_IMAGE` 指定。稳定版发布版本号和 `latest` 标签，每个构建附源码提交标签；固定部署产物使用镜像 digest。

## 工程文档

[架构](WEB_ARCHITECTURE.md) · [API](WEB_API.md) · [数据](WEB_DATA.md) · [插件宿主](WEB_PLUGIN_HOST.md) · [浏览器行为](WEB_NATIVE_BEHAVIOR.md) · [功能](WEB_FEATURES.md) · [验证方法](ACCEPTANCE.md)
