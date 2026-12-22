# 影视导演

[入口](SKILL.md) 统筹剧集调度、文字分镜、表演和剪辑诊断。剧作结合 drama-screenwriter，镜头语言与获明确要求的白模预演结合 jimeng-director-aesthetic。

## 目录

- references/ 按入口选读工作流、导演设计、动作、摄影、提示词、审片、归档和画布规范。数据约定见[字段说明](references/data-schema.md)。
- references/upstream/ 提供[上游映射](references/upstream/INDEX.md)和[命令速查](references/upstream/recipes.md)。字段差异人工核对。
- cases/ [历史案例](cases/INDEX.md)，不继承案例设定。
- projects/〈项目〉/ 本地项目档案和数据，独立审阅包可不含此目录。
- scripts/ 用 `node scripts/selftest.mjs` 自测，`node scripts/validate.mjs <文件>` 核对分段或节点回读。通过不代表画面合格。

仅在用户授权范围内改画布，先快照后回读。生成和消费由用户自行提交。
