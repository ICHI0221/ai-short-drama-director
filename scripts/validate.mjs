#!/usr/bin/env node
/**
 * ai-short-drama-director 离线校验器（零依赖）
 *
 * 用法：
 *   node scripts/validate.mjs <file.json ...>
 *   node scripts/validate.mjs --json <file...>
 *   node scripts/validate.mjs --quiet <file...>
 *
 * 校验：
 *   segment      → 时间空缺/重叠/总时长、漏台词、引用错绑、声线类型
 *   node-verify  → 模型参数回读差异、新文/旧文断言、引用丢失
 *
 * 退出码：0 通过（可含 warning）；1 有 error；2 用法/文件错误。
 * 通过不代表可以生成，生成与花积分由用户本人决定。
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const EPS = 0.001;
const LEN_EPS = 0.05;
const CHARS_PER_SEC = 6.5;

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

/** 日语音节近似：去掉标点与空白后按字符计 */
function lineUnits(text) {
  return [...String(text || '').replace(/[、。！？!?…「」『』（）\s,.]/g, '')].length;
}

/* --------------------------------------------------------- segment 校验 */

export function validateSegment(seg, label = '') {
  const issues = [];
  const add = (i) => issues.push(i);
  const stats = { shots: 0, duration: 0, dialogueShots: 0, silentShots: 0, longestLineRatio: 0 };

  if (!seg || typeof seg !== 'object') {
    add(err('bad-input', '文件不是 JSON 对象'));
    return { label, type: 'segment', issues, stats };
  }
  if (seg.type !== 'segment') add(err('bad-type', `type 应为 "segment"，实际 "${seg.type}"`));

  const segName = seg.segment || seg.name || label;
  const where0 = segName ? `${segName}` : '';

  /* ---- bindings ---- */
  const bindings = Array.isArray(seg.bindings) ? seg.bindings : [];
  if (!bindings.length) add(err('no-bindings', '缺少 bindings（引用名册）', where0));

  const byName = new Map();
  const faceIds = new Map(); // nodeId -> name
  const voiceIds = new Map(); // voiceNodeId -> name

  for (const b of bindings) {
    const nm = b && b.name;
    if (!nm) { add(err('binding-no-name', 'bindings 有条目缺 name', where0)); continue; }
    if (byName.has(nm)) add(err('dup-binding-name', `名册重名：${nm}`, where0));
    byName.set(nm, b);

    const kind = b.kind;
    if (!['character', 'prop', 'scene', 'other'].includes(kind)) {
      add(err('binding-bad-kind', `${nm} 的 kind 非法：${kind}`, where0));
    }

    if (b.nodeId) {
      if (faceIds.has(b.nodeId)) add(err('dup-node-id', `Node ID 重复：${b.nodeId}（${faceIds.get(b.nodeId)} / ${nm}）`, where0));
      faceIds.set(b.nodeId, nm);
    } else if (b.status !== 'unbound-pending') {
      add(err('binding-no-node', `${nm} 没有 nodeId，也没标 status: unbound-pending`, where0));
    }

    if (b.voiceNodeId) {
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
  const characters = [...byName.values()].filter(b => b.kind === 'character')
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

    for (const ln of lines) {
      if (!ln || !ln.speaker) { add(err('line-no-speaker', '台词缺 speaker', where)); continue; }
      if (!ln.line || !String(ln.line).trim()) { add(err('line-missing-text', `${ln.speaker} 的台词缺 line 原文`, where)); continue; }

      const b = byName.get(ln.speaker);
      if (!b) {
        add(err('speaker-unbound', `说话人「${ln.speaker}」不在名册`, where));
      } else if (!b.voiceNodeId) {
        if (b.status === 'unbound-pending') add(warn('voice-missing', `${ln.speaker} 有声线未定（unbound-pending）`, where));
        else add(err('voice-missing', `${ln.speaker} 有台词但名册里没给声线节点`, where));
      }

      // 漏台词：逐字必须出现在本镜粘贴提示词里
      if (!prompt.includes(String(ln.line))) {
        add(err('line-missing', `台词未出现在本镜提示词：「${ln.line}」`, where));
      }

      // 台词超时长（近似，仅警告）
      const need = lineUnits(ln.line) / CHARS_PER_SEC;
      const ratio = dur > 0 ? need / dur : 9;
      if (ratio > stats.longestLineRatio) stats.longestLineRatio = round3(ratio);
      if (dur > 0 && need > dur * 0.6) {
        add(warn('line-too-long', `台词约需 ${round3(need)}s，占镜 ${Math.round(ratio * 100)}%（>60%）：${ln.line}`, where));
      }
    }

    /* {{node:...}} 占位符 */
    const re = /\{\{node:\s*([A-Za-z0-9_-]+)\s*\}\}/g;
    let m;
    while ((m = re.exec(prompt))) {
      if (!knownIds.has(m[1])) add(err('dangling-node-ref', `提示词引用了未绑定的节点 {{node:${m[1]}}}`, where));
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

  /* ---- 台词结构 ---- */
  if (stats.dialogueShots === 0) add(warn('no-dialogue', '整段没有台词（确认是有意无对白段）'));
  else if (stats.silentShots / stats.shots < 1 / 3 - EPS) {
    add(warn('silent-ratio', `无台词镜 ${stats.silentShots}/${stats.shots}，不足 1/3，密度会闷`));
  }

  /* ---- 段级占位符（名册行） ---- */
  if (typeof seg.rosterLine === 'string') {
    const re2 = /\{\{node:\s*([A-Za-z0-9_-]+)\s*\}\}/g;
    let m2;
    while ((m2 = re2.exec(seg.rosterLine))) {
      if (!knownIds.has(m2[1])) add(err('dangling-node-ref', `名册引用了未绑定节点 {{node:${m2[1]}}}`, where0));
    }
  }

  return { label, type: 'segment', issues, stats };
}

/* ------------------------------------------------------ node-verify 校验 */

const PARAM_FIELDS = ['model', 'duration', 'ratio', 'resolution', 'count'];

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

  // 快照里所有节点都必须能回读到
  for (const id of snap.keys()) {
    if (!back.has(id)) add(err('readback-missing', `回读里找不到节点 ${id}`, id));
  }

  for (const e of expect) {
    if (!e || !e.nodeId) { add(err('expect-no-id', 'expect 条目缺 nodeId')); continue; }
    const id = e.nodeId;
    stats.checked += 1;
    const b = back.get(id);
    if (!b) { add(err('readback-missing', `expect 指向的节点 ${id} 未回读到`, id)); continue; }

    const s = snap.get(id);
    if (!s) {
      add(err('no-baseline', `节点 ${id} 没有写入前快照，参数漂移无法比对`, id));
    } else {
      for (const f of PARAM_FIELDS) {
        if (JSON.stringify(s[f]) !== JSON.stringify(b[f])) {
          stats.drifted += 1;
          add(err('param-drift', `参数漂移 ${f}：快照 ${JSON.stringify(s[f])} → 回读 ${JSON.stringify(b[f])}`, id));
        }
      }
      if (Array.isArray(s.refs)) {
        const got = new Set(Array.isArray(b.refs) ? b.refs : []);
        for (const r of s.refs) {
          if (!got.has(r)) add(err('ref-lost', `引用丢失：${r} 不在回读的 refs 里`, id));
        }
      }
    }

    const prompt = typeof b.prompt === 'string' ? b.prompt : '';
    const mustContain = Array.isArray(e.mustContain) ? e.mustContain : [];
    const mustNotContain = Array.isArray(e.mustNotContain) ? e.mustNotContain : [];

    if ((mustContain.length || mustNotContain.length) && !prompt) {
      add(warn('no-prompt-readback', '回读没有 prompt 字段，新旧文断言无法执行', id));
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
  const files = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith('--')) continue;
    files.push(args[i]);
  }

  const results = [];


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
    console.error('用法: node scripts/validate.mjs [--json|--quiet] <file.json ...>');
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

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    process.exitCode = main(process.argv);
  } catch (e) {
    console.error(`校验器异常：${e && e.stack ? e.stack : e}`);
    process.exitCode = 2;
  }
}
