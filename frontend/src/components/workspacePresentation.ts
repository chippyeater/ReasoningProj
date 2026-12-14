import type { InfoUnit, ReasoningState } from "../api";

export function canvasVisualLevel(zoom: number, savedLevel: 1 | 2 | 3, focused: boolean): 0 | 1 | 2 | 3 {
  if (zoom < .7) return 0;
  if (zoom < .9) return 1;
  if (zoom >= 1.15 && focused) return 3;
  return savedLevel === 1 ? 1 : 2;
}

export function workspaceInfoUnits(units: InfoUnit[], issue: string, visibleIds: string[], reasoning: ReasoningState): InfoUnit[] {
  if (!issue) return units;
  const ids = new Set([...visibleIds, ...reasoning.links.map(link => link.info_unit_id),
    ...reasoning.gaps.flatMap(gap => [...gap.basis_info_unit_ids, ...gap.addressing_info_unit_ids])]);
  return units.filter(unit => unit.related_issue === issue || ids.has(unit.id));
}

export function timelineUnits(units: InfoUnit[]): InfoUnit[] {
  // Retain uncertain time expressions; never infer a date or an order between them.
  const dated = (unit: InfoUnit) => /^\d{4}-\d{2}(?:-\d{2})?$/.test(unit.event_time ?? "");
  return units.filter(unit => unit.type === "event").map((unit, order) => ({ unit, order }))
    .sort((a, b) => dated(a.unit) && dated(b.unit)
      ? a.unit.event_time!.localeCompare(b.unit.event_time!) || a.order - b.order
      : Number(dated(b.unit)) - Number(dated(a.unit)) || a.order - b.order).map(item => item.unit);
}
