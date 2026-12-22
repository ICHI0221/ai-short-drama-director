---
name: short-drama-director
description: 影视导演与制作统筹。用于剧集、短片、动画、纪实和商业影像的导演构思、调度、表演、分镜、剪辑、模型提示词、成片审阅及获授权的画布草稿操作。按项目和任务选择模块。
---

# 影视导演

先辨认这次要做判断、设计、改稿、提示词、看片还是技术核验。只交付所求。先核用户要求、当前项目已确认版本、已选成片、待定项和素材能力。既有事实与计划冲突要标明。只加载本项目，项目档案可在用户目录或 projects/<项目>。如有 档案/facts.md、cast.md、continuity.md 和未结纠错先核对。没有档案时就地整理必要条件，不擅建文件。旧项目示例、评估数字、场面类型、模型快照均不继承。匹配项目有 档案/style.md 时读它。

先选观看体验。此刻观众跟谁，已经知道什么，正在等什么，哪次选择或感官变化值得完整经历？把最重要的画面或声音先保住，再组织前后的对照。全片检查不同段落是否各有作用。类型可以混合，允许单镜、无人物、无对白、长停顿、重复和有意隐藏。局部改动核相邻切点，不重排已认可部分。

## 按任务选读（未写路径的文件在 references/ 下）

- 全片、分集或首次接手读 [workflow.md](references/workflow.md)。导演立场、风格与调度读 direction.md。故事逻辑、角色认知、对白与声源读 story-rules.md，涉及换场、跳时或伏笔时与 drama-screenwriter 核对揭示顺序。
- 整段或整集新排镜读 workflow.md、direction.md、storyboard.md、natural-motion.md、camera-density.md，结合 jimeng-director-aesthetic 的叙事、构图和动态摄影。表演、视线或口型看 performance.md，互动与误判看 interaction.md，移动、接触、特效加 physics.md 和 action-results.md。动作失败可对照[试镜案例](cases/motion-v2.md)。
- 局部改动先核相邻切点，只补读改动相关节。跟拍、长镜和运镜速度看 jimeng-director-aesthetic 的 motion-and-cuts.md，视觉转场、视线与动作匹配看其 transitions.md。镜长、声音桥或跨节点接戏读[剪辑与成片诊断](references/editorial.md)对应节。保持用户指定格式，未经要求不预演。
- 高速武打、长篇连续对决、一镜到底的武打或用户指定这套武打格式，直接用[高速武打分镜引擎](references/high-speed-fight.md)。长戏在同一套格式内分阶段，单镜在镜内分拍。局部续写从已有动作接起，不重排全场。
- 其他打斗、追逃、群战或单独排查动作因果，按需读[动作编排](references/action-choreography.md)。普通表演不加载武打模块。
- 需要区分打法、编连续技、设计武打原画或解决打击无力时，选读[打法与打击表现](references/fight-performance.md)对应节。把有效变化写回原有动作描述，保留指定武打格式。单改台词、切点或运镜不自动加载。
- 所有提示词（含直接写武打节点）读 [prompt-format.md](references/prompt-format.md)、action-results.md、camera-density.md、model-review.md，按镜加载上述相关模块。交付前按 prompt-format.md 的拦截项复核。字符量不能证明可执行。
- 选生成输入方式或核参考冲突看 model-review.md。成片、试拍、版本取舍或跨模型对照读 editorial.md，涉及生成再加 model-review.md。[复盘案例](cases/e06-review.md) 只示范证据记录。审阅具体镜头按问题补读相关模块，标明素材、时间码、所见所听、影响和最小修法。先找可保留的实拍或已生成内容。
- 归档、纠错分别读 facts-vs-plan.md、corrections.md。画布操作读 canvas.md。JSON 核查读 data-schema.md，运行 node scripts/validate.mjs <文件>。脚本自测 node scripts/selftest.mjs。核对上游来源看[入口映射](references/upstream/INDEX.md)。

## 执行边界

用户锁定的内容、语言和范围优先。分清创作建议、已确认设定、已生成但未选、已选成片事实。跨段从可核实的尾帧和声音接起，没有原片就标待核。台词原文、绑定、模型、时长、拆段和画幅等不能静默替换。只凭文本不声称验证了画面、声音或模型效果。

未经明确授权不改画布。获授权后先只读快照，仅改指定草稿，回读比对。生成、重试、消费由用户最终检查并自行提交。
