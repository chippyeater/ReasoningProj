import type { InfoUnit, Relation } from "../api";
import { ActionButton, EmptyState, infoTypeNames, ViewFrame } from "./DesignSystem";

export default function ConflictCompare({ units, relations, issue, onOpen, onEditRelation }: { units: InfoUnit[]; relations: Relation[]; issue: string;
  onOpen: (unit: InfoUnit) => void; onEditRelation: (relation: Relation) => void }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const pairs = relations.filter(relation => relation.relation_type === "contradict" && byId.has(relation.source_id) && byId.has(relation.target_id));
  return <ViewFrame number="02" title="冲突对比" description="逐字段对齐已有冲突关联，由用户核查来源与陈述" footnote="冲突关联不代表任一方陈述已被证实；确认与排除冲突的独立操作尚未接入。">
    <h2 className="lw-eyebrow">争点 · {issue || "尚未选择"}</h2>
    {!pairs.length ? <EmptyState>当前争点暂无冲突关联。可在工作台关联两条信息，或运行已有关系生成功能。</EmptyState> : pairs.map(relation => {
      const a = byId.get(relation.source_id)!, b = byId.get(relation.target_id)!;
      const evidence = relation.evidence_unit_ids.map(id => byId.get(id)?.title ?? "当前视图外的关联信息").join("、") || "暂无关联依据";
      const rows = [["信息类型", infoTypeNames[a.type], infoTypeNames[b.type]], ["发言人 / 角色", [a.speaker, a.side].filter(Boolean).join(" · "), [b.speaker, b.side].filter(Boolean).join(" · ")],
        ["涉及争点", a.related_issue, b.related_issue], ["核心陈述", a.content, b.content], ["关联依据", evidence, evidence],
        ["来源线索", a.source_refs.map(ref => ref.quote).join("；"), b.source_refs.map(ref => ref.quote).join("；")]];
      return <article className="lw-conflict-card" key={relation.id}><header><strong>冲突比较</strong><span className="lw-conflict-status">{relation.certainty === "inferred" ? "推断关联" : "明确关联"}</span>
        <div className="lw-conflict-actions"><ActionButton disabled title="确认冲突接口尚未实现">确认</ActionButton><ActionButton disabled title="排除冲突接口尚未实现">排除</ActionButton><ActionButton onClick={() => onEditRelation(relation)}>编辑关联</ActionButton></div></header>
        <div className="lw-compare-table" role="table" aria-label="冲突字段对照"><div role="row" className="lw-compare-head"><span role="columnheader">比较字段</span><button role="columnheader" type="button" onClick={() => onOpen(a)}>信息 A · {a.title}</button><button role="columnheader" type="button" onClick={() => onOpen(b)}>信息 B · {b.title}</button></div>
          {rows.map(([field, va, vb]) => <div key={field} role="row" className={`lw-compare-row${field === "核心陈述" ? " is-conflict" : ""}`}><span role="rowheader">{field}</span><span role="cell">{va || "未记录"}</span><span role="cell">{vb || "未记录"}</span></div>)}</div>
        <div className="lw-conflict-note"><span>关联依据</span><p>{relation.rationale || "暂无说明"}</p></div>
      </article>;
    })}
  </ViewFrame>;
}
