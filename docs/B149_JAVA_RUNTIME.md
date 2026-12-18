# B14.9 — 按需 OpenJDK 运行环境

仅需要 JDBC 的数据库（当前 YashanDB）触发 Java 检测。普通数据库连接、应用启动和后台任务不会下载 Java。显式连接 Java 路径优先；未指定时先复用用户选定的本机或托管 Java，再查找 JAVA_HOME、macOS java_home、PATH；如果自动检测不到系统 Java，还可以复用已缓存的运行环境。只接受能运行 java -version 且版本至少 8 的可执行文件。

## 使用

- 在保存连接、临时连接或测试连接时，未找到可用 Java 会出现原生确认框：下载 JRE（默认）、下载完整 JDK、选择本机 Java 或取消。
- 自动下载采用 Eclipse Temurin OpenJDK 21 LTS，匹配操作系统与 x64 / arm64 架构（具体组合取决于官方发行），不需要管理员权限、不写入系统 PATH，不覆盖系统 Java。
- 显示下载字节数、百分比、平均速度及校验、解压、版本检测阶段。关闭进度窗口或点击取消将中止下载；解压阶段等待当前安全解压结束后清理，不会启用半成品。
- 偏好设置 → 外部工具 → Java 运行环境管理可查看版本和路径，下载更新、选择本地、切回已下载 Java、恢复自动检测、打开运行环境目录。选择即时生效，不中断已有数据库会话。
- 安装位于 EX DB 当前用户数据目录下 java-runtimes。为避免删除运行中的 JVM 或其他 EX DB 实例正在使用的文件，不自动删除旧版本。关闭所有 EX DB 实例后，可手动清理无用目录。
- 用户明确指定的连接级 Java 路径不可用时，可以在本次连接使用新选择的 Java，不会悄悄改写原保存连接。可在连接设置中清空旧路径。
- 网络无法访问官方服务时，选择本机 Java 或手工安装官方 OpenJDK 后重试。下载使用 Node HTTPS；不会使用数据库连接的 SSH/SOCKS 隧道，也不保证跟随系统代理。

## 安全与验收

请求官方 Adoptium API 获取精确平台/版本的资产信息，下载 URL 限定至官方 Temurin 21 GitHub release 路径和 HTTPS 允许的 CDN 重定向，流式限制大小并验证 SHA-256；从不执行网络脚本。ZIP / tar.gz 的路径、解压总量与链接边界校验先于执行。暂存目录中验证 Java 主版本，通过后才发布本地运行环境并原子写入选择。用户拒绝不会创建网络请求，后台任务只复用已有环境。系统 Java 仍由用户负责升级；托管环境可通过管理入口更新，不静默联网更新。

本地 Linux x64 真实测试下载了 Temurin JRE 21.0.13.1，校验、启动、再次查找及选择复用通过；假下载测试覆盖错误校验值、非法重定向、取消及越界 tar 链接。首次三平台验收发现 Windows ZIP 与 macOS tar.gz 官方压缩包中的目录带 setgid 元数据（分别为 63、66 个 JRE 目录），原安全校验将其误判。修正后仅允许目录的 setgid 元数据，解压时清除特殊权限，继续拒绝普通文件的 setuid/setgid、其他危险特殊位、特殊设备与越界路径/链接。本地已用真实官方 Windows x64 和 macOS arm64 JRE 归档确认解压后没有特殊权限；Linux x64 实际 JRE、完整 JDK 下载、启动与缓存复用均通过。三平台 CI 分别执行真实 JRE 和 JDK 下载及运行测试，最终状态以对应提交的 Actions 为准。YashanDB 服务端实际验收仍需授权实例，本测试不代表实库验收。

参考：https://adoptium.net/installation/archives/ 及 https://adoptium.net/installation/ci-scripts 。
