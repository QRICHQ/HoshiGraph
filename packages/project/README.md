# @hoshigraph/project

项目加载：从磁盘上的游戏工程得到编译与运行所需的一切——根目录、剧本与锁文件列表、配置、角色表、插件 schema。只在 Node 中运行，由 `cli`、`hoshi mcp`（M2）、开发服务器（M2）与编辑器主进程（M4）共用；`cli` 只负责参数、交互与输出（D86）。

本文是**规范性文档**：实现与本文不一致时以本文为准并修正实现；需要改变行为时，先改本文。用户可见的项目结构见 [docs/01 §3](../../docs/01-architecture.md)，插件清单见 [docs/04 §3](../../docs/04-plugin-api.md)。

---

## 1. 阶段与 API

加载分为互相独立的阶段，每个命令只运行它需要的阶段：

| 阶段 | 函数 | 执行用户代码 | 使用者 |
|---|---|---|---|
| 找根目录 | `findProject(from)` | 否 | 全部命令 |
| 文件发现 | `discoverFiles(root)` | 否 | `fmt`、`check`、`ids` |
| 读源文件 | `readSource(root, path)` | 否 | `fmt`、`compileProject` |
| 配置 | `loadConfig(location)` | 是（`hoshi.config.ts`） | `check`、`run`、`docs` |
| 角色 | `loadCharacters(root, files)` | 否 | `check`、`run` |
| 插件 | `loadPlugins(root, packages)` | 是（插件 runtime 入口） | `check`、`run`、`docs` |
| 组合 | `loadProject(from)` | 是 | `check`、`run` |
| 编译 | `compileProject(project)` | 否 | `check`、`run`、`ids` |
| 运行准备 | `runtimeOptions(project, program)` | 否（插件的 `setup` 已在加载时执行） | `run` |
| 写入 | `writeSource(root, path, text)`、`writeLocks(root, updates, options)` | 否 | `fmt`、`check`、`ids` |

`hoshi fmt` 只用前三个阶段：不执行配置、不加载插件，所以配置或插件坏了也能格式化（格式化器与插件无关，D78）。

```ts
interface ProjectLocation {
  root: string           // 绝对路径
  configPath: string     // 绝对路径，<root>/hoshi.config.ts
}

interface ProjectFiles {
  scripts: string[]      // 'scripts/ch1/intro.hoshi'
  plugins?: string[]     // plugins/ 存在时列出顶层单文件插件入口
  locks: string[]        // 'scripts/ch1/intro.hoshi.lock'（含孤儿锁文件）
  characters: string[]   // 'characters/hina.yaml'
  unreadable: string[]   // scripts/ 下无法列出的目录（已报 HS5101），compileProject 因此不编译
}

interface ProjectConfig {         // 校验并补齐默认值之后
  id?: string
  title?: string
  version?: string                // → CompileInput.gameVersion
  entry: string                   // 入口标签，默认 'start'
  plugins: string[]               // npm 包名，按配置顺序
  aliases: Record<string, string> // → createRegistry 的别名
  lint: LintOptions               // → CompileInput.lint
  migrate?: GameConfig['migrate'] // → VmOptions.migrate
}

interface LoadedPlugin {
  agentsFragment?: string         // 包根目录 AGENTS.fragment.md 的原文
  id: string
  version: string                 // package.json 的 version
  package: string                 // 包名
  dir: string                     // 包目录（绝对路径）
  manifest: PluginManifest
  schemas: PluginSchemas          // 纯数据，可以 JSON 序列化；没有 runtime 部分的插件只有 id 与 version
}

interface Project {
  location: ProjectLocation
  files: ProjectFiles
  config: ProjectConfig
  characters: BindEnvironment['characters']
  plugins: LoadedPlugin[]         // 依赖拓扑序（§6.6）
  projectPlugins: { id: string; file: string; schemas: PluginSchemas }[]  // file 为绝对路径
  runtime: PluginRuntime          // 插件宿主组装的运行时注册（§6.8），只读
  env: BindEnvironment
}

interface ProjectDiagnostic {
  code: string                    // HS5xxx（§8）
  severity: 'error' | 'warning' | 'info'
  message: string
  file?: string                   // 相对根目录的 POSIX 路径；找不到项目时没有
  range?: TextRange               // 只有 YAML 文件的诊断有区间（§5）
}

function loadProject(from: string): Promise<{ location?: ProjectLocation; project?: Project; diagnostics: ProjectDiagnostic[] }>
// 配置加载失败时仍返回 location，调用方可以继续显示相对路径
function compileProject(project: Project, override?: { path: string; text: string }): Promise<{ compile?: CompileResult; diagnostics: ProjectDiagnostic[] }>
function runtimeOptions(project: Project, program: IRProgram): Promise<{ options?: RuntimeOptions; diagnostics: ProjectDiagnostic[] }>
// RuntimeOptions = Pick<VmOptions, 'program' | 'entry' | 'commands' | 'functions' | 'slices' | 'data' | 'game' | 'content' | 'migrate'>（§6.8）
function loadPlugins(root: string, packages: string[], sourceFile?: string, options?: ProjectLoadOptions, entries?: string[]): Promise<{ plugins: LoadedPlugin[]; projectPlugins: Project['projectPlugins']; runtime: PluginRuntime; diagnostics: ProjectDiagnostic[] }>
```

- 每个阶段都返回 `{ 结果, diagnostics: ProjectDiagnostic[] }`，结果本身不携带诊断；`loadProject` 汇总各阶段的诊断。
- 所有阶段**永不抛出**（编程错误除外）：失败表现为诊断。
- `loadProject` 在找不到根目录或配置加载失败时不返回 `project`，只返回诊断；此时不加载插件、不编译——没有插件列表时编译只会产生大量无意义的"未知指令"。其余失败（某个角色文件、某个插件）只让对应的部分缺席，`project` 照常返回。
- 所有路径在结果中都是**相对根目录的 POSIX 路径**，与操作系统无关；它们就是传给 `compile()` 的文件路径，也出现在 IR 的 `files` 与锁文件路径中。
- 结果中的列表按确定的顺序排列（路径按码元序、插件按 §6.6），同一个项目在任何机器上加载结果相同。
- 插件诊断按加载阶段输出：定位与清单（配置序）→ 重复 id（配置序）→ 引擎与依赖版本（保留清单的配置序、依赖 id 码元序）、环（id 码元序）→ 导入、注册与服务（拓扑序，服务问题按发生顺序、未提供声明最后）→ 缺失必需依赖（已加载插件拓扑序、依赖 id 码元序）。

---

## 2. 根目录

`findProject(from)` 从 `from` 开始向上逐级查找，第一个含有普通文件 `hoshi.config.ts` 的目录就是根目录；到达文件系统根仍未找到时结果中没有 `location`，并报 HS5001。

- 只认 `hoshi.config.ts` 一个文件名：不支持 `.js`、`.mts` 或 `package.json` 字段（只有一种写法）。
- 嵌套的项目以最近的为准（例如仓库中的测试夹具项目）。

---

## 3. 文件发现

`discoverFiles(root)` 只看文件系统，不读配置。

| 内容 | 规则 |
|---|---|
| 剧本 | `scripts/` 下递归的所有 `*.hoshi` |
| 锁文件 | `scripts/` 下递归的所有 `*.hoshi.lock`，包括没有对应剧本的孤儿锁文件（D76 要求照常读入） |
| 角色 | `characters/*.yaml`，不递归 |

- **剧本只在 `scripts/` 中**：目录名固定、不可配置。项目私有插件目录（M2）里可以有自己的 `examples/*.hoshi`，全树扫描会把它们误当成游戏剧本。
- 遍历时跳过：名字以 `.` 开头的文件和目录、`node_modules`、符号链接（不跟随，避免循环和越出根目录）。
- 扩展名区分大小写；角色只认 `.yaml`。
- 不读取 `.gitignore`：项目包含哪些文件不应该取决于版本控制工具。
- 两种容易误会的情况给出警告 HS5102（不是错误，文件照常被忽略）：根目录下直接放着的 `*.hoshi`（应当放进 `scripts/`）；被跳过的符号链接——`scripts/` 中的，以及 `scripts`、`characters` 本身是符号链接的情况（否则整个目录无声地消失，只剩一个令人困惑的"入口不存在"）。
- `plugins/` 只发现顶层的 `.ts`、`.tsx` 入口，跳过 `.d.ts`；子目录和其他文件可以作为辅助模块导入。

`@data` 的路径相对于项目的 `data/` 目录（`@data visitors from "visitors.yaml"` → `data/visitors.yaml`）。数据表的读取与存在性检查随 M1 的无头运行器实现，不属于本包当前的范围。

---

## 4. 配置 `hoshi.config.ts`

### 4.1 执行方式

Node ≥ 24 通过同步加载钩子和 rolldown 转译项目内的 `.ts`、`.tsx`、`.mts`、`.cts`，覆盖配置、剧本函数、插件及其本地依赖，跳过 `node_modules`（D199）。支持 `enum` 和自动 JSX 运行时 `react/jsx-runtime`。Node 的相对导入要写扩展名，纯类型导入写 `import type`。配置导入失败报 HS5002。

配置文件是**声明**：默认导出一个对象，推荐用 `defineGame` 包一层以获得类型检查。

```ts
// hoshi.config.ts
import { defineGame } from '@hoshigraph/plugin-sdk'

export default defineGame({
  title: '放学后的雨',
  version: '0.1.0',
  entry: { label: 'start' },
  plugins: ['@hoshigraph/plugin-std-vn', '@hoshigraph/plugin-std-stage'],
  aliases: { hotspot: 'room.hotspot' },
  lint: { HS4101: 'off' },
})
```

- 配置是项目自己的代码，与 `vite.config.ts` 一样被信任，不做沙箱隔离；但它**不应该有副作用**（读写文件、访问网络、依赖环境变量）：开发服务器和编辑器可能在任何时候重新执行它，执行次数与时机都不是约定的一部分。
- `defineGame` 是恒等函数，只提供类型；加载器按结构校验默认导出，不要求一定经过 `defineGame`。
- 默认导出可以是 `Promise`：不支持。默认导出必须直接是对象（HS5003）。

### 4.2 字段

| 字段 | 类型 | 默认值 | 用途 |
|---|---|---|---|
| `id` | 非空字符串 | — | 游戏标识（M2 起用于存档目录、导出） |
| `title` | 非空字符串 | — | 游戏标题 |
| `version` | 非空字符串 | — | 游戏版本；作为 `gameVersion` 写入锁文件墓碑的 `removedIn` |
| `entry` | `{ label: 非空字符串 }` | `{ label: 'start' }` | 游戏入口（[03 §10.2](../../docs/03-runtime.md)）；玩法入口 `{ play }` 随 M6 支持 |
| `plugins` | 包名数组，不重复 | `[]` | 运行时插件（§6）；不能是相对或绝对路径 |
| `aliases` | `{ 短名: 全称 }` | `{}` | 解决短名冲突（[04 §3](../../docs/04-plugin-api.md)），合法性由注册表检查（HS2144） |
| `lint` | `{ HS41xx: 'off' \| 'info' \| 'warning' \| 'error' }` | `{}` | 改写 lint 级别（D83）；键必须是 lint 代码 |
| `screens` | `{ splash?: [{ src, duration?, skippable? }] \| false, title?: { background?, music? } \| false }` | 游戏包中为 `{ splash: false, title: {} }` | 开屏与标题（D169）；`title: false` 直接进入游戏 |
| `gallery` | `{ cg?: string[], music?: [{ asset, title }], endings?: { 名字: 显示名 } }` | 游戏包中为 `{ cg: [], music: [], endings: {} }` | CG 与曲目列表，以及结局的显示名；结局列表由 IR 收集，`endings` 只补充显示名（D197） |

- `screens` 与 `gallery` 中的素材使用 D162 逻辑名：相对 `assets/` 的路径、不写扩展名，拒绝绝对路径、URL 和 `..` 路径段；背景也可用保留颜色名。开屏 `duration` 是非负有限毫秒数，默认 3000；`skippable` 默认 `true`。
- 已知字段类型不对：HS5004，配置整体视为加载失败（§1）。错误一次全部报出，而不是遇到第一个就停。
- 未知的顶层字段：警告 HS5005，其余照常加载。以后的里程碑加入字段（`ai` 等）时扩充本表。
- 入口标签不存在：HS5006，由 `compileProject` 在编译成功后报告（§7）。编译器本身没有默认入口（D82）；默认值 `start` 只在这里。
- `gallery.endings` 中的名字没有任何 `@end` 使用：HS5007 警告，同样在编译成功后报告。

---

## 5. 角色 `characters/*.yaml`

每个文件定义一个角色，**角色名就是文件名**（不含 `.yaml`），必须是剧本的标识符（`[\p{L}_][\p{L}\p{N}_]*`），否则 HS5106 并跳过该文件。

```yaml
# characters/hina.yaml
name: 日菜
sprite:
  groups:
    outfit: [uniform, casual]
    face: [normal, smile, shy]
motions:
  peek: preset:peek_from_side
```

M1 校验显示名和绑定需要的字段，其余字段（`color`、`side_image`、`sprite.type`、`idle`、`voice`……）原样忽略，由 M2 的舞台补全规范：

| 字段 | 规则 |
|---|---|
| 文件 | YAML 1.2，顶层是映射；语法错误、重复键为 HS5104 |
| `name` | 可选，非空字符串 |
| `sprite.groups` | 可选，映射：组名（标识符）→ 属性名（标识符）的数组，可以为空数组 |
| 属性名 | 在同一个角色的所有组中唯一（HS5107）：`hina.shy` 只按名字查组，同名会让结果取决于组的顺序 |
| `motions` | 可选，映射：动作名（标识符）→ 任意值（M1 只用名字） |

字段不合法时报 HS5105，该角色不进入角色表。YAML 文件的诊断带有区间（指向出错的节点），这是唯一带区间的项目诊断。

结果：`characters[名字] = { name?, groups: sprite.groups ?? {}, motions?: motions 的键 }`（没有 `name` 或 `motions` 时省略对应键）。运行时投影为 `{name?, groups}`，通过 `ctx.characters` 读取（D143）。

---

## 6. 插件

### 6.1 来源

| 来源 | 写法 | 里程碑 |
|---|---|---|
| npm 包 | 配置的 `plugins` 列出包名 | M1 |
| 项目私有插件 | `plugins/*.ts`、`plugins/*.tsx`（单文件） | M2 |
| 套件带来的插件 | 套件清单的 `plugins` | M6 |

包插件按 §6.4–§6.6 加载。单文件插件默认导出的 `id` 须与文件名（去扩展名）相同，在包插件之后按文件名注册到同一宿主。版本固定为 `0.0.0`，可使用所有成功加载的包插件的服务，项目插件之间不能相互提供服务（D198）。

### 6.2 定位包

从根目录开始按 Node 的 `node_modules` 查找规则逐级向上找 `node_modules/<包名>/package.json`。**不经过包的 `exports`**：清单是 `package.json` 本身，很多包不在 `exports` 中暴露它。找不到时 HS5201。

### 6.3 清单

`package.json` 的 `hoshigraph` 字段（[04 §3](../../docs/04-plugin-api.md)）：

| 字段 | M1 的校验 |
|---|---|
| `kind` | 必须是 `'plugin'`；套件和风格包不能写进 `plugins` |
| `id` | 非空字符串；必须与 runtime 入口中 `definePlugin` 的 `id` 相同；语法由注册表检查（HS2141：必须是标识符，且不是 `core`） |
| `engine` | 必需，合法的 semver 范围 |
| `runtime` | 可选，相对路径，解析后必须在包目录内 |
| `dependsOn`、`optionalDependsOn` | 可选，`{ 插件id: semver 范围 }` |
| `provides` | 可选，服务名（标识符）的数组，不能重复（D132） |
| 其他字段 | M1 不校验（`permissions` 随 M3，D133） |

`package.json` 本身的 `version` 必须是合法的 semver 版本，它就是插件的版本。任何一项不合法：HS5202（`file` 指向该 `package.json`，路径相对根目录，可能以 `../` 开头），插件不加载。

### 6.4 加载 runtime 入口与注册

全部清单读完、排好顺序（§6.6）之后，按这个顺序逐个加载与注册，所以一个插件执行 `setup` 时，它依赖的插件都已经注册完毕（D129）：

1. 用 `import()` 加载 `runtime` 指向的模块。**runtime 入口必须能在没有 DOM 的 Node 中导入**：导入时不访问 `window`、`document`，渲染相关的对象只在 `mount` 等回调中通过 `ctx` 取得。这与 M1 的无头运行器、`plugin-sdk/testing` 的要求相同，不是额外的约束。导入失败：HS5203。
2. 默认导出按**结构**识别为插件定义：`{ id: string, setup: function }`。不使用 `instanceof` 或品牌标记，因为插件包可能自带一份打包进去的 `plugin-sdk`。
3. 交给 `core` 的插件宿主注册：`host.register(definition, { version, dependsOn, optionalDependsOn, provides })`，`setup(api)` 在这里执行唯一的一次。`setup` 必须同步：返回 thenable、抛出异常、同一种类同名重复注册、注册内容不合法（生命周期回调不是函数、切片名不属于本插件、切片初值不是 JSON……）、`id` 与清单不同，都是 HS5204，插件不加载。
4. 服务问题（D132：提供了没有声明的服务、声明了却没有提供、与别的插件提供同名服务、`use` 找不到服务或提供方不是声明的依赖）是 HS5210，**插件照常加载**：它的 schema 仍然参与编译，项目因为有错误而不能运行。
5. 宿主把注册内容投影成 `script` 的 `PluginSchemas`：只保留编译需要的字段，结果是纯数据（`toEqual` 可比、可以 JSON 序列化，供 `hoshi docs --json` 使用）。运行时成员（`run`、`call`、切片初值、服务……）进入宿主组装的 `PluginRuntime`（§6.8）。没有 `runtime` 部分的插件不注册，`schemas` 只有 `id` 与 `version`，但它的 id 与版本仍然算在 `content.plugins` 中。

注册接口在 M1 的范围见 [04 §4.1](../../docs/04-plugin-api.md)（D133）：

| 接口 | 进入 `PluginSchemas` 的内容 | 进入 `PluginRuntime` 的内容 |
|---|---|---|
| `api.command(name, def)` | `CommandSchema` 的字段 | 投影后的 schema 加生命周期回调 |
| `api.modifier(name, def)` | `ModifierSchema` 的字段 | — |
| `api.tag(name, def)` | `TagSchema` 的字段 | — |
| `api.motion(name, def)` | 名字 | — |
| `api.transition(name, def)` | 名字 | — |
| `api.fn(name, { minArgs, maxArgs?, effect?, call })` | `FunctionSchema` 的字段 | 函数 |
| `api.slice(name, { initial })` | — | 切片初值与所有者 |
| `api.provide` / `api.use` / `api.useOptional` | — | —（服务只在 `setup` 期间相互传递） |

### 6.5 兼容性检查

| 检查 | 诊断 | 插件是否仍然使用 |
|---|---|---|
| `engine` 不包含当前运行时版本（`core` 的 `RUNTIME_VERSION`） | HS5205 | 是 |
| 必需依赖不存在或没有加载成功 | HS5206 | 是 |
| 依赖（必需或可选）存在但版本不在范围内 | HS5207 | 是 |
| 依赖成环 | HS5208 | 是（成环的插件之间注册顺序按 §6.6，`use` 可能找不到服务而报 HS5210） |
| 同一个 `id` 出现在多个包中 | HS5209（`file` 指向后出现的包的 `package.json`） | 否：只保留配置中先出现的包，后出现的不导入、不执行 `setup` |

- 版本比较使用 semver 并开启 `includePrerelease`：预发布版本按普通版本参与范围比较（`1.1.0-beta.1` 满足 `^1.0.0`）。开发期间官方插件和引擎都是预发布版本，不开启时几乎所有范围都不成立。
- 兼容性问题都是错误，但插件的 schema 仍然参与编译：版本不符的插件很可能仍然能正确描述它的指令，拿掉它只会让每一行用到它的剧本再多报一个"未知指令"，掩盖真正的原因。加载失败（§6.2–§6.4）的插件才缺席。
- 可选依赖不存在时没有诊断。

### 6.6 顺序

`plugins` 按依赖拓扑序排列（必需依赖与存在的可选依赖都算边），没有先后约束的插件按 `id` 的码元序。成环的插件按 `id` 序排在所有可排序的插件之后。顺序与配置中 `plugins` 的书写顺序无关，因为插件也会来自套件和项目目录。

排序只用清单，在导入 runtime 入口之前完成，导入与注册按这个顺序进行（§6.4）。依赖"存在"指清单合法；之后导入或注册失败的插件同样算作缺失，依赖它的插件报 HS5206（与以前一样："不存在或没有加载成功"）。

### 6.7 组装 `BindEnvironment`

```ts
env = {
  registry: createRegistry(plugins.map((p) => p.schemas), config.aliases),
  characters,
  // assets 在 M1 不提供：资源的命名与查找规则随 M2 的资源管理确定，play / screen 名字的检查随 M3
}
```

### 6.8 运行准备 `runtimeOptions`

`Project.runtime` 是插件宿主组装的 `PluginRuntime`（D130）：

```ts
interface PluginRuntime {
  commands: Readonly<Record<string, CommandDefinition>>   // 键是全称 'vn.say'
  functions: Readonly<Record<string, FunctionDefinition>> // 键是剧本中的名字；多个插件同名的不进入
  slices: Readonly<Record<string, { initial: JsonValue; owner: string }>>
  plugins: Readonly<Record<string, string>>               // 成功注册的插件 id → 版本
}
```

`runtimeOptions(project, program)` 得到运行这个项目所需的、与宿主无关的那部分 `VmOptions`：

| 字段 | 来源 |
|---|---|
| `program` | 参数，`compileProject` 的结果 |
| `entry` | `config.entry` |
| `commands`、`functions`、`slices` | `project.runtime` |
| `data` | `program.data` 中的每个名字 → 读取 `data/<路径>`（D88）的 YAML，结果必须是 JSON 值 |
| `characters` | `project.characters` 投影为 `{角色id: {name?, groups}}`，不包含编译期动作名 |
| `game` | 配置有 `id` 时为 `{ id, version: config.version ?? '0.0.0' }`，否则没有 |
| `content` | `{ ir: IR 的 JSON 文本的 SHA-256 十六进制, data: canonicalJson(data) 的 SHA-256 十六进制, characters: canonicalJson(characters) 的 SHA-256 十六进制, logic?: 见下文, plugins: project.plugins 的 id → 版本 }`；没有数据表或角色时对应字段对 `{}` 计算，见 D143 与 [D140](../../docs/09-decisions.md) |
| `migrate` | `config.migrate` |

- `content.logic`（D190、D198）是 `logic/*.ts` 和单文件插件入口及其运行时依赖清单的 SHA-256 十六进制。清单用 `canonicalJson({ modules, packages })` 编码。`modules` 按项目相对路径排序，每项为 `[路径, 原始源码的 SHA-256]`，路径分隔符为 `/`。`packages` 每项为解析到的 `[包名, 版本]`，去重后按包名、版本排序。两者都包含间接导入，纯类型依赖不进入清单。两个目录都不存在时省略此字段，空目录按空清单计算。读档与重放时仅在双方都有此字段时比较它。生成器变更需要迁移存档时，由作者提升游戏版本。
- 种子、已读记录、持久状态、回滚容量、开发模式与宿主回调（`host`）由运行它的一方给出（`hoshi run`、测试工具、外壳）。
- 调用方负责在加载或编译有错误时不运行（`hoshi run` 与 `hoshi check` 用同样的判断）；`runtimeOptions` 只报告它自己的问题。
- 数据文件读取失败报 HS5101，不是合法的 YAML 报 HS5104，含有不能表示为 JSON 的值（时间戳、二进制、非有限数……）报 HS5108。映射的键可以是字符串或有限数字，数字键按"转为文字"变成字符串（`1:` → `"1"`，[02 §5](../../docs/02-script-language.md)）；其他类型的键、转换后重复的键（`1:` 与 `"1":`）同样报 HS5108，`file` 都指向该数据文件；有任何一个问题时不返回 `options`。

---

## 7. 编译 `compileProject`

1. 用 `readSource` 读取全部剧本与锁文件。读取按严格 UTF-8 解码，BOM 保留在文本中交给解析器；无法读取或不是合法 UTF-8 时报 HS5101。**只要有一个文件读取失败，或者 `files.unreadable` 不为空（`scripts/` 下有目录无法列出），就不编译**（结果中没有 `compile`）：缺了一个剧本，锁文件迁移会把它的全部实体当成已删除，产生墓碑甚至删除它的锁文件，`hoshi check` 写回之后这个文件的行 ID 就全部丢失。格式化器同样不会写无法读取的文件。
2. 调用 `compile({ files, locks, env, entry: config.entry, lint: config.lint, gameVersion: config.version })`。
3. 编译成功（`program` 存在）而 `program.labels` 中没有入口标签时，报 HS5006（`file: 'hoshi.config.ts'`）；`gallery.endings` 的每个名字不在 `collectEndings(program)` 中时，报 HS5007 警告。编译失败时不做这两项检查：没有程序就无法判断标签和结局是否存在。

`compileProject` 不写任何文件；写入是单独的阶段（§7.1）。

### 7.1 写入

```ts
function writeSource(root: string, path: string, text: string | null): Promise<ProjectDiagnostic[]>
function writeLocks(
  root: string,
  updates: LockUpdate[],            // compile.locks 或 resolveAmbiguity 的结果
  options?: { frozen?: boolean },
): Promise<ProjectDiagnostic[]>
```

- `writeSource` 原子替换：先写同目录下以 `.` 开头的临时文件（发现阶段会跳过它，§3），再改名覆盖；已有文件的权限位保留。`text` 为 `null` 时删除，文件本来就不存在不算错误。失败时报 HS5301，并删除本次调用创建的临时文件（同名的已有文件属于别的写入者，不删除）。
- `writeLocks` 按 `updates` 的顺序逐个调用 `writeSource`，一个失败不影响其他文件。`frozen` 时不写入，每个更新报 HS5302。
- 写入属于本包而不是 `cli`，因为开发服务器（M2）与编辑器（M4）同样要在编译成功后写入锁文件（契约 C5.6）。输出格式、`--frozen` 这个选项本身与交互仍属于 `cli`。

---

## 8. 诊断

代码段 HS5xxx 属于本包（各包的代码段见 [docs/02 §13](../../docs/02-script-language.md)）。代码、英文消息与级别集中在 [src/diagnostics.ts](src/diagnostics.ts)。项目诊断的级别固定，不能像 lint 那样改写。

| 代码 | 级别 | 含义 |
|---|---|---|
| HS5001 | 错误 | 当前目录及其上级都没有 `hoshi.config.ts` |
| HS5002 | 错误 | 配置文件无法加载（语法、导入失败、执行时抛出） |
| HS5003 | 错误 | 配置文件没有默认导出一个对象 |
| HS5004 | 错误 | 配置字段的值不合法 |
| HS5005 | 警告 | 未知的配置字段 |
| HS5006 | 错误 | 入口标签不存在 |
| HS5007 | 警告 | `gallery.endings` 写了没有 `@end` 使用的结局名 |
| HS5101 | 错误 | 文件无法读取或不是合法的 UTF-8 |
| HS5102 | 警告 | 被忽略的文件：根目录下的 `*.hoshi`、被跳过的符号链接（`scripts/` 中的，或 `scripts`、`characters` 本身） |
| HS5103 | 错误 | 单文件插件的 id 与文件名不一致 |
| HS5104 | 错误 | 角色文件不是合法的 YAML 映射 |
| HS5105 | 错误 | 角色字段不合法 |
| HS5106 | 错误 | 角色文件名不是标识符 |
| HS5107 | 错误 | 同一个角色的不同属性组中有同名属性 |
| HS5108 | 错误 | 数据文件中有不能表示为 JSON 的值 |
| HS5109 | 错误 | 逻辑模块导入失败或导出无效函数 |
| HS5201 | 错误 | 找不到插件包（`file` 指向 `hoshi.config.ts`，包名写在那里） |
| HS5202 | 错误 | 插件清单不合法 |
| HS5203 | 错误 | 插件 runtime 入口无法导入 |
| HS5204 | 错误 | 插件定义不合法（没有定义、`id` 不符、`setup` 抛出或异步、重复注册、注册内容不合法） |
| HS5205 | 错误 | 插件不兼容当前引擎版本 |
| HS5206 | 错误 | 缺少必需依赖 |
| HS5207 | 错误 | 依赖版本不在范围内 |
| HS5208 | 错误 | 插件依赖成环 |
| HS5209 | 错误 | 多个包或单文件插件使用了同一个 `id` |
| HS5210 | 错误 | 服务问题（D132） |
| HS5301 | 错误 | 文件无法写入或删除 |
| HS5302 | 错误 | `--frozen` 下锁文件需要更新 |
| HS5303 | 警告 | AGENTS.md 生成区过期，应运行 `hoshi agents sync` |
| HS5304 | 错误 | AGENTS.md 生成标记残缺、颠倒或重复 |
| HS5402 | 错误 | 截图浏览器启动失败或页面渲染出错 |

---

## 9. 目录

```
src/
├─ locate.ts       findProject
├─ discover.ts     discoverFiles（§3）
├─ source.ts       readSource（严格 UTF-8）
├─ config.ts       loadConfig 与字段校验（§4）
├─ characters.ts   loadCharacters（§5）
├─ plugins/        定位包、清单校验、排序、导入与注册、兼容性检查（§6）
├─ project.ts      loadProject、compileProject
├─ run.ts          runtimeOptions、数据 JSON 校验与内容哈希（§6.8）
├─ headless-test-support.ts / headless-fixture.test.ts  样例 01 路线枚举、重放及存档往返验收
├─ yaml.ts         角色与数据共用 YAML 解析及错误区间
├─ write.ts        writeSource、writeLocks（§7.1）
├─ diagnostics.ts  全部诊断代码、消息与级别
└─ __fixtures__/
   ├─ plugins/     压测样例用到的插件桩（工作区包）
   └─ projects/    由四份压测样例搭成的真实项目
```

## 开发模块与预设

`loadProject` 的可选 `loadModule(file)` 供开发服务器注入 Vite 的依赖缓存与重新加载能力，配置、插件入口和 `logic/*.ts` 共用；未注入时仍使用 Node 导入，`fresh` 为入口追加修订号。`logic/*.ts` 的普通导出按名字注册为只读函数，调用时仅传入 JSON 参数。`random(fn)` 或 `random(名字, fn)` 包装的导出注册为随机函数，首参为 `logic.<名字>` 分流，名字默认为导出名，其余参数由剧本传入；名称冲突交由既有 schema 诊断处理。浏览器 bundle 保留函数模块导入，不序列化函数。

`parsePreset(text)` / `serializePreset(preset)` 读写文档 11 §4 的 YAML：`from?`、`vars?`、`slices?`、`persistent?`，其中 `persistent` 是持久变量映射。拒绝重复 YAML 键、非 JSON 值和未知顶层字段；变量声明校验由 core 的 `validatePresetVars` / `applyPreset` 执行，CLI 与调试服务共用。

`presetPath(root, name)` 校验名称并定位 `.hoshi/presets/<name>.yaml`，`readPreset(root, name)` 读取并解析，`listPresets(root)` 返回排序后的预设名。

## Agent 协作

`readSource(root, path, { optional: true })` 用于读取可选的项目说明和插件片段；文件缺失时省略文本，其他读取或编码错误仍报 HS5101。

`projectCatalog(project)` 与 `commandIdentity(entry)` 投影编译器注册表，供 CLI、MCP 和说明生成器共用。`generateAgentsBlock(project)` 只使用已加载的项目快照和随包发布的 [英文语法速查](agents/syntax.md)，返回含首尾标记的完整生成区；`agentsSyntax` 提供同一份速查文字供新项目模板使用。

`updateAgents(project, mode)` 返回项目诊断。

- `sync` 创建或更新说明并补齐缺少的 CLAUDE.md。
- `reload` 仅更新已有且标记完整的 AGENTS.md。
- `check` 只检查已有且标记完整的生成区，过期时报 HS5303。

`compileProject(project, { path, text })` 按项目相对路径在内存中替换或新增一个剧本，返回全项目编译结果与诊断。和普通编译一样，锁更新只存在于结果中，调用方决定是否写入。MCP 的 `validate` 使用此入口。
