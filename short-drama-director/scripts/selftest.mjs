#!/usr/bin/env node
/**
 * 校验器自测（零依赖，可离线运行）
 *   node scripts/selftest.mjs            # 全部用例
 *   node scripts/selftest.mjs --verbose
 *
 * 每个用例 = 一个已知坏掉的输入 + 期望命中的 code。
 * 自测通过只说明校验器能抓到这些错，不代表稿子能出片。
 */
import { validateSegment, verifyNodes, checkUpstream } from './validate.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const verbose = process.argv.includes('--verbose');
let passed = 0;
const failures = [];

function codes(result) {
  return result.issues.map((i) => i.code);
}

function levels(result) {
  return {
    errors: result.issues.filter((i) => i.level === 'error').length,
    warnings: result.issues.filter((i) => i.level === 'warning').length,
  };
}

function caseRun(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failures.push({ name, message: e.message });
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function expectCode(result, code) {
  const c = codes(result);
  assert(c.includes(code), `期望命中 ${code}，实际 [${c.join(', ')}]`);
}

function expectError(result, code) {
  assert(result.issues.some(i => i.level === 'error' && i.code === code), '未拦截 ' + code + '，实际 ' + codes(result));
}

function expectClean(result, label = '') {
  const { errors } = levels(result);
  const c = codes(result);
  assert(errors === 0, `${label} 期望 0 error，实际 ${errors}：${c.join(', ')}`);
}

/* ---------------------------------------------------------------- 基准样本 */

function goodSegment() {
  return {
    type: 'segment',
    project: '自测',
    episode: 4,
    segment: 'T-01',
    title: '基准',
    declaredSeconds: 6,
    status: 'plan',
    bindings: [
      { name: '走廊', nodeId: 'node_scene', kind: 'scene' },
      { name: '铃音', nodeId: 'node_rin', kind: 'character', voiceNodeId: 'node_rin_voice' },
      { name: '林默', nodeId: 'node_lin', kind: 'character', voiceNodeId: 'node_lin_voice' },
    ],
    shots: [
      {
        id: '1',
        start: 0,
        end: 3,
        lens: '65mm 近景',
        action: '铃音开口',
        refs: ['走廊', '铃音'],
        lines: [{ speaker: '铃音', jp: '今！', zh: '现在！' }],
        prompt: '铃音「今！」。声音与切点：铃响与喊声同拍。参考 {{node:node_scene}}。',
      },
      { id: '2', start: 3, end: 6, lens: '85mm 反应', action: '林默愣住', refs: ['林默'], lines: [], prompt: '无台词。只有环境声。' },
    ],
  };
}

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

/* ------------------------------------------------------------------- 用例 */

console.log('short-drama-director · 校验器自测\n');

caseRun('两秒八步命中，分条标注也命中', () => {
  const s = goodSegment();
  s.shots[0].actionBeats = [{ start: 0, end: 2, jointSteps: 8 }];
  expectError(validateSegment(s), 'joint-step-overload');
  s.shots[0].actionBeats = [{ start: 1, end: 2, jointSteps: 4 }, { start: 0, end: 1, jointSteps: 4 }];
  expectError(validateSegment(s), 'joint-step-overload');
});

caseRun('两秒七步或八步分布超过两秒不做数值拦截', () => {
  const s = goodSegment();
  s.shots[0].actionBeats = [{ start: 0, end: 2, jointSteps: 7 }];
  s.shots[1].actionBeats = [{ start: 3, end: 5.1, jointSteps: 8 }];
  expectClean(validateSegment(s));
});

caseRun('精细操作与高速追打同拍或部分重叠拦截，相接放行', () => {
  const s = goodSegment();
  s.shots[0].actionBeats = [{ start: 0, end: 1, highSpeed: true, precision: true }];
  expectError(validateSegment(s), 'precision-speed-conflict');
  const fast = { start: 0, end: 1.5, highSpeed: true };
  s.shots[0].actionBeats = [fast, { start: 1.5, end: 2, precision: true }];
  expectClean(validateSegment(s));
  fast.end = 1.6;
  expectError(validateSegment(s), 'precision-speed-conflict');
});

caseRun('动作时段越镜、倒置、错误类型均拦截', () => {
  const s = goodSegment();
  for (const b of [null, { start: 0, end: 4 }, { start: 2, end: 1 }, { start: 0, end: 2, jointSteps: -1 }, { start: 0, end: 2, precision: 'false' }]) {
    s.shots[0].actionBeats = [b];
    expectError(validateSegment(s), 'action-beat-invalid');
  }
});

caseRun('普通参考同门开关冲突，不同门放行', () => {
  const s = goodSegment();
  const open = { name: '东门开', nodeId: 'open', kind: 'prop', exclusiveGroup: 'east' };
  s.bindings.push(open, { name: '东门关', nodeId: 'closed', kind: 'prop', exclusiveGroup: 'east' });
  expectError(validateSegment(s), 'reference-state-conflict');
  open.name = '西门开';
  open.exclusiveGroup = 'west';
  expectClean(validateSegment(s));
  open.exclusiveGroup = ' ';
  expectError(validateSegment(s), 'reference-group-invalid');
});

caseRun('整镜放得下但有效窗口不足，跨镜或并行标记不豁免', () => {
  const s = goodSegment();
  const line = s.shots[0].lines[0];
  Object.assign(line, { seconds: 1.2, usableSeconds: 0.8 });
  expectError(validateSegment(s), 'line-window-overrun');
  Object.assign(line, { spansCut: true, overlap: true });
  expectError(validateSegment(s), 'line-window-overrun');
  Object.assign(line, { seconds: 3.5, usableSeconds: 3.5 });
  expectClean(validateSegment(s));
  line.spansCut = false;
  expectError(validateSegment(s), 'line-window-invalid');
});

caseRun('标注发声窗口时必须有计时依据，零窗口不能发声', () => {
  const s = goodSegment();
  const line = { speaker: '铃音', text: '今！', usableSeconds: 0 };
  s.shots[0].lines = [line];
  expectError(validateSegment(s), 'line-window-invalid');
  line.seconds = 0.5;
  expectError(validateSegment(s), 'line-window-overrun');
  line.usableSeconds = 0.5;
  expectClean(validateSegment(s));
});

caseRun('基准样本应当 0 error', () => {
  const r = validateSegment(goodSegment(), 'base');
  expectClean(r);
  assert(r.stats.shots === 2, `统计镜数应为 2，实际 ${r.stats.shots}`);
});

caseRun('时间重叠 → time-overlap', () => {
  const s = goodSegment();
  s.shots[1].start = 2.5;
  expectCode(validateSegment(s, 'overlap'), 'time-overlap');
});

caseRun('时间空缺 → time-gap', () => {
  const s = goodSegment();
  s.shots[1].start = 3.5;
  s.shots[1].end = 6.5;
  expectCode(validateSegment(s, 'gap'), 'time-gap');
});

caseRun('总时长不符 → duration-mismatch', () => {
  const s = goodSegment();
  s.declaredSeconds = 12;
  expectCode(validateSegment(s, 'total'), 'duration-mismatch');
});

caseRun('未从 0 起算 → time-start', () => {
  const s = goodSegment();
  s.shots[0].start = 0.5;
  expectCode(validateSegment(s, 'start'), 'time-start');
});

caseRun('镜号重复 → dup-shot-id', () => {
  const s = goodSegment();
  s.shots[1].id = '1';
  expectCode(validateSegment(s, 'dup'), 'dup-shot-id');
});

caseRun('漏台词 → line-missing', () => {
  const s = goodSegment();
  s.shots[0].prompt = '铃音说了句什么。声音与切点：铃响。';
  expectCode(validateSegment(s, 'missing-line'), 'line-missing');
});

caseRun('提示词为空 → empty-prompt（warning）', () => {
  const s = goodSegment();
  s.shots[1].prompt = '';
  const r = validateSegment(s, 'empty');
  expectCode(r, 'empty-prompt');
  assert(levels(r).errors === 0, '空提示词应只是 warning');
});

caseRun('引用错绑（点名未连线） → ref-unbound', () => {
  const s = goodSegment();
  s.shots[1].refs = ['澪'];
  expectCode(validateSegment(s, 'unbound'), 'ref-unbound');
});

caseRun('声线缺失 → voice-missing', () => {
  const s = goodSegment();
  delete s.bindings[1].voiceNodeId;
  expectCode(validateSegment(s, 'no-voice'), 'voice-missing');
});

caseRun('声线类型错（声线既当形象） → voice-type', () => {
  const s = goodSegment();
  s.bindings[2].nodeId = 'node_rin_voice';
  expectCode(validateSegment(s, 'voice-type'), 'voice-type');
});

caseRun('悬空节点引用 → dangling-node-ref', () => {
  const s = goodSegment();
  s.shots[0].prompt += ' 另见 {{node:node_ghost}}。';
  expectCode(validateSegment(s, 'dangling'), 'dangling-node-ref');
});

caseRun('Node ID 重复 → dup-node-id', () => {
  const s = goodSegment();
  s.bindings[2].nodeId = 'node_rin';
  expectCode(validateSegment(s, 'dupnode'), 'dup-node-id');
});

caseRun('说话人不在名册 → speaker-unbound', () => {
  const s = goodSegment();
  s.shots[0].lines[0].speaker = '绵绵';
  expectCode(validateSegment(s, 'speaker'), 'speaker-unbound');
});

caseRun('台词超时长 → line-too-long（warning，非 error）', () => {
  const s = goodSegment();
  s.shots[1].lines = [{ speaker: '林默', jp: 'あのさ、ちょっと待ってくれないか、今の話をもう一度聞かせてほしいんだ', zh: '那个，能等一下吗，刚才的话我想再听一遍' }];
  s.shots[1].prompt = `林默「${s.shots[1].lines[0].jp}」。`;
  const r = validateSegment(s, 'toolong');
  expectCode(r, 'line-too-long');
});

caseRun('连续对白不按镜头比例报警', () => {
  const s = goodSegment();
  s.shots[1].lines = [{ speaker: '林默', jp: 'あ。', zh: '啊。' }];
  s.shots[1].prompt = '林默「あ。」。';
  const result = validateSegment(s);
  expectClean(result);
  assert(!codes(result).includes('silent-ratio'), '不应限制对白比例');
});

caseRun('14 秒单镜无对白且无资产', () => {
  const s = {type: 'segment', referenceFree: true, declaredSeconds: 14,
    shots: [{id:'1', start:0, end:14, prompt:'固定镜头，门下的光先被挡住，再亮起。'}]};
  const r = validateSegment(s);
  assert(!r.issues.length, JSON.stringify(r.issues));
});
function spokenSegment() {
  const s = goodSegment();
  s.shots[0].lines = [{speaker:'铃音', text:'小心！', seconds:0.7}];
  s.shots[0].prompt = '铃音「小心！」';
  return s;
}
caseRun('中文原声与旧日语格式各自通过', () => {
  expectClean(validateSegment(goodSegment()));
  const r = validateSegment(spokenSegment());
  expectClean(r);
  assert(r.stats.longestLineRatio === 0.233, '未采用试读时长');
});
caseRun('译文不可替代发声原文', () => {
  const s = spokenSegment();
  s.shots[0].lines[0] = {speaker:'铃音', zh:'小心！'};
  expectCode(validateSegment(s), 'line-no-text');
});
caseRun('两种原文冲突', () => {
  const s = spokenSegment();
  s.shots[0].lines[0].jp = '今！';
  expectCode(validateSegment(s), 'line-conflict');
});
caseRun('英文画外声不需要人物图', () => {
  const s = spokenSegment();
  s.bindings.push({name:'播报',kind:'voice',voiceNodeId:'node_pa'});
  s.shots[0].lines = [{speaker:'播报',text:'Last call.'}];
  s.shots[0].prompt = '广播 Last call.';
  const r = validateSegment(s);
  expectClean(r);
  expectCode(r, 'timing-unverified');
});
caseRun('纯画外声拒绝混用图像 ID', () => {
  const s = spokenSegment();
  s.bindings[1].kind = 'voice';
  expectCode(validateSegment(s),'voice-only-invalid');
});
caseRun('无外部参考时保留中文原声校验', () => {
  const s = spokenSegment();
  s.referenceFree = true;
  s.bindings = [{name:'铃音',kind:'character'}];
  for (const shot of s.shots) shot.refs = [];
  s.shots[0].lines[0].voiceMode = 'native';
  expectClean(validateSegment(s));
});
caseRun('同文两次只写一次报警', () => {
  const s = spokenSegment();
  s.shots[0].lines.push({...s.shots[0].lines[0]});
  expectCode(validateSegment(s),'line-missing');
});
caseRun('顺序对白累计超时，跨镜和同时发声另核', () => {
  const s = spokenSegment();
  s.shots[0].lines.push({speaker:'林默',text:'知道。',seconds:2.8});
  s.shots[0].prompt += '林默「知道。」';
  expectCode(validateSegment(s),'lines-overrun');
  for (const field of ['overlap','spansCut']) {
    const copy = clone(s);
    copy.shots[0].lines[1][field] = true;
    assert(!codes(validateSegment(copy)).includes('lines-overrun'), field);
  }
});
caseRun('不允许无参考模式夹带节点', () => {
  const s = spokenSegment();
  s.referenceFree = true;
  expectCode(validateSegment(s),'reference-mode-conflict');
});
caseRun('无外部音色的原生对白仍校验原句', () => {
  const s = spokenSegment();
  delete s.bindings[1].voiceNodeId;
  s.shots[0].lines[0].voiceMode = 'native';
  expectClean(validateSegment(s));
  s.shots[0].prompt = '沉默';
  expectCode(validateSegment(s),'line-missing');
});

caseRun('经当前安装路径调用 CLI 会实际执行', () => {
  const cli = join(dirname(process.argv[1]), 'validate.mjs');
  const r = spawnSync(process.execPath, [cli], {encoding:'utf8'});
  assert(r.status === 2 && r.stderr.includes('用法'), '未进入校验器主函数');
});

/* ---- node-verify ---- */

function goodNodeDoc() {
  return {
    type: 'node-verify',
    cliVersion: 'test',
    snapshot: {
      nodes: [
        { nodeId: 'node_a', model: 'seedance-2.5-flash', duration: 17, ratio: '16:9', resolution: '720p', count: 1, refs: ['node_scene'] },
      ],
    },
    readback: {
      nodes: [
        {
          nodeId: 'node_a', model: 'seedance-2.5-flash', duration: 17, ratio: '16:9', resolution: '720p', count: 1,
          refs: ['node_scene'], prompt: '纸下角离额头约两厘米，形成三角阴影。',
        },
      ],
    },
    expect: [{ nodeId: 'node_a', mustContain: ['离额头约两厘米'], mustNotContain: ['纸边卷起'] }],
  };
}

caseRun('节点回读基准应当 0 error', () => {
  expectClean(verifyNodes(goodNodeDoc(), 'node-base'));
});

caseRun('模型参数漂移 → param-drift', () => {
  const d = goodNodeDoc();
  d.readback.nodes[0].duration = 5;
  expectCode(verifyNodes(d, 'drift'), 'param-drift');
});

caseRun('模型被重置 → param-drift', () => {
  const d = goodNodeDoc();
  d.readback.nodes[0].model = 'seedance-2.0';
  expectCode(verifyNodes(d, 'reset'), 'param-drift');
});

caseRun('新文缺失 → new-text-missing', () => {
  const d = goodNodeDoc();
  d.readback.nodes[0].prompt = '纸边卷起。';
  expectCode(verifyNodes(d, 'newtext'), 'new-text-missing');
});

caseRun('旧文仍在 → old-text-present', () => {
  const d = goodNodeDoc();
  d.readback.nodes[0].prompt = '纸下角离额头约两厘米；纸边卷起。';
  expectCode(verifyNodes(d, 'oldtext'), 'old-text-present');
});

caseRun('引用丢失 → ref-lost', () => {
  const d = goodNodeDoc();
  d.readback.nodes[0].refs = [];
  expectCode(verifyNodes(d, 'reflost'), 'ref-lost');
});

caseRun('空核验清单应失败', () => {
  const d = goodNodeDoc();
  d.expect = [];
  expectCode(verifyNodes(d, 'empty-expect'), 'no-expect');
});

caseRun('回读缺失 → readback-missing', () => {
  const d = goodNodeDoc();
  d.readback.nodes = [];
  expectCode(verifyNodes(d, 'noreadback'), 'readback-missing');
});

caseRun('没有快照就不能声称校验过 → no-snapshot', () => {
  const d = goodNodeDoc();
  d.snapshot.nodes = [];
  expectCode(verifyNodes(d, 'nosnap'), 'no-snapshot');
});

caseRun('声线标签不能引用脸图，即使绑定表正确', () => {
  const s = goodSegment();
  s.rosterLine = '铃音{{node:node_rin}}、铃音{{node:node_rin}}声线';
  expectCode(validateSegment(s, 'face'), 'voice-label-mismatch');
});
caseRun('正文不能指向另一人的音频', () => {
  const s = goodSegment();
  s.shots[0].prompt += '铃音声线{{node:node_lin_voice}}';
  expectCode(validateSegment(s, 'swap'), 'voice-label-mismatch');
});
caseRun('名册漏声线及未知引用', () => {
  const s = goodSegment();
  s.rosterLine = '铃音{{node:node_rin}}、场景{{node:bad}}';
  const r = validateSegment(s, 'missing');
  expectCode(r, 'voice-label-missing');
  expectCode(r, 'dangling-node-ref');
});
caseRun('合法名册与多字角色名', () => {
  const s = goodSegment();
  s.rosterLine = '铃音{{node:node_rin}}、铃音声线{{node:node_rin_voice}}、林默{{node:node_lin_voice}}声线';
  const r = validateSegment(s, 'labels');
  expectClean(r);
  assert(!codes(r).includes('voice-label-missing'), '合法音频标签不应报漏绑');
});

/* ---- upstream 对账 ---- */

caseRun('上游对账：缺目录报 module-missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mdd-up-'));
  try {
    mkdirSync(join(dir, 'chuanzhang-dagang'), { recursive: true });
    writeFileSync(join(dir, 'chuanzhang-dagang', 'SKILL.md'), 'run node scripts/chuanzhang-dagang.mjs validate', 'utf8');
    const r = checkUpstream(dir, 'up-test');
    expectCode(r, 'module-missing');
    assert(r.stats.modules === 1, `应识别 1 个模块，实际 ${r.stats.modules}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

caseRun('上游对账：入口改名报 token-missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mdd-up2-'));
  try {
    const mods = ['chuanzhang-xiaoshuojiaoben', 'chuanzhang-dagang', 'chuanzhang-juese', 'chuanzhang-changjing', 'chuanzhang-gushiban', 'jimeng-canvas-drama-prompts', 'jimeng_canvas_segment_preflight', 'jimeng_canvas_node_edit_verification', 'dreamina-canvas-cli'];
    for (const m of mods) {
      mkdirSync(join(dir, m), { recursive: true });
      // 故意不写任何 token
      writeFileSync(join(dir, m, 'SKILL.md'), '# 空壳', 'utf8');
    }
    const r = checkUpstream(dir, 'up2');
    expectCode(r, 'token-missing');
    assert(r.stats.modules === 9, `应识别 9 个模块，实际 ${r.stats.modules}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------- 汇总 */

function auditCase(name, change, code) {
  caseRun(name, () => {
    const doc = goodNodeDoc();
    change(doc, doc.readback.nodes[0], doc.expect[0]);
    const r = verifyNodes(doc);
    if (!code) return expectClean(r);
    assert(r.issues.some(i => i.code === code && i.level === 'error'), code);
  });
}
auditCase('未点名模式漂移', d => {
  d.snapshot.nodes.push({nodeId:'extra', mode:'a'});
  d.readback.nodes.push({nodeId:'extra', mode:'b'});
}, 'param-drift');
auditCase('未点名引用丢失', d => {
  d.snapshot.nodes.push({nodeId:'extra', refs:['a']});
  d.readback.nodes.push({nodeId:'extra', refs:[]});
}, 'ref-lost');
auditCase('指定模式修改', (d,b,e) => { b.mode='b'; e.expectedParams={mode:'b'}; });
auditCase('批准值未生效', (d,b,e) => { e.expectedParams={mode:'b'}; }, 'param-drift');
auditCase('批准不豁免其他字段', (d,b,e) => { b.mode='b'; b.count=99; e.expectedParams={mode:'b'}; }, 'param-drift');
auditCase('参数拼写错误', (d,b,e) => { e.expectedParams={mod:'b'}; }, 'bad-expected-params');
for (const field of ['mustContain','mustNotContain']) {
  auditCase(field+' 缺正文', (d,b,e) => { delete b.prompt; delete e[field]; }, 'no-prompt-readback');
}
for (const wrong of [false,true]) caseRun('纯声线错绑='+wrong, () => {
  const s=goodSegment();
  s.shots[0].lines=[{speaker:'广播',text:'小心！',seconds:0.7}]; s.shots[0].prompt='广播「小心！」'; s.bindings.push({name:'广播',kind:'voice',voiceNodeId:'radio'});
  s.rosterLine='广播声线{{node:'+(wrong?'node_lin_voice':'radio')+'}}';
  const r=validateSegment(s);
  if (wrong) expectCode(r,'voice-label-mismatch');
  else { expectClean(r); assert(!r.issues.some(i=>i.code==='voice-label-missing' && JSON.stringify(i).includes('广播')), '误报'); }
});
caseRun('重复声线', () => {
  const s=goodSegment(); s.bindings[2].voiceNodeId=s.bindings[1].voiceNodeId;
  expectCode(validateSegment(s),'dup-voice-id');
});
caseRun('悬空名册只报一次', () => {
  const s=goodSegment(); s.rosterLine='{{node:unknown}}';
  assert(codes(validateSegment(s)).filter(c=>c==='dangling-node-ref').length===1,'重复报告');
});
caseRun('叙述区比喻或假人定格词 → direction-trap（仅 warning）', () => {
  const s=goodSegment();
  s.shots[1].prompt='林默脸色一沉，空气凝固，说完不动。';
  const r=validateSegment(s, 'trap');
  expectClean(r);
  expectCode(r, 'direction-trap');
});
caseRun('台词原文含比喻词与正常定机描述不误报 direction-trap', () => {
  const s=spokenSegment();
  s.shots[0].lines=[{speaker:'铃音',text:'空气凝固了',seconds:1.0}];
  s.shots[0].prompt='固定机位不动，铃音「空气凝固了」，衣袖微微晃动。';
  const r=validateSegment(s, 'no-false-trap');
  expectClean(r);
  assert(!codes(r).includes('direction-trap'), '不应误报台词或正常固定机位');
});

const total = passed + failures.length;
console.log(`\n${passed}/${total} 通过${failures.length ? `，${failures.length} 失败` : ''}`);
if (failures.length) {
  if (verbose) {
    for (const f of failures) console.log(`- ${f.name}: ${f.message}`);
  }
  process.exitCode = 1;
} else {
  console.log('校验器自测全绿。注意：这只证明校验器能抓到这些错，不代表稿子可以出片。');
}
