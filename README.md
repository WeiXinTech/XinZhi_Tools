# XinZhi_Tools · 心织开放工具集

心织协作任务空间的公开客户端工具集：**xinzhi-cli（含随包 SDK）** 与 **xinzhi Skill**。

本仓库是干净的公开源码导出，不包含平台服务端、Web、桌面客户端、内部部署配置、业务数据或凭据。需求、内部方案与验收记录不在此维护。

## 公开包

| 包 | 目录 | 版本 | 主要许可 |
|---|---|---|---|
| [`@weixintech/xinzhi-cli`](packages/xinzhi-cli/) | `packages/xinzhi-cli/` | 0.1.2 | Apache-2.0（代码）；文档与 Skill 文本 CC-BY-4.0 |
| [`@weixintech/xinzhi-skill`](packages/xinzhi-skill/) | `packages/xinzhi-skill/` | 0.1.2 | CC-BY-4.0（Skill 文本与文档）；脚本 Apache-2.0 |

xinzhi-cli 是协作任务的命令行入口与随包 SDK；xinzhi Skill 是独立的 Agent Skill（`SKILL.md` + `references/`）。两个包各自使用独立 SemVer，当前同为 `0.1.2`。

## 本地构建与检查

要求 Node.js ≥ 22.14。

```sh
npm ci
npm run build
npm test
npm run verify:open-source
```

`npm run verify:open-source` 会跑许可/范围/包清单/敏感内容/发布 workflow 等门禁（要求 0 pending、0 fail）。

## 目录

- `packages/xinzhi-cli/` — xinzhi-cli 源码、测试、README 与随包 Skill；
- `packages/xinzhi-skill/` — xinzhi Skill 的规范源（`SKILL.md` + `references/*.md`）、生成器与测试；
- `opensource/` — 公开范围、许可与第三方声明、发布 checklist、开源检查脚本与 npm 发布 workflow 模板；
- `.github/workflows/publish-npm.yml` — S12 的 npm trusted publishing workflow；此时尚未触发；
- `LICENSE` / `LICENSE-CC-BY-4.0` — 代码与文本/Skill 的两份许可全文；
- `opensource/OPEN-SOURCE-SCOPE.md` — 完整公开/闭源边界与发布顺序。

公开仓库不包含 `apps/`、内部 `packages/contracts`、内部脚本与 `_wtx_ops` 证据。公开副本的 Skill 构建只校验 CLI 包内的 `SKILL.md`，不引用内部站点副本。

## 状态与发布

- 公开仓库 `WeiXinTech/XinZhi_Tools` 已于 2026-12-18 建立（S11）。
- `repository.url` 已指向本仓库；开源发布前门禁 `--release` 已通过。
- **GitHub Release `v0.1.0` 已从当前 main 重新发布**：<https://github.com/WeiXinTech/XinZhi_Tools/releases/tag/v0.1.0>（xinzhi-cli tgz sha256 `655dad19…`、xinzhi-SKILL.md `566a7441…`、SHA256SUMS）。旧 `v0.1.0` Release/tag 已删除，新 tag 指向含 `packages/xinzhi-cli` 的 main 提交。
- **GitHub Release `v0.1.2` 已发布**（2026-12-19）：<https://github.com/WeiXinTech/XinZhi_Tools/releases/tag/v0.1.2>（xinzhi-cli tgz sha256 `b08f5a04…`、xinzhi-SKILL.md `531a99e5…`、SHA256SUMS、release-manifest.json）。线上站点、capabilities、GitHub Release 附件与 manifest 四面同哈希。
- **npm 发布已取消**（2026-12-19 用户决定：没有 npm 账号，不发布 npm 包）；原 npm 相关待办已撤回。`publish-npm` workflow 暂时 disabled。
- 发布顺序与硬边界见 [`opensource/RELEASE-CHECKLIST.md`](opensource/RELEASE-CHECKLIST.md)。

## 许可

代码采用 Apache-2.0；文档与 Skill 文本采用 CC-BY-4.0。版权方为重庆未心科技有限公司（2026）。署名、第三方与商标说明见 [`opensource/NOTICE.md`](opensource/NOTICE.md)、[`opensource/THIRD_PARTY_NOTICES.md`](opensource/THIRD_PARTY_NOTICES.md)、[`opensource/TRADEMARK.md`](opensource/TRADEMARK.md)。
