# HoshiGraph（星图）

插件优先、模型无关、跨端的 2D 剧情游戏制作器与游玩器。

用文本优先的剧本语言 `.hoshi` 写故事，用插件扩展玩法与外观，用可替换的 AI 服务生成素材，导出成独立游戏或放进 HoshiGraph 游玩器里玩。适合 galgame、推理审判、伪人识别 / 文书检查、点击解谜、对话驱动经营等剧情向 2D 游戏。

> **状态**：M1（语言与内核）开发中，尚不可用。路线图见 [docs/08-roadmap.md](docs/08-roadmap.md)。

## 设计文档

从 [docs/README.md](docs/README.md) 开始阅读。实现必须遵守 [核心契约](docs/12-core-contracts.md)。

## 开发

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
