import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { EvidenceGap, Hypothesis, InfoUnit, LinkMeaning } from "../api";

const asset = (name: string) => new URL(`../assets/figma/${name}`, import.meta.url).href;
export const designAssets = { brand: asset("brand.png"), mascot: asset("mascot.svg"), supportTag: asset("supportTag.svg"), opposeTag: asset("opposeTag.svg") };
const icons = {
  user: ["user.svg", "20.83% 20.83% 16.67%", "-6% -6.43%"],
  zap: ["zap.svg", "8.33% 18.75%", "-4.5% -6%"],
  scale: ["scale.svg", "12.5% 12.5% 16.67%", "-5.29% -5%"],
  file: ["file.svg", "12.5% 20.83% 12.5% 25%", "-5% -6.92%"],
  search: ["search.svg", "16.67%", "-5.62%"],
  filter: ["filter.svg", "25% 16.67%", "-7.5% -5.62%"],
  upload: ["upload.svg", "16.67% 16.67% 12.5%", "-5.29% -5.62%"],
  more: ["more.svg", "16.67% 45.83%", "-5.62% -45%"],
  sparkle: ["sparkle.svg", "12.5% 20.83% 29.17%", "-6.43%"],
  wrench: ["wrench.svg", "25.01% 25.01% 12.5% 12.5%", "-6%"],
  minus: ["minus.svg", "0", "0"], plus: ["plus.svg", "0", "0"],
  fit: ["fit.svg", "0", "0"], close: ["close.svg", "0", "0"],
  panel: ["panel.svg", "0", "0"], support: ["support.svg", "0", "0"],
  oppose: ["oppose.svg", "0", "0"], related: ["related.svg", "0", "0"],
  status: ["status.svg", "0", "0"],
} as const;
export type IconName = keyof typeof icons;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const [file, inset, bleed] = icons[name];
  return <span className="lw-icon" aria-hidden="true" style={{ width: size, height: size }}>
    <span style={{ inset }}><span style={{ inset: bleed }}><img src={asset(file)} alt="" /></span></span>
  </span>;
}
export function ActionButton({ tone = "neutral", className = "", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "neutral" | "primary" | "danger"; children: ReactNode;
}) {
  return <button type="button" className={`lw-button lw-button-${tone} ${className}`} {...props}>{children}</button>;
}
export function IconButton({ icon, label, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return <ActionButton {...props} className={`lw-icon-button ${props.className ?? ""}`} aria-label={label} title={props.title ?? label}><Icon name={icon} /></ActionButton>;
}
export function SlidingTabs({ items, value, onChange, label, className = "" }: {
  items: readonly { value: string; label: string }[]; value: string; onChange: (value: string) => void; label: string; className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ x: 0, width: 0 });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const text = root.querySelector<HTMLElement>('[aria-selected="true"] > span');
      if (!text) return;
      const bounds = text.getBoundingClientRect(), container = root.getBoundingClientRect();
      const x = bounds.left - container.left + root.scrollLeft, width = bounds.width;
      setIndicator(previous => previous.x === x && previous.width === width ? previous : { x, width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.querySelectorAll('button > span').forEach(text => observer.observe(text));
    return () => observer.disconnect();
  }, [value, items]);
  return <div ref={rootRef} className={`lw-sliding-tabs ${className}`} role="tablist" aria-label={label}>
    {items.map((item, index) => <button key={item.value} type="button" role="tab" aria-selected={value === item.value} tabIndex={value === item.value ? 0 : -1}
      onClick={() => onChange(item.value)} onKeyDown={event => {
        const next = event.key === "ArrowRight" ? (index + 1) % items.length : event.key === "ArrowLeft" ? (index + items.length - 1) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); onChange(items[next].value);
        rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}><span>{item.label}</span></button>)}
    <span aria-hidden="true" className="lw-tab-indicator" style={{ width: indicator.width, transform: `translateX(${indicator.x}px)` }} />
  </div>;
}
export const infoTypeNames = { entity: "实体", event: "事件", state: "状态", rule: "规则", position: "立场" };
export function TypeBadge({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "gap" | "hypothesis" | "statement" }) {
  return <span className={`lw-badge lw-badge-${kind}`}>{children}</span>;
}
export function SourceDetails({ unit, filenames }: { unit: InfoUnit; filenames?: Record<string, string> }) {
  return <div className="lw-source-details"><span className="lw-eyebrow">陈述信息</span>
    <dl>{[["发言人", unit.speaker], ["涉及角色", unit.side], ["主体", unit.actor], ["对象", unit.target], ["时间", unit.event_time], ["涉及争点", unit.related_issue]]
      .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {unit.source_refs.length ? <><span className="lw-eyebrow">来源引文</span>{unit.source_refs.map((ref, i) => <blockquote key={`${ref.file_id}:${ref.start}:${i}`}>
      <span>{filenames?.[ref.file_id] ?? "来源材料"} · {ref.start}–{ref.end}</span>{ref.quote}</blockquote>)}</> : <p className="lw-muted">暂无来源引文</p>}
  </div>;
}
export function InfoNode({ unit, level = 2, selected = false, filenames, onOpen }: { unit: InfoUnit; level?: 1 | 2 | 3;
  selected?: boolean; filenames?: Record<string, string>; onOpen?: () => void }) {
  const statement = unit.type === "position" || unit.subtype === "reported";
  return <article className={`lw-info-node lw-level-${level}${selected ? " is-selected" : ""}`}>
    <header><Icon name={unit.type === "event" ? "zap" : unit.type === "rule" ? "file" : "user"} />
      {onOpen ? <button type="button" className="lw-card-title" onClick={onOpen}>{unit.title}</button> : <strong className="lw-card-title">{unit.title}</strong>}
      {level > 1 ? <TypeBadge kind={statement ? "statement" : "info"}>{statement ? "陈述" : infoTypeNames[unit.type]}</TypeBadge> : null}</header>
    {level > 1 ? <p className="lw-card-summary">{unit.content}</p> : null}
    {level === 3 ? <SourceDetails unit={unit} filenames={filenames} /> : null}
  </article>;
}
const judgmentNames = { unverified: "待验证", verified: "已证实", refuted: "已证伪" };
export function HypothesisCard({ hypothesis, text, selected = false, level = 2, onOpen }: { hypothesis: Hypothesis; text?: string; selected?: boolean; level?: 1 | 2 | 3; onOpen: () => void }) {
  return <article onDoubleClick={event => { event.stopPropagation(); onOpen(); }} className={`lw-hypothesis lw-level-${level} lw-judgment-${hypothesis.judgment}${hypothesis.work_status === "deprecated" ? " is-abandoned" : ""}${selected ? " is-selected" : ""}`}>
    <header><Icon name="scale" /><button type="button" className="lw-card-title" onKeyDown={event => { if (event.key === "Enter") onOpen(); }}>{(text ?? hypothesis.content).split(/[。\n]/)[0]}</button>
      <span className="lw-judgment">{hypothesis.work_status === "deprecated" ? "已弃用" : judgmentNames[hypothesis.judgment]}</span></header>
    {level > 1 ? <p className="lw-card-summary">{text ?? hypothesis.content}</p> : null}
    {level === 3 ? <p className="lw-muted">判断：{judgmentNames[hypothesis.judgment]} · 工作状态：{hypothesis.work_status === "deprecated" ? "已弃用" : "进行中"}</p> : null}</article>;
}
export function EvidenceGapCard({ gap, text, level = 2, onOpen }: { gap: EvidenceGap; text?: string; level?: 1 | 2 | 3; onOpen: () => void }) {
  return <button type="button" className={`lw-gap-card lw-level-${level}${gap.status === "resolved" ? " is-resolved" : ""}`} onDoubleClick={event => { event.stopPropagation(); onOpen(); }} onKeyDown={event => { if (event.key === "Enter") onOpen(); }}>
    <TypeBadge kind="gap">缺口</TypeBadge><strong>{text ?? gap.content}</strong>{level > 1 ? <span>{gap.status === "open" ? "待补充" : "已回应"}</span> : null}
    {level === 3 ? <small>关联假设 {gap.hypothesis_ids.length} · 依据 {gap.basis_info_unit_ids.length} · 回应信息 {gap.addressing_info_unit_ids.length}</small> : null}</button>;
}
export function RelationMarker({ meaning, onClick, label }: { meaning: LinkMeaning; onClick?: () => void; label?: string }) {
  const name = meaning === "support" ? "支持" : meaning === "oppose" ? "反对" : "相关";
  return <button type="button" className={`lw-relation-marker lw-relation-${meaning}`} aria-label={label ?? name} title={label ?? name} disabled={!onClick} onDoubleClick={onClick} onKeyDown={event => { if (event.key === "Enter") onClick?.(); }}>
    <Icon name={meaning} size={24} /><span className="sr-only">{name}</span></button>;
}
export function ViewFrame({ number, title, description, footnote, children }: { number: string; title: string; description: string; footnote: string; children: ReactNode }) {
  return <section className="lw-view-frame"><header className="lw-view-heading"><div><h1>{number} {title}</h1><p>{description}</p></div><span>同一案件 · 专题分析</span></header>
    <div className="lw-view-body">{children}</div><footer>{footnote}</footer></section>;
}
export function EmptyState({ children }: { children: ReactNode }) { return <p className="lw-empty">{children}</p>; }
export function InvestigationStatus({ status, detail }: { status: "idle" | "running" | "completed" | "incomplete" | "failed" | "cancelled"; detail: string }) {
  const labels = { idle: "开始新的调查", running: "调查进行中", completed: "调查已完成", incomplete: "仍有材料待核实", failed: "本轮调查未完成", cancelled: "调查已取消" };
  return <section className={`lw-investigation-status lw-run-${status}`} role="status"><header><Icon name={status === "completed" ? "status" : status === "failed" ? "oppose" : "sparkle"} size={26} /><strong>{labels[status]}</strong><span className="lw-status-dot" /></header><p>{detail}</p></section>;
}
export type RelationVisibility = Record<LinkMeaning, boolean>;
export function RelationFilters({ value, onChange }: { value: RelationVisibility; onChange: (value: RelationVisibility) => void }) {
  return <div className="lw-relation-filters" aria-label="显示关系类型"><Icon name="filter" size={18} />{(["support", "oppose", "related"] as const).map(meaning =>
    <IconButton key={meaning} className={`lw-filter-${meaning}`} icon={meaning} label={`显示${meaning === "support" ? "支持" : meaning === "oppose" ? "反对" : "相关"}关系`} aria-pressed={value[meaning]} onClick={() => onChange({ ...value, [meaning]: !value[meaning] })} />)}</div>;
}
