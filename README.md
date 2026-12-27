# Input Hub

Input Hub 是一个使用 Tauri 2、Rust 和 React 构建的桌面键盘配置工具。初次启动时没有内置设备列表、品牌资源或通信协议。未启用任何插件时，主页不会枚举 HID 设备。

## 使用

1. 打开「插件 → 社区」，按品牌、型号或 `@作者` 搜索，按回车提交。点击插件查看来源、版本、支持的型号和连接方式，确认后安装。也可以从「安装插件」菜单输入 GitHub 仓库地址或 `owner/repo`，或选择本地插件文件夹、ZIP、`.ihplugin` 包。
2. 只安装来源可信的插件。社区列出添加了 `input-hub-plugin` Topic 的公开仓库，任何开发者都可以自行加入。插件可以向匹配设备发送 HID 命令。软件将验证后的文件复制到应用数据目录，原文件夹不会被监视或修改。
3. 返回「设备」，接入键盘并选择对应卡片。功能由连接方式和设备声明决定。仅支持识别的连接无法进入配置页。
4. 在「插件 → 已安装」中停用、启用、更新或卸载插件。来自 GitHub 的插件约每 24 小时检查一次更新，也可以手动检查。更新需确认，失败时保留原版本。更新或卸载插件会保留本地配置。

社区搜索依赖 GitHub 的仓库索引和简介。找不到刚发布的插件时，可以直接输入仓库地址安装。搜索结果在本次运行期间缓存一小时，刷新失败时优先显示已有缓存。已安装插件在离线时仍可使用。本地安装不会自动关联 GitHub 仓库。

配置设备时，如果 macOS 提示没有输入监控权限，请按界面提示授权当前运行的应用。切换到另一种启动方式时，系统可能把它当作不同程序。

扫描时，宿主检查每条 HID 路径的集合和插件要求的报告类型。同一路径只显示一张卡片。两把同型号键盘即使没有序列号也能分别选择，重复的卡片会显示临时编号，悬停可查看路径。编号可能随拔插改变。点击卡片后只连接所选路径，拔掉这把键盘不会自动切换到另一把。

## 当前配置与预设

- 同一插件内，同型号的键盘共享当前配置、命名预设和本地宏。不同板载槽分别保存当前配置。兼容的连接方式可由插件声明为同组。序列号和 USB 接口都不影响配置归属。
- 编辑只写入选中的键盘。其他同型号键盘再次打开时也会看到最近保存的本地配置，可能与其实际键位不同。
- 重新进入设备时以本地记录恢复界面。宿主可以查询状态、读取缺少的数据或执行插件声明的连接初始化。仅打开页面不会自动应用预设。
- 键盘不支持可靠读回时，插件可提供默认层。界面会标出未确认的层。**编辑这类层的一个键可能写入整层**，请先保留已在其他驱动中使用的配置。
- 在当前配置的下拉菜单中管理预设。选用预设后，来源会高亮。后续编辑只更新当前配置。切换预设或返回主页时，如果内容已变更，可以选择更新原预设、跳过或取消。本次选择不会在下次连接时自动生效。
- 当前配置和预设都可以导出。只读板载槽可在完整读出后导出。通常使用带有插件和型号标识的 Input Hub JSON。插件可以声明兼容的编号字节格式。若该格式无法保存未确认的键位层，会使用原生 JSON。
- 配置文件只保存宏绑定。切换预设前会检查绑定引用的设备宏，缺失时停止应用，不会覆盖宏区。宏定义需在「宏」页单独导出或导入。相同编号的宏动作发生变化后，绑定该编号的所有预设都会使用新的动作。
- 离开设备页释放会话。关闭窗口时先处理待提交的编辑，隐藏后暂停周期任务，进入轻量模式时释放 HID 句柄和前端窗口。托盘重新打开时可从本地记录继续。

## 运行与测试

准备 Node.js、pnpm、Rust 和对应平台的 Tauri 2 系统依赖，在本目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

单独运行 `pnpm dev` 只提供前端开发服务。操作系统对话框、插件安装和设备通信由桌面进程提供。

```sh
pnpm typecheck
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
pnpm tauri build
```

需要外部样本或实物的 Rust 测试默认跳过。以下命令使用仓库中的两键示例，未指定 `INPUT_HUB_ATTACHED_MODEL` 时全程不打开 HID 设备。

```sh
INPUT_HUB_PLUGIN="$PWD/docs/example" \
INPUT_HUB_FIXTURES="$PWD/docs/example-packets.json" \
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --include-ignored --nocapture
```

## 开发插件

从[最小插件](docs/example/manifest.json)和[插件格式](docs/plugins.md)开始。发送报文、等待响应、校验、分页、事件和心跳由[通用协议执行器](docs/json-protocol.md)处理。插件由 JSON 和可选 PNG 组成，可直接安装文件夹，无需编译、专用打包工具或编写界面代码。

一个公开仓库发布一个插件，可以覆盖多个型号。将 `manifest.json` 放在仓库根目录，上传完整的运行资源，添加 GitHub Topic `input-hub-plugin` 即可参与社区。详见[插件发布与更新](docs/plugins.md#发布与更新)。

| 源码位置 | 职责 |
| --- | --- |
| [plugin](src-tauri/src/plugin/mod.rs) | 目录与 ZIP 读取、安装校验、冲突检测、注册及资源访问 |
| [device](src-tauri/src/device/mod.rs) | HID 枚举、连接握手、串行会话、事件与周期任务 |
| [protocol](src-tauri/src/protocol/mod.rs) | 声明式操作、表达式、分包、应答和重试 |
| [api](src/api/device.ts) | 编辑器与协议操作的参数约定 |
| [panels](src/components/panels) | 宿主提供的设置、键位、灯光、宏、触发与预设面板 |
| [profileStore](src/store/profileStore.ts) | 自动保存、切换预设、来源提示与退出确认 |
| [profileDevice](src/store/profileDevice.ts) | 初始化当前配置、校验写入内容、应用预设 |
