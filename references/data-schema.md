# 校验用 JSON 契约

离线校验器 `scripts/validate.mjs` 只认这两种文件，靠 `"type"` 分派。全部 UTF-8，无依赖。

## A. 段文件 `type: "segment"`

```json
{
  "type": "segment",
  "project": "当前项目",
  "episode": 4,
  "segment": "04-05",
  "title": "铃响之后",
  "declaredSeconds": 17,
  "status": "plan",
  "bindings": [
    { "name": "走廊", "nodeId": "node_demo_1", "kind": "scene" },
    { "name": "女主", "nodeId": "node_demo_2", "kind": "character", "voiceNodeId": "node_demo_3" },
    { "name": "神秘人", "nodeId": null, "voiceNodeId": null, "kind": "character", "status": "unbound-pending" }
  ],
  "shots": [
    {
      "id": "1",
      "start": 0,
      "end": 2.5,
      "lens": "65mm 女主近景",
      "action": "女主注视怪爪，右手食指靠近本人右侧的铃铛配饰。",
      "refs": ["走廊", "女主"],
      "lines": [
        { "speaker": "女主", "line": "合図したら、髪を引いて！", "gloss": "听我信号，把头发收回去！" }
      ],
      "prompt": "女主「合図したら、髪を引いて！」。声音与切点：命令干脆。"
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
| `bindings[].nodeId` | 否 | 画布 Node ID；无节点时写 `null`（需配 `status: "unbound-pending"`，降为 warning） |
| `bindings[].kind` | 是 | `character` / `prop` / `scene` / `other` |
| `bindings[].voiceNodeId` | 否 | 该角色的**声线**节点，必须与 `nodeId` 不同 |
| `shots[].id` | 是 | 镜号，段内唯一 |
| `shots[].start` / `end` | 是 | 秒，允许小数；`end > start` |
| `shots[].lines[]` | 否 | `speaker` 必须在 `bindings` 里；`line` 是**配音原文** |
| `shots[].refs[]` | 否 | 本镜点名要用的主体/场景，必须能在 `bindings` 里解析到 nodeId |
| `shots[].prompt` | 是 | 本镜**粘贴版**提示词（至少含台词句与切点）。完整分镜表原文留在 md，不重复塞进来 |

### 校验项（error / warning）

| 检查 | 级别 | 触发条件 |
| --- | --- | --- |
| 时间重叠 | error | `next.start < prev.end`（容差 0.001） |
| 时间空缺 | error | `next.start > prev.end` |
| 开头未对齐 | error | 第一镜 `start != 0` |
| 单镜时长为零/负 | error | `end <= start` |
| 总时长不符 | error | `declaredSeconds` 与 `last.end` 差 > 0.05 |
| 镜号重复 | error | `shots[].id` 重复 |
| 漏台词 | error | `lines[].line` 不是 `prompt` 的子串（逐字，含标点） |
| 说话人不在名册 | error | `speaker` 不在 `bindings` |
| 声线缺失 | error | speaker 对应 binding 无 `voiceNodeId`（`unbound-pending` 时降 warning） |
| 声线类型错 | error | 同一 `nodeId` 同时当形象与声线；或 `voiceNodeId == nodeId` |
| 引用错绑 | error | `refs[]` 的名字解析不到 nodeId |
| 悬空引用 | error | `prompt` 里 `{{node:xxx}}` 不在 `bindings` 的任何 nodeId 里 |
| Node ID 重复 | error | 两个 binding 用同一个 nodeId（同名声线除外） |
| 台词超时长 | warning | line 字符数 / 6.5 > 镜长 × 0.6 |
| 全段无台词 | warning | 整段没有 `lines` |
| 无台词镜不足 | warning | 有台词镜占比 > 2/3（即无台词镜 < 1/3） |

## B. 节点回读文件 `type: "node-verify"`

写入前快照 + 写入后回读 + 期望，三块放一个文件。

```json
{
  "type": "node-verify",
  "cliVersion": "x.y.z",
  "checkedAt": "2026-01-01T22:10:00+08:00",
  "snapshot": {
    "nodes": [
      { "nodeId": "node_abc", "model": "example-video-model", "duration": 17,
        "ratio": "16:9", "resolution": "720p", "count": 1, "refs": ["node_demo_1"] }
    ]
  },
  "readback": {
    "nodes": [
      { "nodeId": "node_abc", "model": "example-video-model", "duration": 17,
        "ratio": "16:9", "resolution": "720p", "count": 1, "refs": ["node_demo_1"],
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
| 参数漂移 | error | `model/duration/ratio/resolution/count` 任一与 snapshot 不同 |
| 引用丢失 | error | readback 的 `refs` 少了 snapshot 里的某个 ID |
| 新文缺失 | error | `mustContain` 任一字符串不在 readback `prompt` |
| 旧文仍在 | error | `mustNotContain` 任一字符串仍出现在 readback `prompt` |
| 回读无 prompt | warning | 有 `mustContain` 但 readback 没 `prompt` |

> 只比 `expect` 里点名的节点；`snapshot` 里有但 `expect` 没点的节点，只查参数漂移，不查文字。

## C. 命令行

```bash
node scripts/validate.mjs <file...>            # 人读报告
node scripts/validate.mjs --json <file...>     # JSON 报告
node scripts/validate.mjs --quiet <file...>    # 只输出结论行
node scripts/selftest.mjs                      # 自测
```

退出码：`0` 通过（可能有 warning）；`1` 有 error；`2` 用法或文件错误。

## 补充：名册检查

建议提供 rosterLine。校验器核对名册孤立引用及名册、shots[].prompt 里的显式声线标签。角色名须与 bindings[].name 一致。声线误指形象图或他人音频报 voice-label-mismatch。提供名册但发言者无可识别标签报 voice-label-missing 提醒复核。别名与实际素材类型需另查画布。
