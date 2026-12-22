# 校验用 JSON 契约

离线校验器 `scripts/validate.mjs` 只认这两种文件，靠 `"type"` 分派。全部 UTF-8，无依赖。

## A. 段文件 `type: "segment"`

新稿用 `{"speaker":"播报","text":"末班车已到站。","seconds":2.1}`。每句 text 是实际发声原文，支持任意语言。旧日语数据仍可用 jp，zh 仅为旧版审阅翻译，不当原文。text 与 jp 同时存在须一致。按实际输入中发声原文的顺序和次数登记，避免把译文放入正文。脚本只能匹配字符串，不能确认声音、身份表演或实际口型。

可选正数 seconds 为该句实测或试读秒数，来源另记。缺时可按明确提供的 charsPerSecond 粗估。仅旧 jp 缺时沿用每秒 6.5 个去标点字符的历史估算。overlap=true 的并行句不累加，spansCut=true 的跨镜句不做单镜超时判断，均需人工核窗口和停顿。无对白可省略 lines。

外部绑定默认保持旧校验。只有确认当前模式无外部参考时才写段级 referenceFree=true，名册可空或仅列无节点的发声者，不得夹带实际 ID。无人物图的外部画外音可用 kind=voice 与 voiceNodeId。仅明确采用模型原生声线时写句级 voiceMode=native，仍校验说话人和原文。

以下是旧项目的格式兼容示例。

```json
{
  "type": "segment",
  "project": "灵能百分零",
  "episode": 4,
  "segment": "04-05",
  "title": "铃响之后",
  "declaredSeconds": 17,
  "status": "plan",
  "bindings": [
    { "name": "走廊", "nodeId": "node_9rvaynfc8p", "kind": "scene" },
    { "name": "铃音", "nodeId": "node_c3e61y0ast", "kind": "character", "voiceNodeId": "node_wsasfn67zk" },
    { "name": "神秘人", "nodeId": null, "voiceNodeId": null, "kind": "character", "status": "unbound-pending" }
  ],
  "shots": [
    {
      "id": "1",
      "start": 0,
      "end": 2.5,
      "lens": "65mm 铃音近景",
      "action": "铃音注视怪爪，右手食指靠近本人右侧金铃。",
      "refs": ["走廊", "铃音"],
      "lines": [
        { "speaker": "铃音", "jp": "合図したら、髪を引いて！", "zh": "听我信号，把头发收回去！" }
      ],
      "prompt": "铃音「合図したら、髪を引いて！」。声音与切点：命令干脆。"
    }
  ]
}
```

### 字段规则

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `type` | 是 | 固定 `"segment"` |
| `segment` | 是 | 段号，如 `04-05`，用于报错定位 |
| `declaredSeconds` | 否 | 申报段长；给了就与最后 `end` 比，允许 0.05 秒误差 |
| `status` | 否 | `fact` / `plan` / `tbd`，仅用于报告，不参与判定 |
| `bindings[].name` | 是 | 引用名册里的名字，段内唯一 |
| `bindings[].nodeId` | 否 | 画布 Node ID。无参考模式和纯声线可不填。其他待绑定项写 `null`（需配 `status: "unbound-pending"`，降为 warning） |
| `bindings[].kind` | 是 | `character` / `prop` / `scene` / `other` / `voice` |
| `bindings[].voiceNodeId` | 否 | 该角色的**声线**节点，必须与 `nodeId` 不同 |
| `shots[].id` | 是 | 镜号，段内唯一 |
| `shots[].start` / `end` | 是 | 秒，允许小数；`end > start` |
| `shots[].lines[]` | 否 | `speaker` 必须在 `bindings` 里；`text` 为原文，兼容 `jp` |
| `shots[].refs[]` | 否 | 需要外部图像参考的主体/场景，必须能在 `bindings` 里解析到 nodeId。纯声线以 speaker 关联，无参考模式不填 refs |
| `shots[].prompt` | 是 | 本镜**粘贴版**提示词（至少含台词句与切点）。完整分镜表原文留在 md，不重复塞进来 |

### 可选的动作、参考与对白标注

每个独立模型节点用一段。已有段数据时可加以下标注，留在审阅端，不传入模型。缺省时脚本不推断，仍须按[交付拦截项](prompt-format.md)逐项审稿。

- `bindings[].exclusiveGroup` 为非空字符串。仅给同物、互斥且会同时生效的普通参考标同一组，如东门开图和关图都标 `east-door`。组内绑定多张图报 `reference-state-conflict`。不同物件、同态互补图、已核实分时生效的首尾帧不归入同一互斥组。
- `shots[].actionBeats` 示例为 `[{"start":0,"end":1.5,"highSpeed":true,"jointSteps":2},{"start":1.5,"end":2,"precision":true}]`。用段内绝对秒数，时段须在本镜内，结束晚于开始。可选布尔值 highSpeed 表示须跟读高速攻防，precision 表示须辨认精细操作。两者有时间交集报 `precision-speed-conflict`，首尾相接可用。jointSteps 是须依次认清的关节微动作数，非负整数，每步只记一次。同镜两秒内完整落入的标注合计达八步报 `joint-step-overload`。长拍里集中发生的动作要按实际时段标，跨镜另核。
- `shots[].lines[].usableSeconds` 为扣除必要停顿和不适用画面后该句连续可用的秒数，可为零。按上文计时优先级比较，优先用试读或实测。缺计时依据、窗口为负或非跨镜句窗口大于镜长报 `line-window-invalid`。所需时长超过窗口报 `line-window-overrun`，跨镜和并行句也检查。跨镜填实际贯通的窗口，画外音不扣无口型画面。

### 校验项（error / warning）

| 检查 | 级别 | 触发条件 |
| --- | --- | --- |
| 时间重叠 | error | `next.start < prev.end`（容差 0.001） |
| 时间空缺 | error | `next.start > prev.end` |
| 开头未对齐 | error | 第一镜 `start != 0` |
| 单镜时长为零/负 | error | `end <= start` |
| 总时长不符 | error | `declaredSeconds` 与 `last.end` 差 > 0.05 |
| 镜号重复 | error | `shots[].id` 重复 |
| 漏台词 | error | 发声原文在 prompt 中缺失、重复次数不足或顺序错误（逐字匹配） |
| 说话人不在名册 | error | `speaker` 不在 `bindings` |
| 声线缺失 | error | 未选择原生声线且 speaker 对应 binding 无 `voiceNodeId`（`unbound-pending` 时降 warning） |
| 声线类型错 | error | 同一 `nodeId` 同时当形象与声线；或 `voiceNodeId == nodeId` |
| 引用错绑 | error | `refs[]` 的名字解析不到 nodeId |
| 悬空引用 | error | `prompt` 里 `{{node:xxx}}` 不在 `bindings` 的任何 nodeId 里 |
| Node ID 重复 | error | 两个 binding 用同一个 nodeId（同名声线除外） |
| 台词计时 | warning | 单句或已计时的顺序发声合计超过镜长，或无试读时长和速率。对白镜比例只统计 |
| 易误解/定格表述 | warning | 提示词叙述区含比喻心理词或假人定格词（跳过发声原文，仅提示改写为可见动作） |

## B. 节点回读文件 `type: "node-verify"`

写入前快照 + 写入后回读 + 期望，三块放一个文件。

```json
{
  "type": "node-verify",
  "cliVersion": "x.y.z",
  "checkedAt": "2026-12-14T22:10:00+08:00",
  "snapshot": {
    "nodes": [
      { "nodeId": "node_abc", "model": "seedance-2.5-flash", "mode": "m2v", "duration": 17,
        "ratio": "16:9", "resolution": "720p", "count": 1, "refs": ["node_9rvaynfc8p"] }
    ]
  },
  "readback": {
    "nodes": [
      { "nodeId": "node_abc", "model": "seedance-2.5-flash", "mode": "m2v", "duration": 17,
        "ratio": "16:9", "resolution": "720p", "count": 1, "refs": ["node_9rvaynfc8p"],
        "prompt": "…改完的全文…" }
    ]
  },
  "expect": [
    { "nodeId": "node_abc", "mustContain": ["纸下角离额头约两厘米"], "mustNotContain": ["纸边卷起"] }
  ]
}
```

### 校验项

| 检查 | 级别 | 触发条件 |
| --- | --- | --- |
| 回读缺失 | error | snapshot 有、readback 没有该 nodeId |
| 参数漂移 | error | model/mode/duration/ratio/resolution/count 与目标值不同 |
| 引用丢失 | error | readback 的 `refs` 少了 snapshot 里的某个 ID |
| 新文缺失 | error | `mustContain` 任一字符串不在 readback `prompt` |
| 旧文仍在 | error | `mustNotContain` 任一字符串仍出现在 readback `prompt` |
| 回读无 prompt | error | 有任一非空文字断言列表而正文缺失、非字符串或空白 |

所有快照节点核参数和 refs 丢失，包括未点名节点。仅 expect 点名节点查文字。经用户批准后可用 expect[].expectedParams（例如 {"mode":"新模式"}）逐字段指定目标，其余沿用快照。不要从回读反推批准值。纯声线与人物均按姓名核声线标签，voiceNodeId 不可重复。

## C. 命令行

```bash
node scripts/validate.mjs <file...>            # 人读报告
node scripts/validate.mjs --json <file...>     # JSON 报告
node scripts/validate.mjs --quiet <file...>    # 只输出结论行
node scripts/validate.mjs --upstream <dir>     # 与上游 9 模块对账（见 references/upstream/INDEX.md）
node scripts/selftest.mjs                      # 自测
```

退出码：`0` 通过（可能有 warning）；`1` 有 error；`2` 用法或文件错误。

## V3 名册检查

建议提供 rosterLine。校验器核对名册孤立引用及名册、shots[].prompt 里的显式声线标签。角色名须与 bindings[].name 一致。声线误指形象图或他人音频报 voice-label-mismatch。提供名册但发言者无可识别标签报 voice-label-missing 提醒复核。别名与实际素材类型需另查画布。
