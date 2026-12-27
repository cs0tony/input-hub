# Input Hub JSON 通信协议

每个设备引用插件包中的一个 JSON 文件，同一包内的多个设备可以共享文件。所有名称均以当前插件为作用域。宿主解析和检查描述后，在每台设备的独立会话内串行执行。描述中没有脚本、动态库、文件或网络调用。安装前仍需信任插件来源，插件可以向匹配的设备发送 HID 命令。

下面这个例子将按键数据按每 5 字节一包发出。设置操作不等应答，版本读取要求命令回显匹配。字节偏移从数据区的第 0 字节开始，均不含 Report ID。

```json
{
  "transport": {"kind":"output", "reportId":4, "size":8},
  "commands": {
    "version": {
      "fields": {"0":9},
      "response":{"mode":"match", "when":["eq","$rx.0","$tx.0"], "timeoutMs":500}
    },
    "write": {
      "fields":{"0":5, "1":"$index", "2":"$part"},
      "checksum":{"algorithm":"sum8","start":0,"endExclusive":7,"target":7}
    }
  },
  "operations": {
    "status":[
      {"send":"version"},
      {"return":{"firmware":["hex",["read16le","$rx",1],4]}}
    ],
    "writeLayer":[
      {"assert":["and",["isBytes","$keys"],["eq",["len","$keys"],10]]},
      {"forEach":["chunks","$keys",5],"as":"part","do":[{"send":"write"}]}
    ]
  }
}
```

## 传输和命令

- `transport.kind` 为 `feature`（发送和读取 Feature）或 `output`（发送 Output，读取 Input）。`size` 为 1–4096 字节，`reportId` 为 0–255。命令可以用自己的完整 `transport` 切换通道。
- `readId` 默认 `required`，只接受首字节匹配的报告并去掉该字节。`auto` 仅在首字节等于 Report ID 时去掉。`none` 使用完整读缓冲。无编号的输出报告由宿主添加零占位，不用写在 fields 里。
- `fields` 是偏移到字节或字节数组表达式的映射。其余位置自动补零。字节越界、字段重叠、无足够空间均拒绝发送。
- `checksum.algorithm` 可为 `none`、`sum8` 或 `sum8Complement`。先累加 `[start,endExclusive)`，可用 `includeReportId:true` 加上 Report ID。取低 8 位，Complement 再按位取反，最后写到 `target`。
- `intervalMs` 限制本次发送与同一会话上一次发送的最小间隔。`retryMs` 数组指定 HID 发送失败后的退避，如 `[120,240,360]` 表示首发之外最多再尝试三次。`mark` 在发送成功后记下时间，供 `delayMs` 使用。
- 省略 `response` 或使用 `{"mode":"none"}` 时，发送成功即继续。该结果只表明传输已完成，不证明设备已保存。选择 `match` 时等待符合 `when` 的报文。`optional` 超时会将 `$rx` 置为 null。`collect` 按页汇总。每次等待默认 `timeoutMs:1000`，Feature 轮询默认 `pollIntervalMs:30`。响应超时或传输失败时按 `maxAttempts`（含首次，默认 1，最多 10）和 `retryIntervalMs` 重发整个请求。也可以使用 `retryIntervalsMs` 指定每次重试的等待时间，例如 `maxAttempts:3` 对应 `retryIntervalsMs:[100,200]`。两种间隔设置只选一种。普通写操作不自动回读。
- 分页示例 `"collect":{"pageOffset":2,"lengthOffset":4,"dataOffset":5,"pageSize":40,"total":128}`。页号为 0 起的双字节大端，可用 `littleEndian:true` 改为小端。允许乱序分页，重复页按页号覆盖，缺页不返回部分内容。固定长度数据要求各页声明的长度恰好等于当页应有的字节数。若槽内记录长度可变，可设置 `headerSize` 和 `requiredLengthOffset`，实际要求长度为头长加长度字节，余下补零。
- `events` 数组声明主动报告，如 `{"when":["eq","$rx.0",254],"value":{"type":"live","data":"$rx"},"cache":{"mode":"$rx.2"}}`。Input 报告默认先匹配事件，响应设置 `matchFirst:true` 可让相同命令号的应答优先。
- `periodic` 描述设备配置页面存在期间的周期任务，如 `[{"operation":"heartbeat","scope":"deviceView","intervalMs":1000}]`。宿主管理定时器，操作本身遵循相同的队列规则。

## 操作流程

`operations` 将前端操作名映射为步骤数组。参数以 `$name` 读取，路径 `$light.fg.0` 表示对象下的数组索引，缺失时为 null。`$tx` 和 `$rx` 分别是最近一次发送和匹配到的有效载荷。`$state` 是本次设备会话独有的变量，断开即清除。操作名以 `_` 开头时只有插件内部能调用。

| 步骤示例 | 行为 |
| --- | --- |
| `{"send":"write","with":{"part":"$payload"}}` | 计算参数，临时覆盖同名变量，构造报文并按命令规则发送和接收 |
| `{"call":"readProfile","as":"base","with":{}}` | 调用另一个操作，传入新参数作用域，可用 as 接收结果 |
| `{"set":"v","value":["patch","$base",2,"$value"]}` | 保存局部变量 |
| `{"cache":"mode","value":"$v.0"}` | 更新本会话的 `$state.mode` |
| `{"assert":["eq",["len","$v"],16],"message":"Invalid length"}` | 条件不满足则中止，宜在首个写操作之前验证全部输入 |
| `{"delayMs":200,"since":"write"}` | 从指定标记开始补足时间，若标记尚不存在立即继续。省略 since 则固定等待 |
| `{"if":"$enabled","then":[{"send":"start"}],"else":[]}` | 按条件执行分支，else 可省略 |
| `{"forEach":["range",4],"as":"slot","do":[{"send":"get"}]}` | 遍历数组，提供 `$index` 和 `$count`，循环外恢复原变量 |
| `{"return":"$v"}` | 结束本次调用。省略 return 时返回 true |

`probe` 可做只读通道探测。`status` 返回设备状态，可包括 firmware 和 product 供型号识别。`initialize` 可选。业务操作按应用 API 命名，参数与 `src/api/device.ts` 的 execute 一致，不包含会话 id。只声明需要的能力，能力开关和控件范围另由设备描述提供。

## 表达式

数组首项为非变量字符串时表示前缀运算，例如 `["bitOr",["shl","$system",2],"$layer"]`。其他数组按元素计算，对象按字段计算。没有隐式源码求值。

- 算术与位域使用 add、sub、mul、div、mod、min、max、clamp、bitAnd、bitOr、shl、shr、byte（低 8 位）。整数运算，除零、非法位移或长度错误会停止。
- 比较与选择使用 eq、ne、lt、le、gt、ge、and、or、not、bool、if、default（首个非 null）。if、and、or 和 default 短路求值。
- 数组使用 len、at、slice（含首不含尾）、concat、repeat（值和次数）、range（终点，或起点、终点、可选步长）、chunks（数组和块长）、isBytes（是否为字节数组）、patch（原数组、偏移、新字节或字节数组）。
- 整数转字节数组使用 u16le、u16be、u32le、u32be，反向使用 read16le、read16be、read32le、read32be，参数为数组和偏移。
- 字符串使用 str、utf8、lowBytes（UTF-16 各码元低字节）、text（UTF-8 解码并去尾部零）、trim、split、replace、hex（数字和最小宽度）、decimal（数字和小数位数）。

加载时限制调用深度 8 层、分支和循环嵌套 10 层、表达式嵌套 32 层。单次执行限制为每个循环最多 1024 次、总计 8192 步、512 次 HID 传输、单次等待最多 5 秒、操作时间预算 90 秒。执行器在步骤和传输之间检查预算，正在进行的操作系统 HID 调用不受抢占。

## 离线核对

设置环境变量 `INPUT_HUB_FIXTURES` 为报文测试 JSON 文件的绝对路径，运行 `cargo test --manifest-path src-tauri/Cargo.toml --lib protocol::fixtures::plugin_packets -- --ignored --nocapture`。文件为数组，每项包含 name、protocol（相对测试文件的协议路径）、operation、args、rx、tx、result。失败用例提供 error 子串代替 result。默认每个用例使用独立会话。若多项引用同一个协议文件，且使用相同的 `session` 字符串，则按文件顺序共享缓存与发送时间。测试输入输出包含 Report ID，运行时不会打开 HID 设备。
