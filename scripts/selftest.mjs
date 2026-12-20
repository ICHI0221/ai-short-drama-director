#!/usr/bin/env node
/**
 * 校验器自测（零依赖，可离线运行）
 *   node scripts/selftest.mjs            # 全部用例
 *   node scripts/selftest.mjs --verbose
 *
 * 每个用例 = 一个已知坏掉的输入 + 期望命中的 code。
 * 自测通过只说明校验器能抓到这些错，不代表稿子能出片。
 */
import { validateSegment, verifyNodes } from './validate.mjs';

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
      { name: '女主', nodeId: 'node_heroine', kind: 'character', voiceNodeId: 'node_heroine_voice' },
      { name: '男主', nodeId: 'node_hero', kind: 'character', voiceNodeId: 'node_hero_voice' },
    ],
    shots: [
      {
        id: '1',
        start: 0,
        end: 3,
        lens: '65mm 近景',
        action: '女主开口',
        refs: ['走廊', '女主'],
        lines: [{ speaker: '女主', line: '今！', gloss: '现在！' }],
        prompt: '女主「今！」。声音与切点：铃响与喊声同拍。参考 {{node:node_scene}}。',
      },
      { id: '2', start: 3, end: 6, lens: '85mm 反应', action: '男主愣住', refs: ['男主'], lines: [], prompt: '无台词。只有环境声。' },
    ],
  };
}

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

/* ------------------------------------------------------------------- 用例 */

console.log('ai-short-drama-director · 校验器自测\n');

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
  s.shots[0].prompt = '女主说了句什么。声音与切点：铃响。';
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
  s.shots[1].refs = ['女配'];
  expectCode(validateSegment(s, 'unbound'), 'ref-unbound');
});

caseRun('声线缺失 → voice-missing', () => {
  const s = goodSegment();
  delete s.bindings[1].voiceNodeId;
  expectCode(validateSegment(s, 'no-voice'), 'voice-missing');
});

caseRun('声线类型错（声线既当形象） → voice-type', () => {
  const s = goodSegment();
  s.bindings[2].nodeId = 'node_heroine_voice';
  expectCode(validateSegment(s, 'voice-type'), 'voice-type');
});

caseRun('悬空节点引用 → dangling-node-ref', () => {
  const s = goodSegment();
  s.shots[0].prompt += ' 另见 {{node:node_ghost}}。';
  expectCode(validateSegment(s, 'dangling'), 'dangling-node-ref');
});

caseRun('Node ID 重复 → dup-node-id', () => {
  const s = goodSegment();
  s.bindings[2].nodeId = 'node_heroine';
  expectCode(validateSegment(s, 'dupnode'), 'dup-node-id');
});

caseRun('说话人不在名册 → speaker-unbound', () => {
  const s = goodSegment();
  s.shots[0].lines[0].speaker = '小精灵';
  expectCode(validateSegment(s, 'speaker'), 'speaker-unbound');
});

caseRun('台词超时长 → line-too-long（warning，非 error）', () => {
  const s = goodSegment();
  s.shots[1].lines = [{ speaker: '男主', line: 'あのさ、ちょっと待ってくれないか、今の話をもう一度聞かせてほしいんだ', gloss: '那个，能等一下吗，刚才的话我想再听一遍' }];
  s.shots[1].prompt = `男主「${s.shots[1].lines[0].line}」。`;
  const r = validateSegment(s, 'toolong');
  expectCode(r, 'line-too-long');
});

caseRun('无台词镜比例不足 → silent-ratio（warning）', () => {
  const s = goodSegment();
  s.shots[1].lines = [{ speaker: '男主', line: 'あ。', gloss: '啊。' }];
  s.shots[1].prompt = '男主「あ。」。';
  expectCode(validateSegment(s, 'silent'), 'silent-ratio');
});

/* ---- node-verify ---- */

function goodNodeDoc() {
  return {
    type: 'node-verify',
    cliVersion: 'test',
    snapshot: {
      nodes: [
        { nodeId: 'node_a', model: 'example-video-model', duration: 17, ratio: '16:9', resolution: '720p', count: 1, refs: ['node_scene'] },
      ],
    },
    readback: {
      nodes: [
        {
          nodeId: 'node_a', model: 'example-video-model', duration: 17, ratio: '16:9', resolution: '720p', count: 1,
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
  d.readback.nodes[0].model = 'example-video-model-v1';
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
  s.rosterLine = '女主{{node:node_heroine}}、女主{{node:node_heroine}}声线';
  expectCode(validateSegment(s, 'face'), 'voice-label-mismatch');
});
caseRun('正文不能指向另一人的音频', () => {
  const s = goodSegment();
  s.shots[0].prompt += '女主声线{{node:node_hero_voice}}';
  expectCode(validateSegment(s, 'swap'), 'voice-label-mismatch');
});
caseRun('名册漏声线及未知引用', () => {
  const s = goodSegment();
  s.rosterLine = '女主{{node:node_heroine}}、场景{{node:bad}}';
  const r = validateSegment(s, 'missing');
  expectCode(r, 'voice-label-missing');
  expectCode(r, 'dangling-node-ref');
});
caseRun('合法名册与多字角色名', () => {
  const s = goodSegment();
  s.rosterLine = '女主{{node:node_heroine}}、女主声线{{node:node_heroine_voice}}、男主{{node:node_hero_voice}}声线';
  const r = validateSegment(s, 'labels');
  expectClean(r);
  assert(!codes(r).includes('voice-label-missing'), '合法音频标签不应报漏绑');
});

/* ------------------------------------------------------------------- 汇总 */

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
