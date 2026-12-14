import type { CaseData, InfoUnit, ReasoningState } from "../api";
import type { ReasoningEditorTarget } from "./ReasoningEditor";
import { EmptyState, EvidenceGapCard, HypothesisCard, InfoNode, RelationMarker, ViewFrame, type RelationVisibility } from "./DesignSystem";
import { reasoningText } from "./ReasoningSuggestions";

export default function HypothesisBoard({ units, state, caseData, visibility, onOpen, onEdit }: { units: InfoUnit[]; state: ReasoningState; caseData: CaseData;
  visibility: RelationVisibility; onOpen: (unit: InfoUnit) => void; onEdit: (target: ReasoningEditorTarget) => void }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const text = (value: string) => reasoningText(value, caseData, state);
  return <ViewFrame number="03" title="假设—证据" description="追踪证据如何支持、限制或使假设不再成立，并显露缺口" footnote="假设是可检验的命题；证据缺口与假设状态分别记录">
    <div className="lw-hypothesis-headings"><h2 className="lw-eyebrow">来源信息 / InfoUnits</h2><h2 className="lw-eyebrow">假设判断 / Hypotheses</h2></div>
    {state.hypotheses.length ? <div className="lw-hypothesis-rows">{state.hypotheses.map(hypothesis => {
      const allLinks = state.links.filter(link => link.hypothesis_id === hypothesis.id);
      return <div className="lw-hypothesis-row" key={hypothesis.id}><div className="lw-linked-evidence">{allLinks.length ? allLinks.map(link => <div key={link.id} className="lw-evidence-link">
        {byId.has(link.info_unit_id) ? <InfoNode unit={byId.get(link.info_unit_id)!} onOpen={() => onOpen(byId.get(link.info_unit_id)!)} /> : <EmptyState>关联材料当前不可定位</EmptyState>}
        {visibility[link.meaning] ? <div className={`lw-link-connector lw-connector-${link.meaning}`}><RelationMarker meaning={link.meaning} onClick={() => onEdit({ kind: "link", id: link.id })} label={`${link.meaning === "support" ? "支持" : link.meaning === "oppose" ? "反对" : "相关"} · 编辑证据关联`} /></div> : null}
      </div>) : <EmptyState>尚未关联证据</EmptyState>}</div>
        <HypothesisCard hypothesis={hypothesis} text={text(hypothesis.content)} onOpen={() => onEdit({ kind: "hypothesis", id: hypothesis.id })} /></div>;
    })}</div> : <EmptyState>当前争点暂无假设。可新建假设，或通过 Agent 调查形成待验证命题。</EmptyState>}
    <section className="lw-gap-section"><h2 className="lw-eyebrow">待补证据 / Evidence Gaps</h2><div>{state.gaps.length ? state.gaps.map(gap => <EvidenceGapCard key={gap.id} gap={gap} text={text(gap.content)} onOpen={() => onEdit({ kind: "gap", id: gap.id })} />) : <EmptyState>当前争点暂无证据缺口记录</EmptyState>}</div></section>
  </ViewFrame>;
}
