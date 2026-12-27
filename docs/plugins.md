# 键盘插件格式 v1

[双键示例](example/)包含一个虚构设备的全部文件，仅供离线验证。其 VID、PID、报文和校验值是测试数据。请使用目标键盘的实际参数来开发自己的插件。

## 文件结构与加载顺序

1. [manifest.json](example/manifest.json) 用 `schemaVersion: 1` 指定插件格式，用 `version` 标明插件自身的版本（例如 `1.0.0`）。清单还需填写小写唯一 `id`、`name` 和 `devices`，可选填 `description`。`devices` 包含 1 至 256 个设备 JSON 文件的相对路径。插件 ID 可以使用小写 ASCII 字母、数字、点、连字符和下划线，最长 80 个字符，首尾不能是点。
2. [device.json](example/device.json) 提供型号和连接信息。每种需要不同匹配规则或能力的连接可以有自己的 ID。宿主用 `插件 ID:型号 ID` 区分相同名称的设备。不同设备可引用同一份资源。
3. [features.json](example/features.json) 指定宿主应展示的功能和数据结构。[layout.json](example/layout.json) 给出键位几何和索引。[catalog.json](example/catalog.json) 定义动作编码。[defaults.json](example/defaults.json) 提供可选的默认层。
4. [wire.json](example/wire.json) 提供独立的传输、命令和操作声明。文件名由插件决定，协议名称不会触发宿主内的特定参数。插件没有脚本、动态库、HTML、前端生命周期钩子或自定义页签。
5. 安装时检查路径、文件大小、JSON 结构、层尺寸、灯光与宏记录、协议调用和必需操作，再替换安装目录。启动时逐个加载，出错的插件会在「插件 → 已安装」中显示原因。一个插件损坏时，其余有效插件可以继续使用。

路径统一相对于插件根目录，区分大小写，用 `/` 分隔。禁止符号链接、上级目录、绝对路径以及仅大小写不同的重名路径。每个文件最多 12 MiB，合计最多 64 MiB 和 2048 个文件。只包含 JSON 和 PNG。若要分发，直接压缩目录内容，或将整个目录压缩为单层外包装的 ZIP。将测试文件和文档留在安装目录之外。

## 发布与更新

每个 GitHub 仓库对应一个插件，由开发者决定支持哪些型号及连接方式。建议先通过「插件 → 安装插件 → 从文件夹安装」验证本地目录。

1. 在公开仓库根目录放置唯一的 `manifest.json`，提交它引用的全部运行资源。README、测试和自动化脚本可以保留在仓库中。源码安装只提取清单、设备档案及其直接引用的 JSON 和 PNG。
2. 在仓库的 About 简介中写明品牌、具体型号及常见别名。社区搜索查询 GitHub 的仓库索引，无法直接匹配设备文件里的字符串。
3. 添加 Topic `input-hub-plugin`。GitHub 索引完成后，社区会列出匹配的非归档仓库。也可以直接使用「从 GitHub 安装」输入 `owner/repo` 或 `https://github.com/owner/repo`，无需等待收录。
4. 默认分支的每个新提交都能用于更新。需要稳定发布时，更新清单中的 `version` 并创建正式 GitHub Release，推荐使用唯一、递增的版本标签。

有正式 Release 时，客户端依次选择该版本的一个 `.ihplugin` 附件、一个 `.zip` 附件或标签对应的仓库源码。同一优先级出现多个候选包会提示发布者修正。附件应只含运行资源。没有正式 Release 时，客户端解析默认分支最新提交，按该提交的完整 SHA 下载源码。网络失败时不会切换到其他版本。

只有用户确认后才会替换本地安装。客户端在应用数据目录记录来源仓库、标签或提交、安装及检查时间。更新依据 GitHub 标签或提交判断，界面展示清单版本。首次发布 Release 后，原先从默认分支安装的用户会看到更新提示。已安装正式版本的用户不会自动切回分支。请长期保持插件 ID、型号 ID 及仓库地址稳定。其他仓库不能直接覆盖同 ID 的 GitHub 插件。本地手动替换会移除原先的在线更新关联。

## 设备与连接

| 属性 | 用法 |
| --- | --- |
| `id`, `name`, `vid`, `pid`, `connection` | 稳定型号 ID、显示名称、十进制 USB 标识及连接方式 |
| `usagePage`, `usage` | 同一个 HID 集合必须满足指定的页和用途。可以只写页，不能只写用途。`usage: 0` 只匹配 0 |
| `inputReportId`, `outputReportId`, `featureReportId` | 可选，范围 0 至 255。接口必须提供所有指定方向及编号的报告。可以独立使用或与 Usage 条件同时使用 |
| `profileGroup` | 可选，引用本插件内另一份主连接档案的 `id`，共用当前配置、预设和宏。省略时使用自己的 `id` |
| `productNameMatch` | 按产品名称子串区分，忽略大小写。未声明产品握手的可配置设备即使只有一个候选档案，也会检查此条件 |
| `products` | 声明产品握手可接受的值。宿主在初始化前要求 `status.product` 唯一命中一个已启用的档案 |
| `configurable` | 默认 true。设为 false 可声明仅识别的连接，无需协议文件。仅依靠名称命中不会获得配置权限 |
| `slots`, `magnetic` | 板载槽数，默认 1，最多 32。磁轴功能还需要提供触发设置 |
| `features`, `layout`, `protocol` | 能力、布局、协议文件路径。可配置设备必须提供协议 |
| `catalog`, `defaultKeymap` | 动作定义与默认键位路径。使用默认层初始化时必须提供默认表 |
| `image`, `background` | 卡片图和键盘背景 PNG，省略时使用通用图形 |
| `firmwareUrl` | 可选 HTTPS 版本元数据地址，返回版本和下载链接。由用户选择是否在系统浏览器打开 |

扫描和连接都按 HID 路径汇总系统枚举的所有 Usage 对。检查报告 ID 或查找嵌套集合时，宿主还会解析该路径的报告描述符。集合内的单个按键用途不参与匹配。无法验证声明的条件时跳过该路径。命中多个集合的同一路径只生成一张卡片。

同一个型号的不同连接可以打包在一起。主连接必须可配置，且不能再引用其他组。组员须使用相同的布局、功能文件、动作目录、默认键位、磁轴设置和板载槽数。可配置的组员还须使用同一协议文件。例如主档 `board` 和接收器档 `board-radio` 共用配置时，只给后者添加 `"profileGroup": "board"`。各档案依然用自己的 `id` 连接和查找资源。

要让多个插件共享一次产品握手，各档案必须声明非空的 `products`，且 VID/PID、连接方式、Usage 条件、报告 ID 条件和协议文件内容（逐字节）均相同。协议必须有 `status` 操作。不同插件的产品值不能重叠。扫描时可按名称初选，最终会话、布局和本地配置使用握手确认的档案所属的插件。

选择卡片后，宿主在所选路径上重新验证匹配条件，再按顺序执行已声明的 `probe`、`status`、`initialize`。路径消失或探测失败会结束连接，不会尝试同型号的其他设备。探测与状态查询应当只读，初始化仅用于必要的连接握手。设备配置页内运行 `periodic` 任务。退出设备、隐藏或销毁窗口后不会持续发送心跳。每个操作都由会话队列串行执行，插件无法通过操作切换到其他 HID 设备。

## 能力与数据约定

所有插件都要提供 `settings` 数组、`keymap` 和 `profile` 对象。其余功能按需声明。功能声明决定 UI 和必需协议操作。可额外在 `requires` 中列出操作，安装时检查它们存在。

- `keymap.systems` 和 `keymap.layers` 是有序名称数组。系统、层和按键索引从 0 开始。每个动作占 `entrySize` 字节，一层共 `layerBytes` 字节。若页尾含填充，设置有效记录数 `entries`。默认表为三维数组，依次索引系统、层、字节。
- 布局采用键宽单位，包含 `widthUnits`、`heightUnits` 及 `keys`。每个键有 `name`、`index`、`x`、`y`、`w`、`h`。动作字节起点为 `index × entrySize`。带 `resolve` 的布局利用出厂页和键的 `hidCode` 建立物理位置对应表。
- `catalog.actions.normal` 等条目是与 `entrySize` 等长的字节模板。固定数字匹配常量，`usage`、`modifiers`、`macroIndex`、`slot`、`mode` 和 `count` 引用动作字段，`*` 只用于读操作。可通过 `usageMap`、`usageAliases`、`keys`、`categories`、`translations`、`icons` 增加映射和显示信息。详见[按键编解码器](../src/keycatalog.ts)。
- `profile.initialKeymap` 取 `defaults` 或 `device`，决定没有本地记录时键位的来源。`profile.apply` 控制能否应用命名预设。`profile.initialPage` 表示首次读取设置页。若声明了 `profileBytes`，`fields` 中的字段偏移必须落在该缓冲区内。可通过 `fields.osMode` 和 `profile.osMask` 指定当前系统字节及有效位。
- `settings` 可选项包括 `osMode`、`reportRate`、`winLock`、`keyLock`、`debounce`、`sleep`、`neverSleeps`、`webKey`、`reboot`、`factoryReset` 和 `enterBoot`。睡眠参数使用 `sleep.storage` 选择字段、整页或独立档位写入。
- `lighting.storage` 可为 `profile`、`page` 或 `zone`。模式标签、参数偏移、范围、逐键颜色表排列与灯珠数量都来自声明。详见[灯光编解码器](../src/lighting.ts)。
- `macros.storage` 可为全局区 `global`、带目录的宏区 `directory` 或独立槽 `slots`。通过 `record` 指定事件大小、按键、按下位、类型、延迟字节序及可选终止位。位域使用数组表示字节偏移、最低位和位数。详见[宏编解码器](../src/macroformat.ts)。
- `trigger.strategy` 可为逐键记录 `records` 或位图 `bitmap`。按需声明行列、步长、缩放、偏移、校准及回报率。
- Input Hub 原生配置按 `pluginId` 和 `deviceId` 校验。分组时，`deviceId` 统一使用 `profileGroup` 指向的主型号 ID，同组任一连接导出的配置都可在其他连接上导入。未分组时使用当前型号 ID。
- 将 `exchange.format` 设为 `indexedBytes`，可通过字段映射和填充长度导入、导出厂商配置。此格式无法校验设备型号，导入时需由用户确认。
- `slotNames` 与 `slotNameBytes` 启用板载槽切换、重命名和字节数限制。各槽的本地当前配置互相独立。

### 宏与预设

当前配置与命名预设只在键位层中保存宏编号、触发方式和重复次数等绑定信息。宏定义在「宏」页独立读取、保存、导入和导出。应用预设时，宿主先从设备核对所引用的宏。引用的宏为空或无法读取时，停止应用。没有宏绑定时跳过这次读取。切换预设不会写入设备宏区。

- `global` 共用设备全局宏区。删除中间的宏会留下空位，其他编号不变。
- `directory` 对应当前板载配置槽的宏区。切换板载槽后按新槽读取。宿主按型号和槽号缓存设备不保存的名称。
- `slots` 在本机管理定义。手动绑定键位时，宿主按设备协议将动作写入物理槽。应用预设只能引用设备上的现有槽。

### 键位写入方式

| keymap.strategy | 功能 | 主要协议操作 |
| --- | --- | --- |
| `wholeLayer` | 以默认表初始化，编辑后保存对应系统的一层 | `writeLayer`，多系统使用 `setOsMode` |
| `singleEntry` | 按 `slotStride` 定位层页，写入单个记录 | `readLayerPage`、`writeEntry` |
| `pagedLayer` | 通过层名读取和写入，分页规则在协议中定义 | `readKeymap`、`writeKeymap` |
| `positions` | 逐位置读取，通用页面只读 | `readPositions` |

这些值选择通用编辑器的读写粒度。HID Report ID、命令字、校验、分页、超时、重试和应答判定均由插件提供。操作参数与返回值参见[宿主接口](../src/api/device.ts)，完整的条件校验参见[安装验证器](../src-tauri/src/plugin/validate.rs)。协议表达式和报文示例见[通信协议说明](json-protocol.md)。若新硬件需要现有通用界面或执行器无法表达的能力，需要先扩展宿主。

## 离线验证

在宿主仓库根目录执行以下命令。可将两个环境变量替换为自有插件和报文样本的绝对路径。

```sh
INPUT_HUB_PLUGIN="$PWD/docs/example" \
INPUT_HUB_FIXTURES="$PWD/docs/example-packets.json" \
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --include-ignored --nocapture
```

生命周期测试会在临时目录中验证插件的安装、替换、停用、重载、启用和卸载，不影响已安装的插件。

发布前可以在宿主仓库根目录模拟 GitHub 源码安装。将 `PLUGIN_REPO` 换成插件仓库路径，命令读取该仓库已提交的 HEAD。

```sh
PLUGIN_REPO=../input-hub-example
SOURCE_ZIP="$(mktemp)"
git -C "$PLUGIN_REPO" archive --format=zip --prefix=plugin-HEAD/ HEAD > "$SOURCE_ZIP"
INPUT_HUB_SOURCE="$SOURCE_ZIP" cargo test --locked --manifest-path src-tauri/Cargo.toml \
  --lib source_install -- --ignored --nocapture
rm -f "$SOURCE_ZIP"
```

[示例样本](example-packets.json) 交换两个按键。测试会比较每一份完整的 HID 报告，包含 Report ID。通信成功并不能证明设备已写入闪存，需要另外进行实机测试。

## 实机扫描验证

连接一把目标键盘，将 `INPUT_HUB_PLUGIN` 设为插件路径，`INPUT_HUB_ATTACHED_MODEL` 设为目标连接档案的 `id`，执行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib attached_keyboard_scan -- --ignored --nocapture`。测试使用临时安装目录，检查该连接档案只产生一张卡片，并按路径重新匹配。测试不执行插件命令。
