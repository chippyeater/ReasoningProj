import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: `export * from './src/components/workspacePresentation';
    export { default as ConflictCompare } from './src/components/ConflictCompare';
    export { default as HypothesisBoard } from './src/components/HypothesisBoard';
    export { InfoNode, InvestigationStatus } from './src/components/DesignSystem';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  define: { 'import.meta.url': JSON.stringify(new URL('../src/components/DesignSystem.tsx', import.meta.url).href) },
  external: ['react', 'react/*'],
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  createRequire(new URL('../package.json', import.meta.url)), mod, mod.exports);
const { canvasVisualLevel, workspaceInfoUnits, timelineUnits, ConflictCompare, HypothesisBoard, InfoNode, InvestigationStatus } = mod.exports;
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const makeUnit = (id, extra = {}) => ({ id, type: 'event', subtype: 'reported', title: id, content: `${id} 的陈述`,
  event_time: null, speaker: null, side: null, actor: null, target: null, related_issue: '押金争议',
  source_refs: [], created_at: '', ...extra });
const units = [makeUnit('source-a'), makeUnit('source-b', { related_issue: '其他争点' }),
  makeUnit('basis', { related_issue: null }), makeUnit('addressing', { related_issue: null }),
  makeUnit('unrelated', { related_issue: '其他争点' })];
const hypothesis = { id: 'hyp-a', content: '是否产生空置损失', judgment: 'unverified', work_status: 'active' };
const state = { hypotheses: [hypothesis], gaps: [{ id: 'gap-a', content: '核对交接时间', status: 'open', hypothesis_ids: ['hyp-a'],
  basis_info_unit_ids: ['basis'], addressing_info_unit_ids: ['addressing'] }],
  links: [{ id: 'link-a', hypothesis_id: 'hyp-a', info_unit_id: 'source-b', meaning: 'related' }], accepted_proposals: {} };

test('canvas zoom collapses small text and expands only the focused node at the detail threshold', () => {
  assert.equal(canvasVisualLevel(.69, 3, true), 0);
  assert.equal(canvasVisualLevel(.7, 3, true), 1);
  assert.equal(canvasVisualLevel(.89, 2, false), 1);
  assert.equal(canvasVisualLevel(.9, 3, true), 2);
  assert.equal(canvasVisualLevel(1.14, 3, true), 2);
  assert.equal(canvasVisualLevel(1.15, 2, true), 3);
  assert.equal(canvasVisualLevel(1.15, 3, false), 2);
  assert.equal(canvasVisualLevel(1, 1, false), 1);
});

test('all views scope shared sources to the issue, visible nodes and reasoning references without copying', () => {
  const result = workspaceInfoUnits(units, '押金争议', [], state);
  assert.deepEqual(result.map(unit => unit.id), ['source-a', 'source-b', 'basis', 'addressing']);
  assert.equal(result[0], units[0]);
  assert.equal(units.length, 5);
});

test('timeline retains unknown and relative times without assigning invented dates', () => {
  const events = [makeUnit('relative', { event_time: '3月8日前' }), makeUnit('late', { event_time: '2026-03-08' }),
    makeUnit('unknown'), makeUnit('early', { event_time: '2026-01-02' }), makeUnit('position', { type: 'position' })];
  assert.deepEqual(timelineUnits(events).map(unit => unit.id), ['early', 'late', 'relative', 'unknown']);
  assert.equal(events[0].event_time, '3月8日前');
});

test('different statements do not create a conflict without an existing relation; confirmation stays unavailable', () => {
  const props = { units: units.slice(0, 2), issue: '押金争议', onOpen() {}, onEditRelation() {} };
  const empty = render(ConflictCompare, { ...props, relations: [] });
  assert.match(empty, /暂无冲突关联/);
  assert.doesNotMatch(empty, /lw-compare-table/);
  const html = render(ConflictCompare, { ...props, relations: [{ id: 'r', source_id: 'source-a', target_id: 'source-b',
    relation_type: 'contradict', certainty: 'inferred', rationale: '两条陈述待核查', evidence_unit_ids: [] }] });
  assert.match(html, /推断关联/);
  assert.match(html, /disabled=""[^>]*title="确认冲突接口尚未实现"/);
  assert.doesNotMatch(html, /AI 标记|已确认冲突/);
});

test('turning off a relation type removes its connector while retaining source, hypothesis and gap', () => {
  const props = { units, state, caseData: { info_units: units, relations: [], files: [] }, onOpen() {}, onEdit() {} };
  const hidden = render(HypothesisBoard, { ...props, visibility: { support: true, oppose: true, related: false } });
  assert.doesNotMatch(hidden, /lw-connector-related/);
  assert.match(hidden, /source-b 的陈述/);
  assert.match(hidden, /是否产生空置损失/);
  assert.match(hidden, /核对交接时间/);
  const shown = render(HypothesisBoard, { ...props, visibility: { support: true, oppose: true, related: true } });
  assert.match(shown, /lw-connector-related/);
  assert.match(shown, /source-b 的陈述/);
});

test('source-backed statements and unsuccessful investigations never acquire verified or completed labels', () => {
  const unit = makeUnit('statement', { source_refs: [{ file_id: 'file-a', source_kind: 'testimony', quote: '一方陈述', start: 0, end: 4 }] });
  const html = render(InfoNode, { unit, level: 3 });
  assert.match(html, /陈述/);
  assert.doesNotMatch(html, /已证实/);
  for (const status of ['incomplete', 'failed', 'running', 'cancelled']) {
    assert.doesNotMatch(render(InvestigationStatus, { status, detail: '当前状态' }), /调查已完成/);
  }
});
