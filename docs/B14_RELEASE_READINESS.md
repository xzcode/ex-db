# B14 发布前维护与默认模式修复

日期：2026-12-17（Asia/Kuala_Lumpur）。开发候选仍为 1.2.6。

本批承接 B14 的原生数据库扩展，处理已记录的依赖问题和实际对象树缺陷。
累计交付在 [PR #29](https://github.com/xzcode/ex-db/pull/29)，最终提交对应的 CI、
三平台候选包和检查结果以 PR 的最新记录为准；本批不等于正式版本发布。

## MongoDB 驱动迁移

MongoDB Node.js 驱动由 6.22.0 升级并固定为 7.10.1，BSON 和连接字符串解析器使用其配套版本。
主要处理 SRV 目标域名校验、认证及错误脱敏修复，并保留原有 BSON 精度、代理路线和写入行为。

- 驱动最低支持 MongoDB Server 4.4；真实服务器 CI 覆盖 7 / 8，不把最低版本声明当成逐版本验收。
- 保留 raw BSON、`promoteValues:false` / `promoteLongs:false` 到 Canonical EJSON 的链路，
  不先把 Int64 或 Decimal128 转成 JavaScript Number。
- 新版驱动不再执行 `timeoutMS` / `timeoutMode`。认证 ping 和可选集合统计改用明确的
  AbortSignal deadline 与 `maxTimeMS`，连接、选服、池等待和 socket 阶段超时继续生效。
- 主查询保留既有取消与操作预算；长传输保留用户取消和阶段超时，没有新增整个任务的固定时限。
- 保存、编辑和导入的 URI 均拒绝新增的 SRV 域名覆盖参数，继续使用默认目标域名验证。
- 非法 SRV 响应和新版超时映射到固定诊断，不把 URI、密码或原始驱动错误内容返回界面。
- 最低服务器版本与 TLS/SRV 提示同步到现有语言目录。

项目未使用此次移除的 cursor stream transform、数字 ObjectId 构造参数、
`FindOptions<T>` 或 `ClientSession.transaction`。MONGODB-AWS 有独立的 SDK 与凭据格式变更；
本批没有新增或宣称该认证方式已验证。

官方依据：

- [MongoDB 驱动迁移指南](https://www.mongodb.com/docs/drivers/node/current/reference/upgrade/)
- [MongoDB 7.8：SRV 与 timeoutMS 变更](https://github.com/mongodb/node-mongodb-native/releases/tag/v7.8.0)
- [MongoDB 7.10.1](https://github.com/mongodb/node-mongodb-native/releases/tag/v7.10.1)

## 依赖维护

保留 ExcelJS 4.4.0，修复其传递依赖；不采用审计工具建议的旧版 ExcelJS 降级。
所有版本通过正常 npm 解析生成锁文件，并核对实际依赖树，没有手改包的版本元数据。

| 覆盖范围 | 固定版本 | 兼容处理 |
| --- | --- | --- |
| unzipper | 0.12.5 | ExcelJS 和构建工具的两个消费者统一解析到修复版本 |
| cross-spawn | 7.1.1 | 包含 Windows 命令解析的后续修复 |
| tar + node-gyp | 8.1.9 + 13.2.0 | 使用官方已适配 input 解包 API 的 node-gyp，避免旧流式调用失效 |
| 受影响的 semver 7.x | 7.8.6 | 保留其他主版本接口 |
| 受影响的 minimatch 7–11.0.7 | 11.0.13 | 仅覆盖使用命名导出的调用方，保留旧版可调用模块接口 |
| archiver-utils 下的 glob | 14.0.9 | 仅升级使用 glob.sync 的路径，不覆盖旧回调调用方 |

开发／打包 Node.js 范围与 node-gyp 13.2.0 一致：
`^22.22.2 || ^24.15.0 || >=26.0.0`。该要求针对开发工具链，安装包用户不需要额外安装 Node.js。

当日审计结果：生产 npm 依赖 0 项告警；全依赖 high / critical 为 0，剩余 10 个 moderate
条目来自同一个旧版 glob 告警及其构建依赖祖先。它们属于 `@electron/asar` 和
`electron-winstaller → temp → rimraf` 等开发路径，仍依赖旧回调接口；本批明确保留为后续维护项，
不通过不兼容的全局覆盖隐藏问题。npm 审计结果不覆盖官方 JDBC JAR 或用户另行提供的 DM 驱动。

## 默认模式与对象树

原实现把非空 `sqlOptions.schema` 当成只显示一个模式的过滤条件。由于 PostgreSQL／GaussDB
默认填写 public、SQL Server 默认填写 dbo，其他业务模式因此无法从对象树发现。

修复后始终读取当前账号可见的有界模式目录，去重并将已存在的默认模式排首。
其他模式可以正常展开、浏览和新建查询；不可见或不存在的默认值不会创建虚假节点。
目录截断仍报错。模式切换不改变固定连接的 database／service，也不增加账号权限。

## 验证与交接

- `mongo-srv-security.test.ts` 使用真实本机 UDP DNS 和安装的驱动，验证恶意 URL 分隔符、
  伪域名后缀及缺少子域的 SRV 响应，在 TCP／TLS／认证前拒绝，目标陷阱连接数为 0。
- `mongo-wire.test.ts` 使用真实驱动协议夹具保留精确 BSON、读取重试和写入不重试行为，
  另验证停滞的认证 ping 与集合统计按短预算终止。协议夹具不冒充真实 mongod。
- 已有 XLSX 用例验证真实流式导出、多工作表预览、精确数值和公式形态的字面文本。
  另外核对了安全版 unzipper 往返、tar 文件／input 流解包及 node-gyp 真实头文件下载校验。
- 新增对象树契约测试覆盖六种原生引擎；Playwright 验证默认模式与业务模式的选择和实际 IPC 目标。
  `test-b14-native.ts` 在 PostgreSQL／SQL Server 中创建第二个临时模式和表，验证真实发现与浏览。
- `.github/workflows/dependency-readiness.yml` 验证生产依赖审计、全依赖高危门槛，并复用已有
  MongoDB 7 / 8 的 SOCKS、SSH、mTLS、原生操作、传输和文件验收脚本。
- 原有主验证、B14 三种实库与 Java 桥接、完整 UI、三平台真实打包应用检查继续按最终提交执行。

DM、GaussDB、YashanDB 仍需各自授权服务器实例。本批没有把 PostgreSQL 或 Oracle 的结果
算作这些产品的实库验收，也没有扩充其图形设计、备份、账户管理或复杂 SQL 语法范围。
