# 第三方与外部内容声明

适用对象：xinzhi-cli（`@weixintech/xinzhi-cli`）与 xinzhi Skill（`@weixintech/xinzhi-skill`），版本 0.1.0。

## 运行时依赖

两个 npm 包都没有第三方运行时依赖（`dependencies` 为空）。xinzhi-cli 只使用 Node.js 内置模块；`@weixintech/xinzhi-skill` 只分发 Skill 文本、参考文档和 README。

## 构建与测试使用的外部工具（不随 npm 包分发）

公开源码的构建和测试使用以下工具。它们没有被复制进本仓库，也不包含在发布的 tarball 中；许可与版权归各自项目所有：

| 工具 | 许可 | 项目地址 |
|---|---|---|
| TypeScript | Apache-2.0 | https://github.com/microsoft/TypeScript |
| tsx | MIT | https://github.com/privatenumber/tsx |
| `@types/node` | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| Node.js（运行时与测试执行器） | Node.js 自身许可 | https://nodejs.org/ |

可用 `node opensource/scripts/check-package-contents.mjs`（或 `npm pack --dry-run --json`）确认 tarball 不含这些工具、测试或构建脚本。

## 规范与文档链接

Skill 文本会以事实性引用方式提及下列公开标准，仅给出名称和链接，未复制其文档正文，也未使用其徽标：

- Agent Skills 规范 — https://agentskills.io/
- Model Context Protocol — https://modelcontextprotocol.io/
- OAuth 2.0 / PKCE — https://oauth.net/2/pkce/
- llms.txt — https://llmstxt.org/
- OpenAPI 3.1 — https://www.openapis.org/

## 生成内容

- `packages/xinzhi-xiezuo/src/generated-schema.ts` 中的 `GENERATED_SCHEMA_DIGEST` 是平台自身 `/schema` 响应内容的 SHA-256，不含第三方代码。
- 自包含的 `xinzhi-SKILL.md` 由 `packages/xinzhi-skill/` 的规范源生成，内容均为本项目原创。

如后续新增第三方依赖或复制第三方内容，必须在发布前补充对应版权与许可声明，并重新运行开源发布检查。
