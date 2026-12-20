# AI短剧导演 Skill（ai-short-drama-director）

> 让 AI Agent 像导演一样，管完整条 AI 短剧生产链：大纲 → 剧本 → 分镜 → 视频提示词 → 生成验收 → 纠错沉淀。

AI 视频最难的从来不是生成一镜，而是整集做下来不崩：角色换脸、动作糊成一团、台词和口型对不上、道具上一镜在左手下一镜没了、上一集的设定下一集全忘。靠堆提示词字数碰运气，抽卡抽到怀疑人生。

这个 Skill 把一套真实短剧生产里磨出来的导演工作法，沉淀成 Agent 能直接执行的规则：故事先讲因果，分镜先定验收标准，连续性有账可查，翻车有案例可对照。生成之前先把问题拦下来，而不是生成之后再抽一遍。

**适合谁**：用 AI 视频模型做短剧、漫剧、AI 短片的创作者；给 Agent 配短剧生产能力的开发者；受够了"提示词越写越长、效果越抽越差"的人。

## 核心能力

- **故事成立**：每个转折写得出因果链；每个角色只知道自己看得见、听得见的事，误判写成误判，不让人物替观众说真相。
- **分镜可拍**：全批排镜、按内容定时（不由目标秒数反推）、一镜一个情绪变化、台词不锁死秒窗，节奏为剧情服务。
- **动作结果可验收**：凡"碰到 / 抓住 / 绕住 / 揭开 / 擦过 / 递出"，先写一句能指认的结果句，再按"镜头简化 → 首尾帧 → 必要拆镜"的顺序选手段。附匿名翻车案例库（发丝缠腕变手镯、揭纸角不明显、擦伤位置漂移等），改动作先查案例再动手。
- **连续性不穿帮**：成片事实 / 计划 / 未定三分法，人物认知分账，道具、伤痕、配饰、光向逐段落点，跨集不靠记忆靠档案。
- **画布操作有边界**：只读快照 → 授权写入 → 回读校验；Agent 不自动生成、不花你的生成额度，提交永远由你本人决定。
- **离线校验器**：零依赖 Node 脚本，查时间轴空缺/重叠、漏台词、引用错绑、声线类型、节点参数漂移，交付前先自检一遍。

## 和普通提示词模板的区别

| | 提示词模板 | 本 Skill |
| --- | --- | --- |
| 管的范围 | 单镜怎么写 | 整集从故事到验收的完整链路 |
| 动作处理 | 形容词堆满，靠抽卡 | 先定可验收的结果句，再选实现手段 |
| 连续性 | 靠模型记忆 | 项目档案 + 事实分级 + 纠错库 |
| 失败之后 | 换个说法再抽 | 查翻车案例，提炼原因，沉淀成规则 |

## 目录结构

```text
SKILL.md            入口：硬规则 + 按任务加载的路由表
references/         按需加载的方法与流程
  workflow.md         全流程串讲
  story-rules.md      因果、人物认知、声线、类型节拍
  storyboard.md       排镜、定时、密度与连续性检查
  camera-density.md   构图与镜头细节分配
  prompt-format.md    视频生成提示词写法、引用名册
  action-results.md   动作结果可验收（三手段）
  performance.md      表演与对白
  natural-motion.md   肢体互动与接戏
  interaction.md      多人交互与信息揭示
  physics.md          接触、移动、道具状态
  canvas.md           画布节点：快照/授权/回读
  model-review.md     模型选型与付费前检查
  facts-vs-plan.md    成片事实/计划/未定三分法
  corrections.md      长期纠错库（项目/通用/单次三档）
  data-schema.md      校验用 JSON 字段说明
cases/              匿名翻车案例与整集复盘（检索用）
projects/_template/ 新项目档案模板（人物/事实/连续性/纠错/段文件样例）
scripts/
  validate.mjs      离线校验器（零依赖）
  selftest.mjs      校验器自测
```

## 安装

把本目录复制到你的 Agent 的 skills 目录下即可，例如：

```bash
git clone <本仓库地址>
cp -r ai-short-drama-director <你的-agent-skills-目录>/
```

不同 Agent 的 skills 目录位置不同（如 `~/.claude/skills/`、项目内 `skills/` 等），以你所用工具的文档为准。`SKILL.md` 头部的 `name` / `description` 决定触发时机；不需要构建，没有运行时依赖（校验脚本需要 Node.js）。

## 使用示例

```text
用 ai-short-drama-director 给我的短剧写第一集大纲：先定因果链和人物认知表，再分集。
用 ai-short-drama-director 把这一段剧本排成分镜表，18 秒内、3–4 镜，附每镜的验收句。
用 ai-short-drama-director 审这一集：因果、人物认知、节拍、时间轴有没有空档，问题逐条列。
这一镜发丝缠不住手腕，生成出来像手镯，用 ai-short-drama-director 的动作结果方法改。
```

新项目先复制 `projects/_template/` 建档案（人物认知、成片事实、连续性状态），再开始写分镜；缺档案时 Skill 会先要求建档。

## 校验脚本

```bash
# 校验一段分镜 JSON（时间轴/台词/引用绑定）
node scripts/validate.mjs projects/_template/segments/E01-01.example.json

# 机器可读输出
node scripts/validate.mjs --json <file.json>

# 校验器自身自测
node scripts/selftest.mjs
```

退出码：0 = 通过（可带 warning），1 = 有 error，2 = 用法/文件错误。**校验通过不等于可以生成**，提交与花费由用户本人决定。

## 许可证

MIT，见 [LICENSE](LICENSE)。
