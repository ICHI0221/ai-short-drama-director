# 即梦画布：只读快照 → 授权写入 → 回读校验

**没有明确授权，一个字都不写。** 写节点、改文字、`--run`、报价、花积分是四件不同的事，只有用户点名的那一件可以做。

## 0. 硬红线

| 动作 | 谁来做 |
| --- | --- |
| 读节点、读快照、读模型规格 | 可做（只读） |
| 改节点文字/参数 | **仅授权后**，且只改点名项 |
| 报价 `node quote` | 只读，不授权花费；用户要才做 |
| 生成/提交 `--run`、`--credit-ceiling`、`node confirm` | **用户本人** |
| 最后验收与提交生成 | **用户本人** |

- 节点编辑 ≠ 生成授权。改完停在这里，等用户。
- 不静默降 count / 分辨率 / 质量来"控制在预算内"。

## 1. CLI 按版本走，不凭记忆写参数

```bash
dreamina-canvas version --format json                      # 先记版本，写进快照 meta
dreamina-canvas schema node edit video --format json        # 只查叶子命令契约
dreamina-canvas node show --node-id <id> --format json      # 只读回读
dreamina-canvas node ls --project-id <pid> --format json    # 列节点拿 Node ID
```

规则：
- **flag 只信 `schema`/`--help` 的输出**，不照抄旧笔记；不同 release 的字段会变。
- 一次只查**叶子命令**（`schema node edit video`），不要拉整棵树。
- 文档/记忆与 `schema` 冲突时，以 `schema` 为准，并把差异记进 `corrections/general/`。
- 命令结果 schema 版本 `"2"`；`error.code` 是数值，`message` 英文摘要。

## 2. 写入前：只读快照（一次做完，批处理）

```bash
mkdir -p projects/<项目>/canvas
dreamina-canvas node show --node-id <n1> --node-id <n2> --format json \
  > projects/<项目>/canvas/snapshot-<段号>-<时间>.json
```

快照必须包含每个目标节点的：
`nodeId / model / duration / ratio / resolution / count / mode / prompt 全文 / references[] / upstreamNodeIds[] / savedDraftVersion`

三点：
1. **prompt 全文原样存**（含台词那几行）。改文字要和存档逐字对得上，凭记忆一定匹配不上。
2. 快照要落盘成文件（不是只看一眼），后面回读要跟它比。
3. 只快照本次要动的节点；不要把整块画布拖进来，也不要动通过的节点。

## 3. 授权：拿到一张"只改这些"的清单

写入前把清单写给用户确认，一句话说不清就不要开始：

```text
目标节点：<nodeId>（段05镜4）
只改：prompt 中「符纸按在额头」这一段文字 → 新文字见下
保持：model / duration / ratio / resolution / count / mode / references 原样
不做：不 run、不报价、不新建节点
```

以用户本次及此前对同一范围的明确授权为准。新范围另问。

## 4. 写入：显式带全保留字段

- 提示词局部更新可能把省略的字段**重置为默认**。所以：**要保留的字段全部显式再写一遍**，不要靠"省略即保留"。
- 替换文本要来自存档快照的**逐字**片段；长段优先用最小唯一锚点替换，避免整段重贴。
- 只改点名项；通过的节点一律不动（动了就是把已验证的正确设置再赌一次）。
- 需要修引用时，**不带 `--run`** 编辑已有节点，保留无关字段。

## 5. 写入后：回读三项，缺一不算过

对每个被改节点逐一确认：

1. **新文字在**（逐字命中）；
2. **旧文字不在**（旧句已消失，不是"新句追加在后面"）；
3. **参数没漂**：`model / duration / ratio / resolution / count / mode` 与快照一致（或等于用户新批准的取值）。

再看第四项（本次改到了引用相关文字时）：
4. `references[]` 与 `upstreamNodeIds[]` 仍指向原 Node ID；prompt 里的 `{{node:...}}` 仍对得上（`promptParts[].referenceIndex` 指向同一节点）。

```bash
dreamina-canvas node show --node-id <n1> --format json \
  > projects/<项目>/canvas/readback-<段号>-<时间>.json
node scripts/validate.mjs projects/<项目>/canvas/verify-<段号>.json
```

`verify-<段号>.json` 把 `snapshot`、`readback`、`expect` 三块放一起，校验器直接给出「参数漂移 / 新文缺失 / 旧文仍在 / 引用丢失」。格式见 `references/data-schema.md`。

**不许用"命令返回成功"代替回读。** 回读不过就说哪个节点没过、错在哪（模型被重置、替换没匹配上），修完再回读一次。

## 6. 失败与恢复（照表走，不重跑写命令）

| 观测 | 动作 |
| --- | --- |
| 保存响应丢失 | 先回读节点与草稿，带原 Node/update 身份重试；不要新建副本 |
| 已提交但结果未知 | 用**原 submitId** 只读 `operation status/wait`；不重放运行（重放会真实扣费） |
| `state=awaiting_confirmation`、退出码 10 | **节点已保存、没有扣费**。把金额交用户，不要当失败 |
| 等待超时、退出码 20 | 保留身份与原因；服务端可能仍在跑，继续观察同一 operation |
| 资源 `failed` | 停止等待，保留 operationRef / Resource ID / serviceCode 排查，不自动重提 |
| 错误码/限流 40012 / 20089 | 保留原身份只读核对；远端查不到 ≠ 可以重提 |

恢复只做只读观察；**任何重新提交都要用户重新点头。**

## 7. 交付时给什么

- 画布/项目身份，改动的 Node ID 列表；
- 快照与回读文件路径；
- 校验器结论（通过/哪项没过）；
- 明确一句：**尚未生成，等你检查后提交**。

## V3｜引用与版本复查

核对节点正文、promptParts 和 references。按 referenceIndex 还原实际引用，角色名后接形象图，角色名加声线后接本人音频。音频已经连线仍可能正文错指，检查别名、节点 ID、类型和顺序。离线脚本检查结构化名册与明确标签，不能替代画布回读。参数检查含模型、模式、时长、画幅、分辨率、数量。
 
重生成后按资源 ID、时间和用户选定版本取片，列表顺序不可靠。分别记当前草稿和已生成资源，不从现有草稿反推历史参数。积分方案见 references/model-review.md。
