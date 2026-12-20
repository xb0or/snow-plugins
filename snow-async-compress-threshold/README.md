# 异步压缩阈值可调（snow-async-compress-threshold）

Snow App 客户端脚本：把 API 档案「异步压缩」开关的最高阈值从固定 50% 改为 **每个 API 档案单独配置**（30%–100%，默认 50%），并把上限保存在该档案的 `configJson` 中，随导出/导入、复制一并保留；开关的出现、禁用、保存与运行期启动逻辑沿用宿主实现。

## 功能

- **按档案配置上限**：在 API 档案编辑/新增弹窗的「自动压缩阈值」之后增加「异步压缩阈值上限」滑杆（30%–100%）；异步压缩开关直接放在该滑杆上方的标题行里（标签 + 开关 + 启用/未启用 + 百分比），位置与「自动压缩阈值」的开关一致。编辑已有档案时读取该档案自己的上限；新增档案默认 50%。不同档案之间互不影响。
- **沿用宿主出现逻辑**：当「自动压缩阈值」≤ 当前档案的上限时显示开关；超过上限时隐藏（用 `visibility: hidden` 保留占位，切换时滑杆与标题行不位移、不闪烁）。上限低于 50% 时，即使阈值 ≤ 50% 也会按该档案上限隐藏并在保存时关闭。
- **沿用宿主启用逻辑**：关闭「自动压缩」时，异步压缩开关保持「未启用」且不可点击；保存/取消语义不变（取消不落库）。
- **同款外观与交互**：上限滑杆复用宿主的 `.range-slider` 样式，标题行结构与「自动压缩阈值」一致（`label.range-slider-label` + `label.toggle-switch` + `span.range-slider-value`），开关文案与宿主一致为「启用 / 未启用」；提示浮层挂到 `document.body`（fixed 定位），不受宿主 `overflow:hidden` 裁剪；明暗主题跟随宿主 CSS 变量。宿主在阈值 ≤ 50% 时渲染的原生异步压缩行会被隐藏，统一由脚本接管，避免两行并存或状态不一致。
- **随档案保存与迁移**：上限写入 `configJson.snowcfg.asyncCompressMaxThresholdPercent`，与 `asyncCompress` 同在档案记录内。宿主「导出配置 / 导入配置」会原样携带整个 `configJson`，导入后该档案的上限与开关状态一并生效；「另存新副本」、OAuth 档案也保留该字段。旧档案或外部导入档案没有该字段时按默认 50% 处理。
- **导入后自动校正**：检测宿主导入成功提示（「导入配置」文件导入、同步 Snow CLI 配置，含中/英/繁提示），随后检查所有档案：若某档案 `asyncCompress=true` 但显示阈值高于它自己的上限，则通过 `apiProfiles.upsert` 把 `asyncCompress` 纠正为 `false`（保留上限与其它字段，临时数据库锁退避重试）。符合上限的档案（例如上限 80% + 阈值 80% + 已启用）保持不变。
- **保存校正**：宿主保存时按固定 50% 规则写入 `configJson.snowcfg.asyncCompress`；脚本在弹窗关闭后读取最新档案，按「已保存的开关状态 && 自动压缩阈值 ≤ 该档案上限」校正 `asyncCompress` 并写入上限，其余 `configJson` 字段原样保留。写回后宿主运行期 `getActiveApiConfig` 每次从数据库读取，下一次自动压缩判断即生效。

## 安装

方式一（界面）：插件页面 → 插件列表 → 脚本插件 → **导入文件**，选择 `snow-async-compress-threshold.user.js`，保存即生效。

方式二（AI / config 工具）：

```text
config-set scope=userscripts key="new" value={sourcePath: "<绝对路径>/snow-async-compress-threshold.user.js"}
```

脚本声明了 `@snow-privacy apiKeys`（读取/写回 `apiProfiles` 的写动作归属该隐私域）。脚本只读写档案配置字段，不展示或记录 API Key，也不发起网络请求。

## 使用

1. 打开 设置 → API 设置 → LLM 模型，点任意配置的编辑按钮，或点「手动添加」。
2. 在运行时区域找到「异步压缩阈值上限」，拖动滑杆设置**当前档案**的上限（30%–100%）。
3. 把该档案的「自动压缩阈值」调到不超过上限，上限滑杆标题行里出现的开关即可切换「启用/未启用」。
4. 点「保存 API 配置」。重新打开该档案可看到它的上限与开关状态；「取消」不会保存。

示例：档案 A 上限设为 80%，阈值 80%，启用异步压缩并保存，则 `configJson.snowcfg.asyncCompress=true`、`asyncCompressMaxThresholdPercent=80`；此时新建档案 B 的上限仍为默认 50%，保存 B 不会影响 A。

## 数据字段与导入导出

- 上限键：`configJson.snowcfg.asyncCompressMaxThresholdPercent`（整数 30–100）。
- 宿主导出文件字段 `configJson` 为字符串，原样包含该键；导入/覆盖/另存副本后该键随档案写入数据库。
- 导入完成后脚本会按各档案自身上限检查 `asyncCompress`，并把违反上限的档案改为未启用；有效档案保持不变。

## 元数据

```text
@snow-target  client     注入桌面窗口
@snow-scope   global     常驻，监听 API 档案弹窗与导入提示
@snow-privacy apiKeys    读写 apiProfiles 的异步压缩/上限字段
@grant        GM_addStyle
```

## 验证（Snow App 0.6.5，真机）

一次性探针在真实设置页中新建临时档案 `__sac_e2e_*`，走完整 UI 流程后删除；全部原始档案的 `updated_at` 未被改动。所用探针与临时档案已清理。

| 场景 | 结果 |
| --- | --- |
| 标题行布局（agent2api：阈值 65%、上限 100%） | 上限滑杆标题行依次为标签、异步压缩开关、百分比数值；开关可见、处于启用且可点击，结构与「自动压缩阈值」头部一致 |
| 新增档案 A：默认上限 50%、阈值 80% | 上限滑杆显示 50%，标题行开关隐藏 |
| 档案 A 上限改 80%、切启用并保存 | 落库 `asyncCompress=true`、`asyncCompressMaxThresholdPercent=80`；重新打开显示上限 80% 且开关启用 |
| 新增档案 B | 上限显示 50%（未继承 A 的 80%），阈值 80% 时标题行开关隐藏 |
| 保存档案 B 后检查 A | A 仍为上限 80% / 启用，B 为上限 50% / 未启用，互不影响 |
| 重新打开 B，上限改 80% 并启用保存 | B 落库 `asyncCompress=true`、上限 80% |
| 模拟导入档案 C（上限 30%、阈值 40%、`asyncCompress=true`）与 D（上限 80%、阈值 80%、`asyncCompress=true`），触发导入成功提示 | C 被校正为 `asyncCompress=false`，上限 30%、阈值 40% 保留；D 保持启用；A/B 及原有有效档案均未被改动 |
| 运行期阈值（agent2api：最大上下文 500000、阈值 65%、`asyncCompress=true`、上限 100%） | 生效阈值 = 325000 tokens；0.6.5 闸门直接读取 `configJson.snowcfg.asyncCompress=true`，不检查 50% 上限；会话用量 `input+output ≥ 325000` 后在下一次请求边界发起后台异步压缩 |
| 保存瞬间数据库被其它连接锁住 | 探针重试后保存成功；脚本写回同样带临时锁重试 |

说明：测试用临时档案没有设置 `maxContextTokens` 时，宿主在重新打开时会把阈值显示回默认 80%（宿主自身的阈值回显逻辑），不影响 `asyncCompressMaxThresholdPercent` 与 `snowcfg.asyncCompress` 的保存与运行期读取；带上下文上限的导入测试档案（C/D）按百分比正确计算。

## 已知限制

- 上限随档案存储，只在 API 档案编辑/新增弹窗中可调；其它入口（导入、直接改数据库、Snow CLI 同步）中的旧档案没有该键时按默认 50% 处理。
- 导入后的自动校正依赖宿主导入成功的状态提示（`.auto-dismiss-notice.success` 中的导入文案）；不是经宿主界面完成的写库不会触发即时校正，但下次打开该档案弹窗时会读取其 `configJson` 中的上限并按其显示与保存。
- 保存后的校正依赖 `apiProfiles.upsert` 写动作；若写动作被拒绝或持续失败，宿主保存结果保持宿主原生规则（高于 50% 时 `asyncCompress=false`）。

## 卸载

插件页面 → 插件列表 → 脚本插件 → 该脚本行 → 删除（同时删除脚本文件与它的 `GM_*` 数据）。卸载后宿主恢复固定 50% 阈值规则；已保存的 `asyncCompressMaxThresholdPercent` 与会话档案中的 `snowcfg.asyncCompress` 值保留在档案中。
