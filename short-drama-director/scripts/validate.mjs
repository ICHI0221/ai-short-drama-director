#!/usr/bin/env node
/**
 * short-drama-director 离线校验器（零依赖）
 *
 * 用法：
 *   node scripts/validate.mjs <file.json ...>
 *   node scripts/validate.mjs --json <file...>
 *   node scripts/validate.mjs --quiet <file...>
 *   node scripts/validate.mjs --upstream <已解压的短剧skill全套目录>
 *
 * 校验：
 *   segment      → 时间空缺/重叠/总时长、漏台词、引用错绑、声线类型
 *   node-verify  → 模型参数回读差异、新文/旧文断言、引用丢失
 *   --upstream   → 与上游 9 模块对账
 *
 * 退出码：0 通过（可含 warning）；1 有 error；2 用法/文件错误。
 * 通过不代表可以生成，生成与花积分由用户本人决定。
 */
import { realpathSync, readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const EPS = 0.001;
const LEN_EPS = 0.05;

// 视频模型容易按字面误解的比喻/心理词，及容易把人画成假人的定格词（参考 Emily2040/seedance-2.0 direction-traps.json，仅作叙述区 warning，不拦台词原文）。
const DIRECTION_TRAPS = [
  '脸沉下来', '脸色一沉', '脸色难看', '脸色一变', '目光如刀', '心里一紧', '空气凝固',
  '说完不动', '不再动', '全都不动', '没有人动',
  '顔が曇る', '顔が曇り', '目が泳ぐ', '空気が凍る', '誰も動かない',
  'his face fell', 'her face fell', 'his face darkens', 'her face darkens',
  'the air freezes', 'time stands still', 'nothing else in the frame moves', 'stay still for the whole shot',
];

function findDirectionTraps(prompt, lines) {
  let narration = prompt;
  for (const ln of lines) {
    const spoken = ln && (ln.text ?? ln.jp);
    if (typeof spoken === 'string' && spoken) narration = narration.replace(spoken, ' ');
  }
  const lower = narration.toLowerCase();
  return DIRECTION_TRAPS.filter((t) => lower.includes(t.toLowerCase()));
}


/* ------------------------------------------------------------------ utils */

function num(x) {
  return typeof x === 'number' && Number.isFinite(x) ? x : NaN;
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

function err(code, message, where) {
  return { level: 'error', code, message, where: where || '' };
}

function warn(code, message, where) {
  return { level: 'warning', code, message, where: where || '' };
}

// 实测/试读时长优先。单字计数只作显式速率或旧数据的粗估。
function lineDuration(line, text) {
  if (line.seconds != null) return num(line.seconds);
  const rate = line.charsPerSecond ?? (line.text == null && line.jp ? 6.5 : null);
  if (rate == null) return null;
  if (!(num(rate) > 0)) return NaN;
  return [...text.replace(/[\p{P}\s]/gu, '')].length / rate;
}

// 只检查显式标注的观看任务。相邻时段可交接，不能重叠抢视线。
function checkActionBeats(beats, st, en, where, add) {
  if (beats === undefined) return;
  if (!Array.isArray(beats)) {
    add(err('action-beat-invalid', 'actionBeats 须为数组', where));
    return;
  }
  const valid = [];
  for (const [i, b] of beats.entries()) {
    if (!(num(b?.start) >= st && num(b?.end) <= en && b.end > b.start)
        || (b.jointSteps !== undefined && !(Number.isSafeInteger(b.jointSteps) && b.jointSteps >= 0))
        || [b.highSpeed, b.precision].some(x => x !== undefined && typeof x !== 'boolean')) {
      add(err('action-beat-invalid', '第 ' + (i + 1) + ' 拍的镜内时段、步骤数或布尔标记无效', where));
      continue;
    }
    valid.push(b);
  }
  const fast = valid.filter(b => b.highSpeed);
  for (const b of valid) {
    if (b.precision && fast.some(f => f.start < b.end && b.start < f.end)) {
      add(err('precision-speed-conflict', b.start + '–' + b.end + 's 的精细操作与高速追打重叠', where));
    }
  }
  for (const b of valid) {
    if (!b.jointSteps) continue;
    // 合计同镜中完整落在两秒窗口内的步骤，避免分成两条标注后漏检。
    const count = valid.reduce((n, a) => n + (a.start >= b.start && a.end - b.start <= 2 + 1e-9 ? a.jointSteps || 0 : 0), 0);
    if (count >= 8) {
      add(err('joint-step-overload', '从 ' + b.start + 's 起两秒内有 ' + count + ' 个需依次辨认的关节步骤', where));
      break;
    }
  }
}

/* --------------------------------------------------------- segment 校验 */

export function validateSegment(seg, label = '') {
  const issues = [];
  const add = (i) => issues.push(i);
  const stats = { shots: 0, duration: 0, dialogueShots: 0, silentShots: 0, longestLineRatio: 0, untimedLines: 0 };

  if (!seg || typeof seg !== 'object') {
    add(err('bad-input', '文件不是 JSON 对象'));
    return { label, type: 'segment', issues, stats };
  }
  if (seg.type !== 'segment') add(err('bad-type', `type 应为 "segment"，实际 "${seg.type}"`));

  const segName = seg.segment || seg.name || label;
  const where0 = segName ? `${segName}` : '';

  /* ---- bindings ---- */
  const bindings = Array.isArray(seg.bindings) ? seg.bindings : [];
  if (!bindings.length && seg.referenceFree !== true) add(err('no-bindings', '缺少 bindings（引用名册）', where0));

  const byName = new Map();
  const exclusiveGroups = new Map();
  const faceIds = new Map(); // nodeId -> name
  const voiceIds = new Map(); // voiceNodeId -> name

  for (const b of bindings) {
    const nm = b && b.name;
    if (!nm) { add(err('binding-no-name', 'bindings 有条目缺 name', where0)); continue; }
    if (byName.has(nm)) add(err('dup-binding-name', `名册重名：${nm}`, where0));
    byName.set(nm, b);
    if (b.exclusiveGroup !== undefined) {
      const group = typeof b.exclusiveGroup === 'string' && b.exclusiveGroup.trim();
      if (!group) add(err('reference-group-invalid', nm + ' 的互斥组须为非空字符串', where0));
      else if (b.nodeId) {
        if (exclusiveGroups.has(group)) {
          add(err('reference-state-conflict', group + ' 互斥参考同时绑定：' + exclusiveGroups.get(group) + ' / ' + nm, where0));
        } else exclusiveGroups.set(group, nm);
      }
    }

    const kind = b.kind;
    if (!['character', 'prop', 'scene', 'other', 'voice'].includes(kind)) {
      add(err('binding-bad-kind', `${nm} 的 kind 非法：${kind}`, where0));
    }

    if (kind === 'voice' && (b.nodeId || (!b.voiceNodeId && b.status !== 'unbound-pending'))) {
      add(err('voice-only-invalid', nm + ' 的纯声线名册只能使用音频 ID，待定时标明 unbound-pending', where0));
    }
    if (b.nodeId) {
      if (faceIds.has(b.nodeId)) add(err('dup-node-id', `Node ID 重复：${b.nodeId}（${faceIds.get(b.nodeId)} / ${nm}）`, where0));
      faceIds.set(b.nodeId, nm);
    } else if (b.status !== 'unbound-pending' && seg.referenceFree !== true && !(b.kind === 'voice' && b.voiceNodeId)) {
      add(err('binding-no-node', `${nm} 没有 nodeId，也没标 status: unbound-pending`, where0));
    }

    if (b.voiceNodeId) {
      if (voiceIds.has(b.voiceNodeId)) add(err("dup-voice-id", nm+" 声线与 "+voiceIds.get(b.voiceNodeId)+" 重复："+b.voiceNodeId, where0));
      voiceIds.set(b.voiceNodeId, nm);
    }
  }

  // 声线类型错：同一 ID 既当形象又当声线；或声线即本身
  for (const b of bindings) {
    if (!b || !b.voiceNodeId) continue;
    if (b.voiceNodeId === b.nodeId) {
      add(err('voice-type', `${b.name} 的 voiceNodeId 与 nodeId 相同，声线不能当形象图`, where0));
    } else if (faceIds.has(b.voiceNodeId)) {
      add(err('voice-type', `${b.name} 的 voiceNodeId ${b.voiceNodeId} 被 ${faceIds.get(b.voiceNodeId)} 当形象图用`, where0));
    }
  }

  const knownIds = new Set([...faceIds.keys(), ...voiceIds.keys()]);

  /* ---- 名册行 / 悬空引用 ---- */
  // 对照明确的声线标签和实际引用。兼容画布把引用放到“声线”前的写法。
  const characters = [...byName.values()].filter(b => b.kind === 'character' || b.kind === 'voice')
    .sort((a, b) => String(b.name).length - String(a.name).length);
  const seenVoices = new Set();
  function checkLabels(text, where) {
    for (const m of text.matchAll(/(声线\s*[：:]?\s*)?\{\{node:\s*([\w-]+)\s*\}\}/g)) {
      const id = m[2];
      const tail = text.slice(m.index + m[0].length);
      if (!m[1] && !/^\s*声线(?!\s*[：:]?\s*\{\{node:)/.test(tail)) continue;
      const prefix = text.slice(0, m.index).trimEnd();
      const actor = characters.find(b => prefix.endsWith(b.name));
      if (!voiceIds.has(id) || (actor?.voiceNodeId && actor.voiceNodeId !== id)) {
        add(err('voice-label-mismatch', (actor?.name || '未识别角色') + '声线引用错误：' + id + '，应为 ' + (actor?.voiceNodeId || '已绑定音频'), where));
      } else if (actor) seenVoices.add(actor.name);
    }
  }
  if (typeof seg.rosterLine === 'string') {
    checkLabels(seg.rosterLine, where0);
    for (const m of seg.rosterLine.matchAll(/\{\{node:\s*([\w-]+)\s*\}\}/g)) {
      if (!knownIds.has(m[1])) add(err('dangling-node-ref', '名册引用未绑定节点 ' + m[1], where0));
    }
  }

  /* ---- shots ---- */
  const shots = Array.isArray(seg.shots) ? seg.shots : [];
  if (!shots.length) {
    add(err('no-shots', '缺少 shots'));
    return { label, type: 'segment', issues, stats };
  }
  stats.shots = shots.length;

  const ids = new Set();
  for (const s of shots) {
    const sid = s && s.id != null ? String(s.id) : '';
    const where = segName ? `${segName} 镜${sid || '?'}` : `镜${sid || '?'}`;
    if (!sid) add(warn('shot-no-id', '有镜头缺 id', where));
    else if (ids.has(sid)) add(err('dup-shot-id', `镜号重复：${sid}`, where));
    else ids.add(sid);

    const st = num(s.start);
    const en = num(s.end);
    if (Number.isNaN(st) || Number.isNaN(en)) {
      add(err('bad-time', 'start/end 不是数字', where));
      continue;
    }
    if (en <= st) add(err('nonpositive-shot', `时长不为正：${st}→${en}`, where));

    const dur = Math.max(0, en - st);
    checkActionBeats(s.actionBeats, st, en, where, add);
    const prompt = typeof s.prompt === 'string' ? s.prompt : '';
    checkLabels(prompt, where);
    if (!prompt.trim()) add(warn('empty-prompt', '提示词为空（粘贴版至少要含台词句与切点）', where));

    /* refs → 绑定 */
    if (Array.isArray(s.refs)) {
      for (const r of s.refs) {
        const b = byName.get(r);
        if (!b) {
          add(err('ref-unbound', `点名了「${r}」，名册里没有`, where));
        } else if (!b.nodeId && b.status !== 'unbound-pending') {
          add(err('ref-unbound', `点名了「${r}」，但它没有连节点`, where));
        } else if (!b.nodeId && b.status === 'unbound-pending') {
          add(warn('ref-pending', `「${r}」未绑定节点（已标 unbound-pending）`, where));
        }
      }
    }

    /* 台词 */
    const lines = Array.isArray(s.lines) ? s.lines : [];
    if (lines.length) stats.dialogueShots += 1;
    else stats.silentShots += 1;

    let sequentialTime = 0;
    let timedCount = 0;
    let searchFrom = 0;
    for (const ln of lines) {
      if (!ln || !ln.speaker) { add(err('line-no-speaker', '台词缺 speaker', where)); continue; }
      const spoken = ln.text ?? ln.jp;
      if (typeof spoken !== 'string' || !spoken.trim()) {
        add(err('line-no-text', ln.speaker + ' 缺发声原文 text（旧数据可用 jp）', where));
        continue;
      }
      if (ln.text != null && ln.jp != null && ln.text !== ln.jp) {
        add(err('line-conflict', ln.speaker + ' 的 text 与旧 jp 原文冲突', where));
      }

      const b = byName.get(ln.speaker);
      if (!b) {
        add(err('speaker-unbound', `说话人「${ln.speaker}」不在名册`, where));
      } else if (!b.voiceNodeId && ln.voiceMode !== "native") {
        if (b.status === 'unbound-pending') add(warn('voice-missing', `${ln.speaker} 有声线未定（unbound-pending）`, where));
        else add(err('voice-missing', `${ln.speaker} 有台词但名册里没给声线节点`, where));
      }

      // 在同一份输入中顺序查找，重复发声不能复用同一处文字。
      const at = prompt.indexOf(spoken, searchFrom);
      if (at < 0) add(err('line-missing', '原文缺失、次数不足或顺序不符「' + spoken + '」', where));
      else searchFrom = at + spoken.length;
      const need = lineDuration(ln, spoken);
      if (ln.usableSeconds !== undefined) {
        const available = num(ln.usableSeconds);
        if (!(available >= 0) || (ln.spansCut !== true && available > dur + 1e-9) || need == null) {
          add(err('line-window-invalid', '请核对连续发声窗口与台词计时依据「' + spoken + '」', where));
        } else if (need > available + 1e-9) {
          add(err('line-window-overrun', '台词约需 ' + round3(need) + 's，连续窗口仅 ' + available + 's「' + spoken + '」', where));
        }
      }
      if (need == null) { stats.untimedLines++; continue; }
      if (!Number.isFinite(need) || need <= 0) {
        add(err('line-timing-invalid', '试读秒数或字符速率须为正数', where));
        continue;
      }
      if (dur > 0) stats.longestLineRatio = Math.max(stats.longestLineRatio, round3(need / dur));
      if (ln.spansCut === true) continue;
      if (dur > 0 && need > dur + LEN_EPS) {
        add(warn('line-too-long', '单句约需 ' + round3(need) + 's，超过镜长，请核对跨镜延续「' + spoken + '」', where));
      }
      if (ln.overlap !== true) { sequentialTime += need; timedCount++; }
    }
    if (dur > 0 && timedCount > 1 && sequentialTime > dur + LEN_EPS) {
      add(warn('lines-overrun', '已计时的顺序对白至少需要 ' + round3(sequentialTime) + 's，尚未计入停顿', where));
    }

    /* {{node:...}} 占位符 */
    const re = /\{\{node:\s*([A-Za-z0-9_-]+)\s*\}\}/g;
    let m;
    while ((m = re.exec(prompt))) {
      if (!knownIds.has(m[1])) add(err('dangling-node-ref', `提示词引用了未绑定的节点 {{node:${m[1]}}}`, where));
    }

    /* 叙述区比喻/假人定格词提示（仅 warning，跳过发声原文） */
    const traps = findDirectionTraps(prompt, lines);
    if (traps.length) {
      add(warn('direction-trap', `含易被视频模型误解或僵硬定格的表述「${traps.join(' / ')}」，建议改写为可见动作或保留自然微动`, where));
    }
  }

  if (seg.rosterLine) {
    const speakers = new Set(shots.flatMap(s => Array.isArray(s.lines) ? s.lines.map(l => l?.speaker) : []));
    for (const name of speakers) {
      if (byName.get(name)?.voiceNodeId && !seenVoices.has(name)) {
        add(warn('voice-label-missing', name + '未找到明确声线标签，核实别名与正文音频', where0));
      }
    }
  }
  /* ---- 时间轴 ---- */
  const sorted = [...shots].filter((s) => !Number.isNaN(num(s.start)) && !Number.isNaN(num(s.end))).sort((a, b) => num(a.start) - num(b.start));
  if (sorted.length !== shots.length) add(warn('time-warn', '有镜头缺时间，时间轴检查不完整'));
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const d = round3(num(cur.start) - num(prev.end));
    if (d < -EPS) add(err('time-overlap', `时间重叠 ${Math.abs(d)}s：镜${prev.id} 结束 ${num(prev.end)}，镜${cur.id} 开始 ${num(cur.start)}`));
    else if (d > EPS) add(err('time-gap', `时间空缺 ${d}s：镜${prev.id} 结束 ${num(prev.end)}，镜${cur.id} 开始 ${num(cur.start)}`));
  }
  if (sorted.length) {
    const first = sorted[0];
    if (Math.abs(num(first.start)) > EPS) add(err('time-start', `第一镜未从 0 起算：${num(first.start)}`));
    const last = sorted[sorted.length - 1];
    stats.duration = round3(num(last.end) - num(first.start));
    if (num(seg.declaredSeconds) > 0) {
      const diff = round3(Math.abs(num(seg.declaredSeconds) - num(last.end)));
      if (diff > LEN_EPS) add(err('duration-mismatch', `申报 ${seg.declaredSeconds}s，实际 ${round3(num(last.end))}s（差 ${diff}s）`));
    }
  }

  if (stats.untimedLines) add(warn('timing-unverified', stats.untimedLines + ' 句缺试读时长，节奏待核', where0));
  if (seg.referenceFree === true && (bindings.some(b => b?.nodeId || b?.voiceNodeId) || shots.some(s => s?.refs?.length))) {
    add(err('reference-mode-conflict', '无参考模式与实际节点引用冲突', where0));
  }

  return { label, type: 'segment', issues, stats };
}

/* ------------------------------------------------------ node-verify 校验 */

const PARAM_FIELDS = ['model', 'mode', 'duration', 'ratio', 'resolution', 'count'];

export function verifyNodes(doc, label = '') {
  const issues = [];
  const add = (i) => issues.push(i);
  const stats = { checked: 0, drifted: 0 };
  if (!doc || typeof doc !== 'object') {
    add(err('bad-input', '文件不是 JSON 对象'));
    return { label, type: 'node-verify', issues, stats };
  }
  if (doc.type !== 'node-verify') add(err('bad-type', `type 应为 "node-verify"，实际 "${doc.type}"`));

  const snap = new Map();
  for (const n of (doc.snapshot && doc.snapshot.nodes) || []) {
    if (n && n.nodeId) snap.set(n.nodeId, n);
  }
  const back = new Map();
  for (const n of (doc.readback && doc.readback.nodes) || []) {
    if (n && n.nodeId) back.set(n.nodeId, n);
  }
  if (!snap.size) add(err('no-snapshot', '没有 snapshot.nodes —— 写入前必须先留只读快照'));
  if (!back.size) add(err('no-readback', '没有 readback.nodes —— 改完必须回读'));

  const expect = Array.isArray(doc.expect) ? doc.expect : [];
  if (!expect.length) add(err('no-expect', '缺少要核验的节点，无法比对'));

  const approved = new Map();
  for (const e of expect) {
    if (!e?.nodeId) { add(err('expect-no-id', 'expect 条目缺 nodeId')); continue; }
    const id = e.nodeId;
    if (approved.has(id)) add(err('dup-expect', '重复节点断言', id));
    const p = e.expectedParams === undefined ? {} : e.expectedParams;
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(f => !PARAM_FIELDS.includes(f))) {
      add(err('bad-expected-params', 'expectedParams 应只含可核验参数', id));
      approved.set(id, {});
    } else approved.set(id, p);
    if (!snap.has(id)) {
      add(err('no-baseline', '缺少写入前快照', id));
      if (!back.has(id)) add(err('readback-missing', '未回读到节点', id));
    }
  }
  for (const [id, s] of snap) {
    const b = back.get(id);
    if (!b) { add(err('readback-missing', '未回读到节点', id)); continue; }
    stats.checked++;
    const target = { ...s, ...approved.get(id) };
    for (const f of PARAM_FIELDS) {
      if (JSON.stringify(target[f]) !== JSON.stringify(b[f])) {
        stats.drifted++;
        add(err('param-drift', '参数漂移 '+f+'：期望 '+JSON.stringify(target[f])+'，回读 '+JSON.stringify(b[f]), id));
      }
    }
    const got = new Set(Array.isArray(b.refs) ? b.refs : []);
    for (const r of new Set(Array.isArray(s.refs) ? s.refs : [])) {
      if (!got.has(r)) add(err('ref-lost', '丢失引用 '+r, id));
    }
  }
  for (const e of expect) {
    const id = e?.nodeId;
    const b = back.get(id);
    if (!b) continue;
    const prompt = typeof b.prompt === 'string' ? b.prompt : '';
    const mustContain = Array.isArray(e.mustContain) ? e.mustContain : [];
    const mustNotContain = Array.isArray(e.mustNotContain) ? e.mustNotContain : [];

    if ((mustContain.length || mustNotContain.length) && !prompt.trim()) {
      add(err('no-prompt-readback', '回读没有 prompt 字段，新旧文断言无法执行', id));
      continue;
    }
    for (const t of mustContain) {
      if (!prompt.includes(t)) add(err('new-text-missing', `新文缺失：「${t}」`, id));
    }
    for (const t of mustNotContain) {
      if (prompt.includes(t)) add(err('old-text-present', `旧文仍在：「${t}」`, id));
    }
  }

  return { label, type: 'node-verify', issues, stats };
}

/* --------------------------------------------------------- upstream 对账 */

const UPSTREAM_MODULES = [
  { dir: 'chuanzhang-xiaoshuojiaoben', token: 'chuanzhang-xiaoshuojiaoben.mjs' },
  { dir: 'chuanzhang-dagang', token: 'chuanzhang-dagang.mjs' },
  { dir: 'chuanzhang-juese', token: 'chuanzhang-juese.mjs' },
  { dir: 'chuanzhang-changjing', token: 'chuanzhang-changjing.mjs' },
  { dir: 'chuanzhang-gushiban', token: 'chuanzhang-gushiban.mjs' },
  { dir: 'jimeng-canvas-drama-prompts', token: null },
  { dir: 'jimeng_canvas_segment_preflight', token: null },
  { dir: 'jimeng_canvas_node_edit_verification', token: null },
  { dir: 'dreamina-canvas-cli', token: 'dreamina-canvas' },
];

function collectMd(dir, out = [], depth = 0) {
  if (depth > 4 || !existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) collectMd(p, out, depth + 1);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

export function checkUpstream(root, label = 'upstream') {
  const issues = [];
  const add = (i) => issues.push(i);
  const stats = { modules: 0, files: 0 };

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    add(err('upstream-missing', `目录不存在：${root}`));
    return { label, type: 'upstream', issues, stats: { ...stats, checked: 0 } };
  }

  // 允许把包根目录（含同名中文目录）直接传进来
  let base = root;
  const entries = readdirSync(base).filter((n) => {
    try { return statSync(join(base, n)).isDirectory(); } catch { return false; }
  });
  const hasModules = entries.some((n) => UPSTREAM_MODULES.some((m) => m.dir === n));
  if (!hasModules && entries.length === 1) base = join(base, entries[0]);

  for (const m of UPSTREAM_MODULES) {
    const dir = join(base, m.dir);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      add(err('module-missing', `缺模块目录：${m.dir}`));
      continue;
    }
    const skill = join(dir, 'SKILL.md');
    if (!existsSync(skill)) add(warn('module-no-skill', `${m.dir} 缺 SKILL.md`));
    stats.modules += 1;

    if (m.token) {
      const mds = collectMd(dir);
      stats.files += mds.length;
      let hit = false;
      for (const f of mds) {
        let txt = '';
        try { txt = readFileSync(f, 'utf8'); } catch { continue; }
        if (txt.includes(m.token)) { hit = true; break; }
      }
      if (!hit) add(warn('token-missing', `${m.dir} 的文档里搜不到入口「${m.token}」，可能已改名（需人工确认，不要凭记忆写 flag）`));
    }
  }

  stats.checked = UPSTREAM_MODULES.length;
  return { label, type: 'upstream', issues, stats };
}

/* ------------------------------------------------------------------- main */

function render(result) {
  const errs = result.issues.filter((i) => i.level === 'error');
  const warns = result.issues.filter((i) => i.level === 'warning');
  const badge = errs.length ? 'FAIL' : warns.length ? 'WARN' : 'PASS';
  const out = [];
  out.push(`[${badge}] ${result.label}  (${result.type})  errors=${errs.length} warnings=${warns.length}`);
  if (result.stats && Object.keys(result.stats).length) {
    const s = Object.entries(result.stats).map(([k, v]) => `${k}=${v}`).join(' ');
    out.push(`        ${s}`);
  }
  for (const i of errs) out.push(`  ! ${i.code}${i.where ? ` @${i.where}` : ''}: ${i.message}`);
  for (const i of warns) out.push(`  ~ ${i.code}${i.where ? ` @${i.where}` : ''}: ${i.message}`);
  return out.join('\n');
}

function pickValidator(obj) {
  if (obj && obj.type === 'segment') return validateSegment;
  if (obj && obj.type === 'node-verify') return verifyNodes;
  if (obj && Array.isArray(obj.shots)) return validateSegment;
  if (obj && (obj.snapshot || obj.readback)) return verifyNodes;
  return null;
}

function main(argv) {
  const args = argv.slice(2);
  const jsonOut = args.includes('--json');
  const quiet = args.includes('--quiet');
  const upIdx = args.indexOf('--upstream');
  // --upstream 的取值是目录，不是待校验文件：遍历时跳过，且跳过它后面那个值
  const files = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--upstream') { i += 1; continue; }
    if (args[i].startsWith('--')) continue;
    files.push(args[i]);
  }

  const results = [];

  if (upIdx >= 0) {
    const root = args[upIdx + 1];
    if (!root) { console.error('用法: node scripts/validate.mjs --upstream <目录>'); return 2; }
    results.push(checkUpstream(resolve(root), `upstream:${basename(resolve(root))}`));
  }

  for (const f of files) {
    const p = resolve(f);
    if (!existsSync(p)) { console.error(`找不到文件：${f}`); return 2; }
    let obj;
    try { obj = JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
      console.error(`JSON 解析失败：${f} — ${e.message}`);
      return 2;
    }
    const fn = pickValidator(obj);
    if (!fn) { console.error(`未知文件类型（缺 type 或 shots/nodes）：${f}`); return 2; }
    results.push(fn(obj, basename(p)));
  }

  if (!results.length) {
    console.error('用法: node scripts/validate.mjs [--json|--quiet] <file.json ...>\n      node scripts/validate.mjs --upstream <目录>');
    return 2;
  }

  const totalErr = results.reduce((n, r) => n + r.issues.filter((i) => i.level === 'error').length, 0);
  const totalWarn = results.reduce((n, r) => n + r.issues.filter((i) => i.level === 'warning').length, 0);

  if (jsonOut) {
    console.log(JSON.stringify({ files: results, summary: { errors: totalErr, warnings: totalWarn, pass: totalErr === 0 } }, null, 2));
  } else if (quiet) {
    for (const r of results) {
      const e = r.issues.filter((i) => i.level === 'error').length;
      const w = r.issues.filter((i) => i.level === 'warning').length;
      console.log(`${e ? 'FAIL' : w ? 'WARN' : 'PASS'} ${r.label} errors=${e} warnings=${w}`);
    }
    console.log(`SUMMARY errors=${totalErr} warnings=${totalWarn}`);
  } else {
    console.log(results.map(render).join('\n\n'));
    console.log(`\nSUMMARY files=${results.length} errors=${totalErr} warnings=${totalWarn} ${totalErr ? 'FAIL' : 'PASS'}`);
    if (!totalErr) console.log('提示：校验通过不等于可以生成，提交与花积分由用户本人决定。');
  }

  return totalErr > 0 ? 1 : 0;
}

// 安装目录可能是指向工作区的联接。比较实际入口，避免 CLI 静默跳过。
const isMain = import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) {
  try {
    process.exitCode = main(process.argv);
  } catch (e) {
    console.error(`校验器异常：${e && e.stack ? e.stack : e}`);
    process.exitCode = 2;
  }
}
