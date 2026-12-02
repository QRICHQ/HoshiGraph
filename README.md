# HoshiGraph（星图）

插件优先、模型无关、跨端的轻 2D 游戏制作器与游玩器，首先面向 galgame。

用文本优先的剧本语言 `.hoshi` 写故事，用插件扩展玩法与外观，用可替换的 AI 服务生成素材，导出成独立游戏或放进 HoshiGraph 游玩器里玩。首先面向 galgame，也适合推理审判、伪人识别 / 文书检查、点击解谜、对话驱动经营、卡牌等**轻 2D 游戏**：以点击、选择、拖放、回合等离散交互为主，没有打斗和大量实时模拟（定义见 [docs/README.md](docs/README.md)）。

> **状态**：Web 预览版（M2），面向能写 `.hoshi` 的技术创作者，只承诺 galgame 做得好；接口在 1.0 之前仍会变化。路线图见 [docs/08-roadmap.md](docs/08-roadmap.md)。

## 快速开始

需要 Node 24。

```bash
npx @hoshigraph/cli@preview new my-game
```

```bash
cd my-game && npm run dev
```

`hoshi new` 生成一个可以直接游玩的小项目并安装依赖，`hoshi dev` 打开浏览器预览：保存剧本后画面按热更新规则保持位置与状态，按 `` ` `` 打开调试浮层（变量、跳转、预设、种子）。

| 做什么 | 怎么做 |
|---|---|
| 写剧情 | 编辑 `scripts/*.hoshi`，语法见 [02 剧本语言](docs/02-script-language.md)；`npx hoshi docs <指令>` 查询指令参数 |
| 检查 | `npx hoshi check`：编译、lint，并更新 `*.hoshi.lock`（不要手改） |
| 不开浏览器试玩 | `npx hoshi run --headless --choices 1,2`，输出台词记录与停下的位置 |
| 看画面 | `npx hoshi screenshot --at start --device phone`；`npx hoshi layout --at start --json` 给出精确的边界框 |
| 换外观 | 改 `theme/custom.css`，或用 `npx hoshi plugin new 名字 --template slot` 替换对话框组件 |
| 加指令或函数 | `npx hoshi plugin new 名字` 生成单文件插件；纯函数与随机函数写在 `logic/*.ts` |
| 发布 | `npx hoshi build` 导出静态网页到 `dist/`，放到任意静态 HTTP(S) 服务器 |

完整的命令说明见 [`hoshi` 命令行](packages/cli/README.md)，样例项目见 [examples/galgame-demo](examples/galgame-demo)。

### 和 AI agent 一起写

项目根目录的 `AGENTS.md`（Claude Code 通过 `CLAUDE.md` 读取它）写明了工作流、语法速查与已安装的指令，插件变化后由 `hoshi agents sync` 或 `hoshi dev` 自动更新。把 `hoshi mcp` 加入 agent 的 MCP 配置后，它可以查询指令、校验剧本、无头试玩、截图与导出布局：

```bash
claude mcp add hoshigraph -- npx hoshi mcp
```

```bash
codex mcp add hoshigraph -- npx hoshi mcp
```

## 设计文档

从 [docs/README.md](docs/README.md) 开始阅读。实现必须遵守 [核心契约](docs/12-core-contracts.md)。

## 参与开发

需要 Node 24 与 pnpm 10。

```bash
pnpm install
```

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

### 发布

`packages/*` 与 `plugins/*` 的 13 个包使用同一个版本号，与 `packages/core/src/version.ts` 的 `RUNTIME_VERSION` 和官方插件清单中的 `engine` 范围一起修改。工作区内的 `exports` 带有指向源码的 `@hoshigraph/source` 条件；发布时由 `publishConfig.exports` 替换为只含 `dist` 的版本，预览版发布到 `preview` 标签：

```bash
pnpm build && pnpm -r --filter "./packages/*" --filter "./plugins/*" publish
```

在线试玩由 `.github/workflows/pages.yml` 在推送到 `main` 时构建 `examples/galgame-demo` 并部署到 GitHub Pages。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `packages/script` | `.hoshi` 解析、编译、格式化 |
| `packages/core` | 运行时内核：剧情 VM、状态、存档与回滚、事件、时钟 |
| `packages/plugin-sdk` | 插件作者使用的类型与工具 |
| `packages/cli` | 命令行工具 `hoshi` |
| `docs/` | 设计文档与语法压测样例 |

## 许可证

[MIT](LICENSE)
