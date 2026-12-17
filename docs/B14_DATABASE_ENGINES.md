# B14：原生 SQL 数据库扩展

日期：2026-12-17。开发候选仍为 1.2.6，正式版本和下载以 GitHub Releases 为准。

B14 为 PostgreSQL、Oracle、SQL Server、达梦 DM、GaussDB、崖山 YashanDB 增加独立数据库身份、驱动进程、元数据查询和 SQL 方言，并接入现有桌面工作区。它们共用表格和操作协议，但不会把连接协议、分页 SQL、系统目录或参数标记伪装成 MySQL。

## 连接设置

| 数据库 | 默认端口 | 数据库／服务与模式 | 驱动与运行条件 |
| --- | --- | --- | --- |
| PostgreSQL | 5432 | 固定连接一个 database，树中的一级节点为 schema；默认 postgres / public | 随应用提供 pg 8.23.1 与 pg-cursor 2.22.1 |
| Oracle | 1521 | Service Name 或 SID；树节点为 owner，支持初始 schema | 随应用提供 node-oracledb 26.1.0 Thin；普通连接无需 Oracle Instant Client |
| SQL Server | 1433 | 固定 database，树节点为 schema；默认 master / dbo | 随应用提供 Tedious 20.6.0；SQL 认证 |
| 达梦 DM | 5236 | 原生 DM 会话与 schema；默认用户名 SYSDBA | 选择本机安装的官方 dmdb 1.0.52452 包目录；该专有驱动不随 EX DB 分发 |
| GaussDB | 8000 | 原生 GaussDB database 与 schema，认证采用官方驱动 | 随应用提供 gaussdb-nodejs / cursor 0.2.3；不把 openGauss 或 PostgreSQL 测试结果算作 GaussDB 实库验收 |
| 崖山 YashanDB | 1688 | 原生 JDBC 数据库名与 schema / owner | 随应用提供官方 JDBC 1.10.7 和 Java 8 桥接；本机需要 Java 8 或更新的 JRE |

数据库的实际端口、用户名、数据库名和服务名以部署配置为准。登录后连接到的 database / service 保持固定，切换树节点切换的是 schema；连接另一个 database 应新建连接或修改连接设置。

### 达梦驱动

官方 npm 包 `dmdb@1.0.52452` 随附的 LICENSE 第 3.3(b) 条明确限制二次分发，因此 EX DB 不包含它，也不会在后台自动下载安装。用户按厂商许可在本机安装后，在连接设置中选择包含该包 `package.json` 的目录，通常为安装目录下的 `node_modules/dmdb`。目录应包含完整官方包及所需依赖。

适配器仅使用公开 Node.js API，并校验包名、支持版本和包内入口。未选择、目录缺失或依赖不全时返回明确的 `DRIVER_MISSING`；版本不匹配返回 `DRIVER_VERSION`，其他数据库仍可使用。

### 崖山运行环境与打包

普通运行只需要 JRE，不需要 JDK。可使用 PATH 中的 `java`，或在本机连接设置指定 Java 可执行文件和另一个官方 JDBC JAR。密码仅经父子进程的私有 stdin 传递，不放入命令行参数。父进程退出或关闭 stdin 时，JVM 即使正在等待数据库响应也会退出。

构建时从 Maven Central 获取固定版本 JAR，并验证 SHA-256：

```text
0814694886721c050f2c4a3103dd41733a0426f8cbc18f6a46e9b356c639f5c4
```

可通过 `EX_DB_YASHAN_JDBC_JAR` 指定同一已下载文件进行离线构建；校验仍不可跳过。应用运行时不下载代码。桥接 Java 源码与预编译 Java 8 classes 以源码哈希绑定，修改源码后用 JDK 11+ 执行 `npm run build:jdbc -- --refresh` 重新生成。官方 JAR、版权声明和 Apache 2.0 许可证随包保留，其他新增开源驱动的许可文本由 `build:driver-notices` 保留。

Java、JDBC 和达梦驱动路径属于本机执行配置，连接备份导出与导入会移除这些路径。接收方需在本机重新选择；导入连接不能代替本机执行代码的选择。

## 工作区能力

六种数据库均具有独立图标、颜色、连接名称、模式标签、SQL 格式化和补全。沿用 B10 的布局及 B12 后的分组工具栏、亮暗主题、未保存修改提示和快捷键。

| 操作 | B14 行为 |
| --- | --- |
| 对象树 | schema / owner、表和视图；空的当前用户模式仍可进入 |
| 结构与详情 | 原生字段类型、主键、索引和对象详情；原生定义不可取得时明确标注结构摘要 |
| 查询 | 单条、选中语句、多条只读查询、明确授权的读写脚本；原生参数绑定 |
| 浏览 | 原生分页、可视化筛选与排序、受限计数、当前页复制和导出 |
| 新增与编辑 | 完整元数据下的普通标量记录；行内草稿、批量新增、单格／选区修改、批量删除 |
| 冲突处理 | 真实完整主键、完整原值；锁定当前记录后逐字段精确比较，冲突回滚本批次 |
| 事务 | 独立开始、提交、回滚；关闭写入时回滚活动事务，断线后不自动重放 |
| 保存与恢复 | 保存查询保留实际引擎、schema、原始 SQL 和参数；各引擎恢复草稿隔离 |
| 自动化 SQL | 复用 B13 的任务审阅、版本授权、参数预检、单条／多条执行和历史；修改连接配置使授权失效 |
| 文件传输 | CSV、JSONL、XLSX、Parquet；显式对象、字段映射和可视化筛选；新引擎目标仅追加到已有表 |
| 数据迁移 | 普通标量表之间的追加映射传输；允许与既有关系库／MongoDB 的已支持映射通路组合 |
| 数据比较 | 同一新增引擎的只读主键差异比较；本批不开放比较结果自动回写 |

图形化表设计、图形化索引修改、账户／权限管理、专属监控、原生备份恢复、结构同步、目标替换／upsert 和任意跨引擎自动建表不在这六个新适配器的 B14 范围内。界面按能力提供入口，主进程也会拒绝不匹配的操作。原有数据库已实现的能力继续保留。

## 原生语义和写入边界

### SQL 和参数

| 引擎 | 原生参数 | 标识符引用 |
| --- | --- | --- |
| PostgreSQL / GaussDB | `$1`, `$2` | `"schema"."table"` |
| Oracle | `:1`, `:2` | `"OWNER"."TABLE"` |
| SQL Server | `@p1`, `@p2` | `[schema].[table]` |
| DM / YashanDB | `?`, `?` | `"SCHEMA"."TABLE"` |

也可使用可移植的 `?` 标记，主进程会按真实引擎生成绑定参数；不进行字符串插值，不允许混用参数风格。多条 SQL 的参数数组按语句顺序拼接，每条语句的编号从 1 开始。所有语句先完成词法边界、操作类别和参数数量检查，再执行第一条。

读取模式支持受控 SELECT / WITH 和内建查询函数；拒绝写入 CTE、SELECT INTO、外部数据源、程序块、自定义／存储函数、会话管理和伪装的无分号语句堆叠。写入模式支持普通 DML 以及表／索引／视图 DDL，事务使用专用按钮。复杂方言语法不在受控语法内时会明确报错。

SQL Server 无原生只读事务，B14 通过独立操作策略限制默认只读；数据库账号权限仍是服务端边界。其他引擎在普通读取路径使用原生只读事务。Oracle 系列 DDL 可能自动提交，因此禁止在已有显式事务中执行 DDL，也不把 DDL 描述为可以统一回滚。

SQL Server 不能临时修改登录用户的默认 schema，查询应使用 `[schema].[object]` 完整名称；查询结果会提示这一点。

### 精度与记录写入

整数、定点小数和时间值保持原生文本，不默认转为 JavaScript Number / Date。SQL Server 的定点 decimal、money 和 100 ns 时间由固定 Tedious 版本的工作进程内解码保持精度；精确解码的实际 TDS 行读取路径有回归验证。

生成列、identity、计算列和主键不可通过单元格编辑改写。SQL Server `timestamp` / `rowversion` 是二进制版本值，不按日期处理；PostgreSQL / GaussDB BIT 是位串，不按 SQL Server BIT 布尔值处理。数组、LOB、JSON、XML、二进制和自定义类型不开放普通标量编辑／传输，需使用对应原生 SQL 或专用工具。

字段属性、原值、主键或目录结果不完整时，界面不能推断“可以写入”。普通写入和批量写入要求解锁及主进程确认。迁移和文件写入还检查目标定义、触发器及生成字段；发现目标变化或无法保证精确转换时停止，失败不自动重放。

### 返回量与一致性

交互表格每页最多 500 行、2 MiB，单值预览预算 512 KiB。直接查询最多浏览前 10,000 行，需要更多数据时使用筛选、原生 SQL 分页或流式文件传输。目录有明确的完整性上限（2,000 个对象、500 个字段）；超过时报告不完整，不把截断目录用于可写判断。

流式传输使用独立连接、稳定读取快照及连续批次，不以交互预览上限截断整张表。源对象必须由用户明确选择。目标按原生事务处理追加，不隐式清空已有数据；目标未提交数据可回滚，已提交或结果不确定的操作不能承诺撤销。

## 网络与取消

PostgreSQL、GaussDB、SQL Server 可通过现有 SOCKS、HTTP CONNECT 或已验证的 SSH 转发连接，TLS 继续核验原始目标名称。Oracle TCPS 当前支持直连和 PEM CA／客户端证书／私钥，要求连接主机与证书身份相符，暂不接受经代理／SSH 的 TCPS。DM 与 YashanDB 当前明确拒绝启用无法可靠核验主机身份的驱动 TLS；可使用已有的 SSH 指纹验证隧道。

六驱动位于可终止的独立进程中。独立查询使用单独连接，取消不销毁原浏览会话；活动写入或显式事务的连接失效后必须重新连接并核对结果。不会把可能已执行的语句自动重试。驱动原始报错可能含 SQL 或敏感数据，跨 IPC 仅返回固定诊断和规范化错误码。

## 验证方式与证据

本地已执行前后端类型检查、生产构建、既有单元测试和 B14 针对性回归。PostgreSQL 18.7 完成真实 SessionManager → 认证 SOCKS → 独立工作进程 → 数据库验证，覆盖目录、DDL、参数、精度、分页、筛选、计数、批量增删改、冲突回滚、提交和多条查询。

`b14-native.yml` 在独立容器上运行 PostgreSQL、Oracle Free、SQL Server 2022，并单独执行 Java 8 API 编译与真实 JVM 桥接测试。每次记录实际服务器版本和镜像摘要。执行结果以相应提交的 GitHub Actions 为准，测试容器结束后删除，不连接用户业务数据库。

```bash
node scripts/test-b14-docker.mjs postgresql
node scripts/test-b14-docker.mjs oracle
node scripts/test-b14-docker.mjs sqlserver
node --test scripts/test-b14-jdbc.mjs
```

DM、GaussDB、YashanDB 实库验收必须使用对应的可用授权实例：

```bash
DBEX_NATIVE_KIND=dm DBEX_NATIVE_CONFIG_FILE=/absolute/path/private-test-config.json \
  node --import tsx scripts/test-b14-native.ts
```

配置文件只用于隔离测试环境，脚本创建并清理随机命名的测试表。缺少真实实例不会变为成功或假定兼容。JVM 能启动、官方 JDBC 类能加载及握手取消通过，分别是运行环境和驱动证据，不等于 YashanDB 服务端读写验收。三种国产数据库的真实服务端验收仍需对应实例。

最终完整回归、界面和三平台候选包证据记录在 [PR #29](https://github.com/xzcode/ex-db/pull/29)。完成本批开发不等于合并 master 或创建正式发行标签。

## 主要依据

- [node-postgres 官方文档](https://node-postgres.com/)
- [node-oracledb 官方连接文档](https://node-oracledb.readthedocs.io/en/latest/user_guide/connection_handling.html)
- [Tedious 官方 API](https://tediousjs.github.io/tedious/api-connection.html)
- [达梦官方 Node.js 驱动指南](https://eco.dameng.com/document/dm/zh-cn/pm/nodejs-rogramming-guide.html)；分发条件以该版本官方 npm 包附带 LICENSE 为准。
- [华为 GaussDB 官方驱动仓库](https://github.com/huaweicloud-samples/database-gaussdb-node)
- [YashanDB 官方 JDBC 安装说明](https://doc.yashandb.com/yashandb-en/23.4/en/All-Manuals/Development-Guide/JDBC-Driver/Install-YashanDB-JDBC-Driver.html)
- [YashanDB JDBC 1.10.7 的固定 Maven 元数据](https://repo.maven.apache.org/maven2/com/yashandb/yashandb-jdbc/1.10.7/yashandb-jdbc-1.10.7.pom)
- [Oracle Free 容器项目](https://github.com/gvenzl/oci-oracle-free) 与 [SQL Server 官方容器说明](https://learn.microsoft.com/sql/linux/quickstart-install-connect-docker)
