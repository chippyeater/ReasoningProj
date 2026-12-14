import { useState } from "react";
import type { InfoUnit } from "../api";
import { EmptyState, InfoNode, ViewFrame } from "./DesignSystem";
import { timelineUnits } from "./workspacePresentation";

export default function TimelineReasoning({ units, filenames, onOpen }: { units: InfoUnit[]; filenames: Record<string, string>; onOpen: (unit: InfoUnit) => void }) {
  const [focused, setFocused] = useState<string | null>(null);
  const events = timelineUnits(units);
  const current = events.find(unit => unit.id === focused) ?? events[0];
  return <ViewFrame number="01" title="时间—事件链" description="以事件发生顺序组织信息，聚焦时间线索与来源详情" footnote="事件节点可展开为详情；时间未知的事实保留为待核实线索">
    <h2 className="lw-eyebrow">事件顺序</h2>
    {events.length ? <div className="lw-timeline-layout"><ol className="lw-timeline">{events.map(unit => <li key={unit.id} className={`${current.id === unit.id ? "is-current" : ""}${!unit.event_time ? " is-undated" : ""}`}>
      <time>{unit.event_time ?? "时间待核实"}</time><span className="lw-timeline-dot" /><InfoNode unit={unit} level={1} selected={current.id === unit.id} onOpen={() => setFocused(unit.id)} />
    </li>)}</ol><aside className="lw-event-focus"><h2 className="lw-eyebrow">当前聚焦 · 事件详情</h2><InfoNode unit={current} selected filenames={filenames} onOpen={() => onOpen(current)} />
      <details><summary>来源与陈述信息</summary><InfoNode unit={current} level={3} filenames={filenames} onOpen={() => onOpen(current)} /></details>
      <p className="lw-muted">时间标签保留材料原文；不确定的时间不自动排序。</p></aside></div> : <EmptyState>当前争点暂无事件信息。提取材料或添加已有事件后查看时间链。</EmptyState>}
  </ViewFrame>;
}
