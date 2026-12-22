# 上游命令速查（只用已验证的写法；其余以模块自身 SKILL.md 为准）

> 版本随时会变：**先 `--help` / `schema`，再照抄**。以下仅作入口记忆，不作参数依据。

## 船长五件套（小说→大纲→角色→场景→故事板）

```bash
# 大纲：质量门 14 项 + 分阶段校验
node scripts/chuanzhang-dagang.mjs validate outline.json --stage skeleton|beats|full
node scripts/chuanzhang-dagang.mjs checkup outline.json

# 故事板：导出 Seedance 协议提示词（其余子命令跑 --help）
node scripts/chuanzhang-gushiban.mjs export --protocol seedance
```

- `chuanzhang-juese` / `chuanzhang-changjing` / `chuanzhang-xiaoshuojiaoben`：同构脚本 `scripts/<模块名>.mjs`，先 `node scripts/<模块名>.mjs --help`。
- 每个模块自带 `selftest.mjs`；怀疑环境问题时先跑自测，别怀疑自己的 JSON。

## 即梦画布 CLI

```bash
dreamina-canvas version --format json
dreamina-canvas schema node edit video --format json
dreamina-canvas node show --node-id <id> --format json
dreamina-canvas node ls --project-id <pid> --format json
dreamina-canvas operation wait <submitId> --project-id <pid> --format json
```

退出码语义：`10` = 停在报价后（节点已存、未扣费）；`20` = 等待超时（服务端可能仍在跑）。
两者都不是失败，**都不要再提交一次**。

## 不要做的事

- 不把上游 `storyboard.json` 的字段在本 skill 里重定义一遍（两份 schema 必然漂）。
- 不在本 skill 里 fork 上游脚本；要用就调它的。
- 不凭记忆写上游 flag；`schema` 说没有就是没有。
