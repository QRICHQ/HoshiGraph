<p align="center">
  <img src="assets/logo.png" width="160" alt="HoshiGraph 的标志：趴在摊开的书上仰望星星的女孩，书页上连着一串分岔的星座">
</p>

<h1 align="center">HoshiGraph 星页</h1>

<p align="center"><a href="../README.md">English</a> · 简体中文</p>

<p align="center">剧本像小说一样写，规则与画面交给代码：为 AI 协作设计的 galgame 引擎。</p>

---

<p align="center">
  <img src="assets/demo.jpg" alt="样例游戏《放学后的雨》：傍晚的街道上，日菜笑着说“最后一章我还没看。有点舍不得看完。”">
</p>

## 剧情与代码分离

剧本用 `.hoshi` 写，读起来就是小说。上面这一幕来自样例 [`examples/galgame-demo`](../examples/galgame-demo)：

```
hina.think: 然后，故事就跳到了很多年以后。
hina.smile: 最后一章我还没看。{w=0.3}有点舍不得看完。

我问她，如果是她，第三年会不会去。
```

剧本里不嵌入程序代码：除了台词，只有选项、跳转、条件、循环和简单的状态赋值这几种写法。凡是"怎么算"和"怎么画"，都写在剧本之外：

| 写在哪 | 写什么 |
|---|---|
| `scripts/*.hoshi` | 台词、选项、跳转、条件分支、简单的状态赋值 |
| `characters/*.yaml`、`@data` 数据表 | 角色的立绘分层与表情、可以被剧本遍历的数据 |
| `logic/*.ts` | 规则：生成、计算、判定，在剧本里像函数一样调用 |
| `plugins/*.ts` | 新的指令与文内标签、替换界面组件、整段玩法 |
| `theme/*.css` | 对话框、选项与系统画面的外观 |

例如每晚来访的人由规则随机生成，剧本只负责讲出来：

```ts
// logic/night.ts
import { random } from '@hoshigraph/plugin-sdk'

export const genNight = random((rng, night: number) =>
  rng.sample(['房东', '快递员', '邻居', '陌生人'], Math.min(night + 1, 4)),
)
```

```
# start
$ visitors = genNight(night)
@for v in visitors
    门铃响了。来的是{$v}。
@end
```

插件只给剧本增加**词汇**，不增加语法：程序写好一条 `@confetti` 指令，编剧照样写 `@confetti color=#ffd700`，`hoshi docs confetti` 告诉他有哪些参数。只要指令和函数的参数不变，规则改了、插件重写了，剧本一个字都不用动；改剧本也碰不到代码。两边各自热更新，各自检查。

这样的分工也让 AI 容易接手：剧本、规则和外观各有固定的位置，同一个种子总是得到同样的运行结果；`hoshi check`、无头试玩、截图与布局数据让 agent 写完就能自己检查，不必等人打开浏览器。见[和 AI agent 一起写](#和-ai-agent-一起写)。

这套分工首先用来做 galgame，也为推理审判、伪人识别、点击解谜、卡牌这类以点击、选择、回合为主的**轻 2D 游戏**留了位置：交互是离散的，状态小到可以随时存档、回滚，不需要物理引擎和帧级手感。

## 现在能做什么

- **写**：剧本、角色立绘的分层属性、选项与条件分支、多结局、`@data` 数据表；`logic/*.ts` 中的纯函数与按种子可复现的随机函数。
- **玩**：浏览器中游玩，存档 / 读档、滚轮回滚、历史记录、快进与自动、标题与设置画面；画面在 16:9、4:3、21:9 与手机上自动适配。
- **改**：只改 `theme/*.css` 就能换对话框和选项的外观；`plugins/*.ts` 里一个文件就是一个插件，可以加指令、文内标签，或者替换界面组件。
- **调**：保存剧本后预览热更新并尽量保持位置与状态；调试浮层可以查看和修改变量、跳到任意标签、应用状态预设、查看随机种子。
- **验**：`hoshi check` 编译与 lint，`hoshi run --headless` 不开浏览器试玩，`hoshi screenshot` 与 `hoshi layout` 给出某一句台词时的画面与布局。同样的能力通过 `hoshi mcp` 提供给 AI agent。

> **状态**：预览版，面向能读写 `.hoshi` 的技术创作者，只承诺 galgame 做得好。还没有发布到 npm，也还没有桌面游玩器与可视化编辑器；1.0 之前接口仍会变化。

## 试一试

需要 Node 24 与 pnpm 10。

```bash
git clone https://github.com/QRICHQ/HoshiGraph.git && cd HoshiGraph
```

```bash
pnpm install && pnpm build
```

先玩样例（5～10 分钟，三个结局）：

```bash
pnpm --filter @hoshigraph/example-galgame-demo dev
```

### 写自己的游戏

在仓库的 `examples/` 下新建一个项目，它会直接使用仓库里的引擎：

```bash
node packages/cli/dist/index.mjs new examples/my-game --no-install && pnpm install
```

```bash
cd examples/my-game && pnpm dev
```

浏览器里打开的预览会随保存更新，按 `` ` `` 打开调试浮层。之后在项目目录里用 `pnpm exec hoshi <命令>`：

| 做什么 | 怎么做 |
|---|---|
| 写剧情 | 编辑 `scripts/*.hoshi`，语法速查见 [syntax.md](../packages/project/agents/syntax.md)；`hoshi docs <指令>` 查询指令的参数 |
| 检查 | `hoshi check`：编译、lint，并更新 `*.hoshi.lock`（不要手改） |
| 不开浏览器试玩 | `hoshi run --headless --choices 1,2`：输出台词记录与停下的位置 |
| 看画面 | `hoshi screenshot --at start --device phone`；`hoshi layout --at start --json` 给出精确的边界框 |
| 换外观 | 改 `theme/custom.css`，或用 `hoshi plugin new 名字 --template slot` 替换对话框组件 |
| 加指令或函数 | `hoshi plugin new 名字` 生成单文件插件；函数写在 `logic/*.ts` |
| 导出 | `hoshi build`：静态网页导出到 `dist/`，放到任意静态 HTTP(S) 服务器 |

完整说明见 [`hoshi` 命令行](../packages/cli/README.md)。

### 和 AI agent 一起写

每个项目根目录都有 `AGENTS.md`（Claude Code 通过 `CLAUDE.md` 读取它），写明了工作流、语法速查和已安装的指令，插件变化后由 `hoshi dev` 或 `hoshi agents sync` 更新。在项目目录里把 `hoshi mcp` 加入 agent，它就能查询指令、校验剧本、无头试玩、截图：

```bash
claude mcp add hoshigraph -- pnpm exec hoshi mcp
```

```bash
codex mcp add hoshigraph -- pnpm exec hoshi mcp
```

## 文档

- 剧本语法速查：[packages/project/agents/syntax.md](../packages/project/agents/syntax.md)（也会写进每个项目的 `AGENTS.md`）
- 命令行 `hoshi`：[packages/cli/README.md](../packages/cli/README.md)
- 插件作者的类型与测试工具：[packages/plugin-sdk/README.md](../packages/plugin-sdk/README.md)
- 运行时内核、存档与确定性：[packages/core/README.md](../packages/core/README.md)

## 参与开发

```bash
pnpm check
```

| 命令 | 作用 |
|---|---|
| `pnpm build` | 构建所有包（Turborepo） |
| `pnpm typecheck` | 类型检查 |
| `pnpm test` | 运行测试（Vitest，直接从源码解析工作区内的包，无需先构建） |
| `pnpm lint` / `pnpm format` | Biome 检查 / 自动修复 |
| `pnpm check` | lint + 类型检查 + 测试 |

需要浏览器的测试（`hoshi screenshot`、端到端测试）会监听本地端口并启动 Chromium。

### 发布

`packages/*` 与 `plugins/*` 的 13 个包使用同一个版本号，与 `packages/core/src/version.ts` 的 `RUNTIME_VERSION` 和官方插件清单中的 `engine` 范围一起修改。工作区内的 `exports` 带有指向源码的 `@hoshigraph/source` 条件；发布时由 `publishConfig.exports` 替换为只含 `dist` 的版本，预览版发布到 `preview` 标签：

```bash
pnpm build && pnpm -r --filter "./packages/*" --filter "./plugins/*" publish
```

## 仓库结构

| 目录 | 内容 |
|---|---|
| `packages/script` | `.hoshi` 剧本语言：解析、编译、格式化 |
| `packages/core` | 运行时内核：剧情 VM、状态、存档与回滚、事件、时钟 |
| `packages/plugin-sdk` | 插件作者使用的类型与工具 |
| `packages/project` | 项目加载：配置、文件发现、角色、插件 schema（只在 Node 中运行） |
| `packages/runtime` | 浏览器外壳：把插件运行时、VM、舞台与界面组装成游戏 |
| `packages/stage` | PixiJS 舞台：图层、调和器、转场与动作 |
| `packages/ui-kit` | React 界面层：插槽、默认对话框与选项、系统画面、默认主题 |
| `packages/devtools` | 开发模式的调试浮层 |
| `packages/dev-server` | `hoshi dev` / `hoshi build` 背后的 Vite 服务、截图与布局 |
| `packages/cli` | 命令行工具 `hoshi` 与 `hoshi mcp` |
| `plugins/std-*` | 官方插件：`std-vn`（台词、选项、输入）、`std-stage`（背景、立绘、镜头、天气）、`std-audio`（音乐、音效、语音） |
| `examples/galgame-demo` | 样例游戏《放学后的雨》与端到端测试 |

## 许可证

[MIT](../LICENSE)。样例游戏的音乐、音效与语音来源见 [CREDITS](../examples/galgame-demo/assets/CREDITS.md)。
