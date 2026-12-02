# @hoshigraph/cli

命令行工具 `hoshi`。CLI 负责参数、交互、输出与脚手架写入，项目加载、编译与锁文件写入由 [`project`](../project/README.md) 包负责，网页构建由 [`dev-server`](../dev-server/README.md) 包负责（D86、D93）。

本文是**规范性文档**：实现与本文不一致时以本文为准并修正实现；需要改变行为时，先改本文。命令包括 `hoshi fmt`、`hoshi check`、`hoshi ids resolve`、`hoshi run --headless`、`hoshi docs`、`hoshi new`、`hoshi plugin new`、`hoshi dev`、`hoshi build`、`hoshi agents sync` 和 `hoshi mcp`。

## `hoshi new <目录> [--no-install]`

在新目录或已有空目录中创建默认项目（D194）。目标已存在且非空时退出码为 2，目录内容保持原样。

标题保留目录名的原始拼写。游戏 id 取标题的小写形式，将连续的非 ASCII 字母、数字替换为一个连字符，再去掉首尾连字符，最多保留前 214 个字符并去掉末尾连字符。结果为空时（例如纯中文标题）使用 `game-` 加标题 SHA-256 的前 8 位十六进制，存档按游戏 id 区分，不同项目不能共用同一个 id。生成的 `package.json` 以 id 为包名，提供 `dev`、`build`、`check` 三个脚本，CLI、插件 SDK、`ui-kit` 和三个标准插件使用 CLI 自身版本的 `^` 依赖范围。项目同时声明 React，供替换组件使用 JSX 运行时，并可复用 `ui-kit` 的导出（D198）。

默认根据 `npm_config_user_agent` 选择 npm、pnpm、yarn 或 bun，在新目录执行安装，无法识别时使用 npm。`--no-install` 跳过安装。安装失败时保留项目，打印手动安装命令并以 1 退出。准备好依赖后进入项目目录，运行相应包管理器的 `run dev`。

## `hoshi plugin new <名字> [--template command|tag|slot]`

在项目根目录或其子目录执行。名字遵循剧本标识符规则（Unicode 字母或下划线开头，之后可含数字），保留名 `core` 不可用。默认生成指令，也可生成文内标签或替换 `dialog.textbox` 的 React 组件。文件写入 `plugins/<名字>.ts`（组件用 `.tsx`）；任一扩展名已存在时拒绝创建。指令模板注册 `hello`、标签模板注册 `mark`，固定的名字避免与核心指令和内置标签冲突。组件模板依赖 `@hoshigraph/ui-kit` 与 `react`，项目中找不到它们时（D198 之前创建的项目）创建后提示安装。生成的插件可直接用 `hoshi check` 检查，指令可用 `hoshi docs` 查询。

## `hoshi build [--out 目录] [--frozen]`

从当前目录向上查找项目，编译并校验运行数据。两者均成功后按 `check` 的规则写锁，`--frozen` 遇到过期锁报 HS5302。错误诊断按 `check` 的格式显示，退出码为 1，已有发布产物保留（D195）。

默认导出到项目根目录的 `dist/`，显式的 `--out` 相对于命令执行目录。构建会清空输出目录，只接受不存在的目录、空目录或含有上次构建标记文件 `.hoshi-build` 的目录。成功时打印目录、文件数和总字节数。

导出内容包括 `index.html`、带内容哈希的 JS 与 CSS，以及按原路径复制的 `assets/` 素材。生产入口加载默认样式和项目主题，关闭调试。将整个目录放到静态 HTTP(S) 服务器即可游玩，支持 `/games/demo/` 等子路径，不支持用 `file://` 直接打开。

## `hoshi dev [--port n] [--host] [--open]`

从当前目录向上定位项目，启动 Vite 开发服务器并打印 URL；Ctrl+C（或 SIGTERM）关闭服务器。默认只监听本机，`--host` 监听所有网络接口，`--open` 打开系统默认浏览器。端口范围为 0–65535，0 自动分配可用端口。

无需项目内的 `index.html` 或 `vite.config`。编译成功后写入变化的锁文件；错误显示在页面中，不启动有错误的游戏。插件代码改动会重新注册，并对停靠中的指令重新调用 `mount`；编译失败时保留上一次可运行的游戏。热更新的恢复规则见 [11 §2](../../docs/11-preview-debug.md)。

---

## 1. 通用约定

**项目**：除 `new` 外，所有命令从当前目录向上查找 `hoshi.config.ts`（`findProject`）；找不到时报 HS5001。

**退出码**：

| 码 | 含义 |
|---|---|
| 0 | 成功：没有错误级别的诊断（警告与提示不影响） |
| 1 | 有错误级别的诊断；或 `fmt --check` 发现需要格式化的文件；或 `--frozen` 下锁文件需要更新；或 `new` 安装依赖失败 |
| 2 | 用法错误（未知选项、参数不对）或内部错误（打印调用栈） |

**诊断的位置**：行、列都从 1 开始；列按 UTF-16 码元计（与 LSP 相同，CJK 字符各占 1）。没有区间的项目诊断（例如插件找不到）只有文件，没有行列；注册表问题（HS214x）没有文件。

**诊断的顺序**：项目诊断在前（按加载阶段的顺序），之后是编译诊断，按文件路径、起始位置、代码排序。项目诊断先出现，是因为插件或配置坏了时，后面一大片"未知指令"只是它的结果。

**`--json`**：标准输出只有一个 JSON 对象（末尾换行），不输出任何其他文字；每个命令的对象都有 `ok` 与 `diagnostics`，再加各自的字段。路径是相对根目录的 POSIX 路径，与机器无关。诊断的形状：

```json
{
  "file": "scripts/room.hoshi", "line": 42, "col": 5, "endLine": 42, "endCol": 13,
  "severity": "error", "code": "HS2107",
  "message": "@hotspot must be inside @room",
  "fix": { "line": 42, "col": 5, "endLine": 42, "endCol": 13, "newText": "…" }
}
```

没有的字段省略（不写 `null`）。

用法错误与内部错误（退出码 2）不是诊断：消息写到标准错误，`--json` 时标准输出为空。退出码已经区分"命令没有运行"与"运行了、有问题"；把参数拼错包装成一条诊断，只会让 `diagnostics` 混入与项目无关的内容。

**人类可读的输出**：路径相对于当前目录（可以在终端中点击）。有区间的诊断附上源码行与下划线，下划线按显示宽度对齐（全角字符占两列）。颜色只在输出流是终端时使用，并遵守 `NO_COLOR` / `FORCE_COLOR`。最后一行是汇总。

```
error HS2107: @hotspot must be inside @room
  --> scripts/room.hoshi:42:5
   |
42 |     @hotspot 灯泡 rect(840, 620)
   |     ^^^^^^^^
```

---

## 2. `hoshi fmt [路径...] [--check] [--json]`

只用 `findProject`、`discoverFiles`、`readSource`：不执行配置、不加载插件（D86）。

- 格式化 `scripts/` 下发现的全部剧本。给出路径时只处理其中的一部分：文件必须是发现到的剧本，目录表示其下发现到的全部剧本；某个路径什么也没匹配到时是用法错误（退出码 2）。
- 无法读取的文件（HS5101）不格式化、也不写入。
- 格式化器的结构守卫失败（HS4001）时，这个文件保持原样并报错。有语法错误的文件照常格式化：出错的行由格式化器冻结。
- 只写入内容有变化的文件，原子替换（`writeSource`）。
- `--check`：不写入；有需要格式化的文件时退出码 1。
- 发现阶段的诊断（HS5101、HS5102 等）照常输出。

人类可读的输出逐行列出改动的文件（`--check` 时为需要格式化的文件），汇总为 `Formatted 2 files` / `2 files need formatting`；没有改动时为 `5 files already formatted`。JSON：`{ ok, diagnostics, files: string[] }`，`files` 是改动了（或需要改动）的文件。

---

## 3. `hoshi check [--json] [--frozen]`

`loadProject` → `compileProject` → 写入锁文件。

- 诊断 = 项目诊断 + 编译诊断 + 注册表问题（错误级别）。
- 编译成功时，`compile.locks` 中的更新用 `writeLocks` 写入（内容为空的删除）；编译失败时编译器本来就不产生更新（契约 C5.6）。
- `--frozen`（用于 CI）：不写入；需要更新的每个锁文件报 HS5302（错误）。
- 写入失败报 HS5301（错误）。

人类可读的输出：诊断，之后每个写入的锁文件一行（`updated scripts/main.hoshi.lock` / `deleted …`），汇总为 `2 errors, 1 warning in 4 files` 或 `No problems in 4 files`。JSON：`{ ok, diagnostics, locks: { file, action: 'write' | 'delete' }[] }`；`--frozen` 时 `locks` 是需要更新但没有写入的文件。

---

## 4. `hoshi ids resolve`

处理有歧义的行身份（HS3101，契约 C5.4）。歧义来自编译，所以每一步都先 `compileProject` 并像 `check` 一样写入锁文件，再用 `script` 的 `resolveAmbiguity`（纯函数）处理选择，写入它返回的更新。输出的诊断是最后一次编译的诊断（之前的编译可能描述了已经处理掉的行），外加各步的读写诊断；编译失败时不做选择，退出码 1。

三种用法：

| 用法 | 行为 |
|---|---|
| `hoshi ids resolve <id> <候选 ID>` | 这一行就是那个已删除的行：复活候选 ID |
| `hoshi ids resolve <id> new` | 这是新的一行：保留新 ID，清除候选 |
| `hoshi ids resolve`（交互） | 逐个询问；标准输入不是终端时列出歧义并报用法错误，提示改用上面两种写法 |

`new` 不会与 ID 混淆：ID 恰好 8 个字符。

**交互**：每回答一个问题就立即写入，然后重新编译、取下一个没有跳过的歧义。所以中途退出不会丢失已经做出的选择，一个选择移除其他条目中的同一候选之后，后面的问题也总是最新的。

```
scripts/main.hoshi:12 · other
  相同的台词                         (new ID k3f9a2bc)

  1) a8d0c1e2  start  相同的台词
  2) b2c3d4e5  start  相同的台词
  n) a new line, keep k3f9a2bc
  s) skip   q) quit
Which earlier line is this? [1-2/n/s/q]
```

无效输入重新询问；输入结束（Ctrl-D）等同于 `q`。结束时汇总 `Resolved 1, skipped 1`。

JSON（`--json`）：不带参数时只列出歧义、不询问：`{ ok, diagnostics, locks, ambiguities }`，每项为 `{ id, file, line, label, text?, candidates: { id, label, text? }[] }`；带参数时为 `{ ok, diagnostics, locks }`，`locks` 包含编译写入与选择写入的全部文件。

---

## 5. `hoshi run --headless [--json] [--from 标签] [--preset 名字] [--choices 1,2,1] [--inputs 文件] [--seed n] [--record 文件] [--frozen]`

`loadProject` → `compileProject` → 像 `check` 一样写入锁文件（`--frozen` 不写入，需要更新时报 HS5302）→ `runtimeOptions` → 运行（D150、D151）。编译有错误时不运行。

- M1 只有无头模式，不带 `--headless` 是用法错误。
- `--from 标签`：以它为入口；标签不存在或带参数是用法错误。
- `--preset 名字`：读取项目的 `.hoshi/presets/<名字>.yaml`，在第一条指令执行前叠加预设。与 `--from` 合用时，先应用完整预设，再跳到指定标签。预设缺失或无效是用法错误。可与回答列表合用；与录制重放互斥。`--record` 将叠加后的存档与持久变量写入录制起点（D201）。
- `--choices 1,2,1`：从 1 开始编号，等于回答列表 `[{option:0},{option:1},{option:0}]`。
- `--inputs 文件`：JSON 数组是回答列表（`Answer[]`，由 `parseAnswers` 校验，HS6044），对象是录制。`--choices` 与 `--inputs` 不能同时使用。
- 回答列表按 `scripted` 驱动：只在决策点（D134）取回答，其余停靠自动回答 `default`；回答用完时在当前决策点停下。不给任何回答时停在第一个决策点。
- 录制按 D136 重放并逐条验证，不能与 `--from`、`--choices`、`--record` 同时使用。
- `--seed n`：非负安全整数，缺省 0。`--record 文件`：把这次运行的录制写入文件（原子写入）。
- 持久状态、已读记录与设置都从空开始（没有设置时文字立即显示，D144）。

**结果与诊断**：`ended` 与回答用完的 `stopped` 成功。VM 出错停止时输出它的 HS6xxx 诊断，位置由源码映射给出；卡住、超出上限、回答不合法、重放不一致各自是一条错误诊断（HS60xx），消息说明停在哪里。所以退出码规则与其他命令相同。

JSON：

```json
{
  "ok": true,
  "diagnostics": [],
  "outcome": "ended",
  "ending": "good",
  "tick": 0,
  "stop": null,
  "transcript": [
    { "tick": 0, "label": "start", "at": { "file": "scripts/main.hoshi", "line": 27 },
      "op": "vn.say", "kind": "say", "show": { "speaker": null, "character": null, "text": "放学后的教室，只剩下夕阳和我。" },
      "answer": { "input": { "kind": "action", "name": "advance" } } }
  ],
  "state": { "vars": { "affection": 3 }, "persistent": { "endings": { "good": true } }, "slices": {} }
}
```

- `transcript` 是 core 的试玩记录条目加上源码位置 `at`；`show` 原样是插件的 prompt 描述，CLI 不解释它。
- `stop`：停在决策点时为 `{ label, at, prompt }`，否则为 `null`。
- 重放时另有 `replay: { applied, contentChanged, runtimeChanged, divergence? }`，`transcript` 为空数组；`outcome` 按重放停下时的 VM：已结束 `ended`、出错停止 `halted`、仍在运行 `stopped`（停在决策点时 `stop` 照常给出），出现不一致时为 `diverged`。读档阶段就不一致、没有 VM 时（D136），`state` 与 `stop` 为 `null`，不另造状态。

人类可读的输出：每条记录一行 `scripts/main.hoshi:27  say  {"speaker":null,…}  → advance`，停下时列出决策点的选项（从 1 编号），最后一行汇总结局或停下的原因。

---

## 6. `hoshi layout [--json] [--at 标签[:行]] [--preset 名字] [--device 16:9|4:3|phone|21:9] [--choices 1,2,1] [--inputs 文件] [--tick n] [--seed n] [--no-ui] [--frozen]`

导出某个位置的场景布局（D204～D206）。编译、写锁与 `--frozen` 的规则同 `run`；编译有错误时不继续。

**定位**（与 `screenshot` 共用）：

- `--at 标签[:行]`：标签规则同 `run --from`（必须存在、不带参数）。从标签开头按 `scripted` 驱动，停在**该标签所在文件**中行号不小于目标行的第一个停靠处；不写行号时停在第一个停靠处。缺省为项目入口。
- 途中到达需要决定的停靠（选项、输入）而回答已用完是用法错误，消息给出它的 `文件:行`，提示用 `--choices` 或回答列表。离开该文件仍未到达目标行、VM 结束或出错停止同样是错误。
- `--preset`、`--choices`、`--seed` 同 `run`。`--inputs` 是数组时作为回答列表；是对象时作为录制，按 D136 重放到 `--tick n`（VM 的绝对逻辑刻；缺省为录制末尾；超出录制范围是用法错误，消息给出范围），此时不能同时使用 `--at`、`--preset`、`--choices`。`--tick` 只能与录制一起使用。
- `--device` 缺省 `16:9`。设备表：`16:9` 1920×1080、`4:3` 1440×1080、`21:9` 2520×1080（dpr 1）；`phone` 844×390、dpr 2、insets 左右 47、下 21（均为 CSS 像素）。

**坐标**：一律是设计像素，原点为安全区左上角；`visible` 可以为负。边界框是轴对齐的 `{ x, y, w, h }`，取静止姿态（不含转场、一次性动作与常驻动画的偏移）。`insets` 换算为设计像素。

JSON：

```json
{
  "ok": true,
  "diagnostics": [],
  "stop": { "label": "ch1_school", "at": { "file": "scripts/ch1-school.hoshi", "line": 12 }, "tick": 4200 },
  "device": { "id": "phone", "screen": { "w": 844, "h": 390 }, "dpr": 2 },
  "design": { "w": 1920, "h": 1080 },
  "safe": { "x": 0, "y": 0, "w": 1920, "h": 1080 },
  "visible": { "x": -208.6, "y": 0, "w": 2337.2, "h": 1080 },
  "insets": { "top": 0, "right": 130.2, "bottom": 58.2, "left": 130.2 },
  "nodes": [
    { "key": "std-stage/char:hina", "layer": "stage", "z": 0, "cover": false,
      "src": ["sprites/hina/base", "sprites/hina/face/smile"],
      "box": { "x": 1100, "y": -40, "w": 680, "h": 1120 },
      "outside": { "safe": ["top"], "visible": ["top"] }, "missing": false }
  ],
  "hotspots": [],
  "slots": [
    { "slot": "dialog.say", "box": { "x": -78.4, "y": 702, "w": 2076.8, "h": 320 },
      "covers": ["std-stage/char:hina"] }
  ]
}
```

- `stop.at` 是实际停下的位置；重放录制时 `stop.label` 为停下时主执行流所在的段落。
- `nodes` 按绘制顺序（层、`z`、投影顺序）排列；`key` 为 `插件/键`。`outside.safe` / `outside.visible` 列出越出的边（`top`、`right`、`bottom`、`left`），没有越出时为空数组。`missing` 表示素材缺失、按占位尺寸计算。`cover` 表示覆盖可见区域的节点（`fit: cover` 的背景与纯色背景），它们不做越界判断（两个数组恒为空），也不计入插槽的 `covers`。
- `hotspots`：热区随 M3 的 std-room 提供，M2 恒为空数组。
- `slots`：当前显示的 UI 插槽（含系统插槽），在无头浏览器中由 DOM 测得，按叠放顺序排列；`covers` 列出与它相交的舞台节点。`--no-ui` 不启动浏览器，`slots` 为 `null`。
- 诊断包括停下位置的 HS4105（D205）。浏览器无法启动时是一条错误诊断，消息给出安装命令，并提示可以用 `--no-ui`。

人类可读的输出：一行设备与位置，随后每个节点、插槽一行 `键  x,y w×h`，越界的节点标出越出的边。

---

## 7. `hoshi screenshot [--json] [--out 文件] [定位参数同 layout]`

渲染某个位置的画面并写成 PNG（D206）。定位参数、设备表与编译规则同 §6。

- 输出文件缺省为 `.hoshi/screenshots/<标签>-<行>-<设备>.png`（设备名中的 `:` 换成 `x`；重放录制时为 `<录制文件名>-<tick>-<设备>.png`），目录不存在时创建，原子写入。图像尺寸是设备的 CSS 尺寸乘以 dpr。
- **最终画面**：在 Node 中定位得到存档，交给无头浏览器中的截图页面，按读档路径 `Vm.load` 后画一帧 `restore`；显示时钟取 `max(当前刻, prompt.ready)`，不推进 VM，所以台词完整显示、计时器不会触发。素材、字体与界面都就绪后截图。
- **中间帧**：`--inputs 录制 --tick n` 在页面中分步重放，每个操作后画一帧，转场与一次性动作经真实的调和器播放，推进到第 `n` 刻后截图。
- 音频不播放；开场与标题画面跳过，直接显示游戏画面。
- 浏览器：使用 `playwright-core`，先找 Playwright 缓存中的 Chromium，再找系统 Chrome；不会自动下载。找不到时报错并给出 `npx playwright install chromium`。每次命令启动一个浏览器，结束时关闭。

JSON：`{ ok, diagnostics, file, stop, device, size: { w, h } }`，`file` 为项目相对路径；出错时 `file` 为 `null`。人类可读的输出：一行写出的文件、尺寸、设备与停下的位置。

---

## 8. `hoshi docs [指令] [--json]`

`loadProject`（执行插件的 `setup`），不编译剧本（D152）。

- 不带参数：`{ ok, diagnostics, commands: { name, short, plugin, description }[], functions: { name, plugin, minArgs, maxArgs?, effect }[] }`，按全称排序；`description` 取 schema 的 `ai.description`，没有时省略。
- 带参数（短名或全称）：`{ ok, diagnostics, command: { name, short, plugin, schema } }`，`schema` 是编译器读到的 schema 投影（参数、块体、列表项、事件、`flow`、`foreground`、`yieldable`、`waits`、`returns`、`ai`），不含生命周期回调。
- 找不到或短名有歧义：用法错误，标准错误列出候选。
- 内置指令（`@if`、`@call`……）不在这里列出（随 M2 的 `AGENTS.md`）。

人类可读的输出：不带参数时每条指令一行 `@short  全称  说明`；带参数时列出参数表、块体与事件、陷阱。

---

## 9. `hoshi agents sync [--json]`

同步根目录的 `AGENTS.md`。两条标记之间是工具维护的英文项目说明，包含工作流、目录、语法、已安装指令、函数、角色和插件陷阱。首次创建时附有可手写的项目说明区。已有文件没有标记时在末尾追加生成区；标记残缺、颠倒或重复时报告 HS5304 错误并保留原文。项目加载有错误时不生成。缺少 `CLAUDE.md` 时创建一行 `@AGENTS.md`，已有文件由作者维护。JSON 返回 `{ ok, diagnostics }`。

`hoshi new` 的模板包含这两个文件，跳过安装时同样可读；安装成功后会按实际项目重新同步。`hoshi check` 对有完整标记且已过期的生成区报 HS5303 警告。`hoshi dev` 在配置、插件、角色或逻辑代码变化且重新编译成功后更新已有生成区。

## 10. `hoshi mcp`

从游戏目录或其子目录启动 stdio 服务。以使用 pnpm 的项目为例，将以下条目加入 MCP 客户端配置，并将工作目录设为游戏目录。

```json
{
  "mcpServers": {
    "hoshigraph": { "command": "pnpm", "args": ["exec", "hoshi", "mcp"] }
  }
}
```

每次工具调用重新加载配置、插件、逻辑及其依赖。`screenshot` 与 `layout` 需要的浏览器由服务进程启动并在各次调用间复用，空闲 5 分钟后关闭（D207）。结果同时提供 JSON 文本与同值的 `structuredContent`；参数或项目出错时返回 `isError`，后续调用可继续使用。

| 工具 | 参数与结果 |
|---|---|
| `project_info` | 返回根目录、标题、游戏 id、入口、包插件与单文件插件、逻辑文件、角色、剧本文件和预设名 |
| `list_commands` / `get_command` | 列表以及按 `name` 查询的单项，结果同 `hoshi docs --json` |
| `validate` | `file` 为项目相对的 `scripts/` 下的 `.hoshi` 路径，`text` 为完整文件内容。在内存中替换或新增该文件，编译整个项目，返回 `{ ok, diagnostics }`。磁盘剧本和锁文件保持原样 |
| `check` | 结果和锁文件写入规则同 `hoshi check --json` |
| `run_headless` | 可传 `from`、`preset`、`seed`，以及从 1 起的选项编号数组 `choices` 或 D141 回答列表 `answers`。结果同 `hoshi run --headless --json` |
| `layout` | 可传 `at`（`标签` 或 `标签:行`）、`preset`、`device`、`seed`、`choices`、`answers`、`recording`（录制的 JSON 值）与 `tick`、`ui`（缺省 `true`）。结果同 `hoshi layout --json` |
| `screenshot` | 参数同 `layout`（没有 `ui`），另有 `width`（输出宽度，缺省 1280，通过降低 dpr 实现，不改变布局）。返回一段图片内容（PNG）与一段 JSON 文本 `{ ok, diagnostics, stop, device, size }`，不写文件 |

## 11. 目录

```
templates/default/ 随包分发的默认项目模板
templates/plugin/  单文件插件模板
src/
├─ index.ts        可执行入口：真实的 IO，调用 main
├─ main.ts         参数解析、命令分派、退出码、内部错误
├─ io.ts           IO 接口（cwd、标准流、依赖安装），测试注入
├─ report.ts       诊断的位置换算、JSON 与人类可读的渲染、汇总
├─ mcp/            stdio 服务、工具参数和分派
├─ mcp-worker.ts   单次工具调用的独立进程入口
├─ commands/       格式化、检查、试玩、指令查询、脚手架与说明同步等命令
└─ *.test.ts       以临时目录中的项目为夹具，直接调用 main
```
