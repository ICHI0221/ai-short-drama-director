# 上游 9 模块：能力入口与对账

上游模块独立维护，使用时定位用户提供的解压目录。命令见[速查](recipes.md)。

## 1. 入口映射

| # | 上游模块 | 它管什么 | 本 skill 里谁接 | 产物 |
| --- | --- | --- | --- | --- |
| 1 | `chuanzhang-xiaoshuojiaoben` | 小说 → 剧本 `script.json`（场次、节拍、台词） | `references/story-rules.md` | `script.json` |
| 2 | `chuanzhang-dagang` | 大纲 `outline.json`（人物档、场景、爽点、分集） | `references/story-rules.md` | `outline.json` |
| 3 | `chuanzhang-juese` | 角色 `cast.json`（外观锁、声线、资产图） | `projects/<p>/档案/cast.md` | `cast.json` |
| 4 | `chuanzhang-changjing` | 场景/道具 `art.json`（锚点、状态变体、白底提示词） | `档案/continuity.md` | `art.json` |
| 5 | `chuanzhang-gushiban` | 故事板 `storyboard.json`（段/镜/时长/构图字段） | `references/storyboard.md` + `data-schema.md` | `storyboard.json` |
| 6 | `jimeng-canvas-drama-prompts` | 画布提示词写法（固定块、喂法铁律、翻车记录） | `references/prompt-format.md` | 提示词 |
| 7 | `jimeng_canvas_segment_preflight` | 段前预检（名册、绑定、可见性、台时长） | `references/storyboard.md` + 校验器 | 预检结论 |
| 8 | `jimeng_canvas_node_edit_verification` | 节点编辑前后校验（快照/回读/三项断言） | `references/canvas.md` | 快照+回读 |
| 9 | `dreamina-canvas-cli` | 画布 CLI（认证、报价、恢复、时间轴、下载） | `references/canvas.md` | 命令与身份 |

## 2. 衔接契约

```text
outline.json ──(C编号/S编号/P编号)──> cast.json ──> art.json
      │                                    │
      └──> script.json ──(场次/节拍/台词)──> storyboard.json ──> 画布提示词 ──> CLI
```

- 编号是唯一契约：`C01` 人物、`S01` 场景、`P01` 道具、`B01` 爽点。**跨模块只认编号，不认名字**。
- 本项目的段文件（`projects/<p>/segments/*.json`）是**轻量对齐层**：只保留校验需要的字段（时间、台词、绑定、粘贴提示词），不复制上游 `storyboard.json` 的全部构图字段。需要完整字段时回上游生成，别在这里重造。
- 上游有、本 skill 没有的能力（`validate`/`checkup`/`render`/`export`、报价与恢复、时间轴组装）→ **直接调上游命令**，别重新实现。

## 3. 对账（每次同步前跑一次）

```bash
node scripts/validate.mjs --upstream <已解压目录>/短剧skill全套
```

自动检查两项：
1. 上表 9 个模块目录都在，且各有 `SKILL.md`（缺 → 报告 which is missing，不猜）。
2. 本 skill 声明为"上游有"的命令名，在对应模块 `SKILL.md` 里能搜到（例如 `node scripts/chuanzhang-dagang.mjs validate`）。
另由人工核对上游 schema.md 和本地 data-schema.md 的字段、类型和单位。脚本不检查字段漂移。

**规则冲突时**：
- 上游的**具体参数与字段**以它自己的 `schema.md` 为准（它会随 release 变）。
- 本地授权、事实分层与结果核验要求继续适用。
- 台词秒窗默认留在审阅区，精确对口或指定时间码除外。
- 发现冲突 → 记一条 `scope: general` 的纠错条目，别每次重新纠结。

## 4. 加载策略

- 默认**只读本 INDEX**；需要上游细节时再读对应模块的 `SKILL.md`（用 `@` 引用路径，不要让宿主整包预载）。
- 一次任务最多加载 1–2 个上游模块，避免规则互相打架。
- 上游 9 个模块各自带 `scripts/*.mjs` 与 `selftest.mjs`；要用就调它的，不要 fork 到本 skill 里。
