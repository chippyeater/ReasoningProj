import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  createCase,
  createInfoUnit,
  createRelation,
  appendFilesToCase,
  deleteCase,
  deleteInfoUnit,
  deleteRelation,
  getCase,
  getCaseById,
  listCases,
  listQuoteUnits,
  selectCase,
  runAgent,
  getLatestAgentResult,
  routeTask,
  runExtraction,
  runRelation,
  runReasoning,
  askQa,
  actInteraction,
  renameCase,
  updateCardPosition,
  updateCardDisplayLevel,
  updateInfoUnit,
  updateRelation,
  updateWorkspaceState,
  getIssueWorkspaces, updateIssueWorkspace, editIssueReasoning, reverseInvestigationChanges, retryInvestigationChanges,
  type ReasoningState, type ReasoningEdit, type LinkMeaning,
  type IssueWorkspaces, type IssueCanvas, type IssueStatus,
  type CaseData,
  type CaseSummary,
  type InferenceCard,
  type InfoUnit,
  type InfoUnitSubtype,
  type InfoUnitType,
  type InfoUnitMutationInput,
  type QuoteUnit,
  type Relation,
  type RelationMutationInput,
} from "./api";
import { ReasoningEditor, judgments, meanings, type ReasoningEditorTarget } from "./components/ReasoningEditor";
import { ReasoningSuggestions, reasoningText } from "./components/ReasoningSuggestions";
import { InvestigationResultPanel } from "./components/InvestigationResultPanel";
import { CaseMaterialsPage } from "./components/CaseMaterialsPage";
import { useWorkspaceAgentRuns } from "./useWorkspaceAgentRuns";
import TimelineReasoning from "./components/TimelineReasoning";
import ConflictCompare from "./components/ConflictCompare";
import HypothesisBoard from "./components/HypothesisBoard";
import { ActionButton, Icon, IconButton, InfoNode, HypothesisCard, EvidenceGapCard, InvestigationStatus, RelationFilters, SlidingTabs, designAssets, type RelationVisibility } from "./components/DesignSystem";
import { canvasVisualLevel, workspaceInfoUnits } from "./components/workspacePresentation";
import chevronsUpIcon from "./assets/chevrons-up.png";
import detailsIcon from "./assets/details.png";
import writeIcon from "./assets/write.png";
import sendIcon from "./assets/send.png";
import metaTypeDefaultIcon from "./assets/meta-type-default.png";
import inferTypeDefaultIcon from "./assets/infer-type-default.png";
import docIcon from "./assets/file-types/Property 1=DOC.png";
import jpgIcon from "./assets/file-types/Property 1=JPG.png";
import mp3Icon from "./assets/file-types/Property 1=MP3.png";
import pdfIcon from "./assets/file-types/Property 1=PDF.png";
import pngIcon from "./assets/file-types/Property 1=PNG.png";
import pptIcon from "./assets/file-types/Property 1=PPT.png";
import svgIcon from "./assets/file-types/Property 1=SVG.png";
import txtIcon from "./assets/file-types/Property 1=TXT.png";
import xlsIcon from "./assets/file-types/Property 1=XLS.png";
import zipIcon from "./assets/file-types/Property 1=ZIP.png";

type EvidenceStatus = "pending" | "submitted" | "success";

type AddedEvidence = {
  id: string;
  status: EvidenceStatus;
  type: "document" | "image" | "video" | "audio";
  file: File;
};

type CanvasKind = "person" | "org" | "object" | "event" | "claim" | "law" | "evidence";

type CanvasDetailField = {
  key: string;
  value: string;
};

type CanvasNode = {
  id: string;
  label: string;
  meta: string;
  actionLabel?: string;
  detailFields: CanvasDetailField[];
  kind: CanvasKind;
  source: "meta" | "inference" | "law" | "evidence" | "placeholder" | "hypothesis" | "gap";
  level: 1 | 2 | 3;
  state?: "normal" | "missing";
  semanticRole?: "default" | "conflict";
  conflictDetail?: ConflictDetail;
  x: number;
  y: number;
};

type ConflictNodeState = "candidate" | "pending" | "conclusion" | "muted";

type ConflictReferenceItem = {
  id: string;
  title: string;
  meta: string;
};

type ConflictDetail = {
  state: ConflictNodeState;
  stateLabel: string;
  decisionLabel: string;
  claim: string;
  confidenceLabel: string | null;
  supportItems: ConflictReferenceItem[];
  opposeItems: ConflictReferenceItem[];
  missingItems: ConflictReferenceItem[];
  reasoningSteps: string[];
};

type CanvasEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  relationType: string;
  strength: number;
  businessRelationType: Relation["relation_type"] | null;
  reasoningMeaning?: LinkMeaning | "gap";
  reasoningLinkId?: string;
};

type Point = { x: number; y: number };
type NodeSize = { width: number; height: number };
type CanvasTransform = Point & { zoom: number };

type FileTreeItem = {
  id: string;
  name: string;
  type: "document" | "image";
  status: string;
  source: "queued" | "parsed";
  subText: string;
};

type InfoUnitEditorState = {
  mode: "create" | "edit";
  infoUnitId: string | null;
};

type RelationEditorState = {
  mode: "create" | "edit";
  relationId: string | null;
};

type RelationDraft = {
  sourceId: string;
  targetId: string;
  relationType: Relation["relation_type"];
  evidenceUnitIds: string[];
  rationale: string;
  certainty: Relation["certainty"];
};

type InfoUnitDraft = {
  type: InfoUnitType;
  subtype: InfoUnitSubtype | null;
  title: string;
  content: string;
  eventTime: string;
  speaker: string;
  side: string;
  actor: string;
  target: string;
  relatedIssue: string;
};

const INFO_UNIT_TYPES: InfoUnitType[] = ["entity", "event", "state", "rule", "position"];
const ENTITY_SUBTYPES: InfoUnitSubtype[] = ["person", "organization", "object", "location"];
const EVENT_SUBTYPES: InfoUnitSubtype[] = ["reported", "documented", "verified"];

function emptyInfoUnitDraft(): InfoUnitDraft {
  return {
    type: "event",
    subtype: null,
    title: "",
    content: "",
    eventTime: "",
    speaker: "",
    side: "",
    actor: "",
    target: "",
    relatedIssue: "",
  };
}

function infoUnitDraft(unit: InfoUnit): InfoUnitDraft {
  return {
    type: unit.type,
    subtype: unit.subtype,
    title: unit.title,
    content: unit.content,
    eventTime: unit.event_time ?? "",
    speaker: unit.speaker ?? "",
    side: unit.side ?? "",
    actor: unit.actor ?? "",
    target: unit.target ?? "",
    relatedIssue: unit.related_issue ?? "",
  };
}

function nullableText(value: string): string | null {
  const normalized = value.trim();
  return normalized || null;
}

function emptyRelationDraft(selectedIds: string[] = []): RelationDraft {
  return {
    sourceId: selectedIds[0] ?? "",
    targetId: selectedIds[1] ?? "",
    relationType: "about",
    evidenceUnitIds: selectedIds.slice(0, 2),
    rationale: "",
    certainty: "explicit",
  };
}

function relationDraft(relation: Relation): RelationDraft {
  return {
    sourceId: relation.source_id,
    targetId: relation.target_id,
    relationType: relation.relation_type,
    evidenceUnitIds: [...relation.evidence_unit_ids],
    rationale: relation.rationale,
    certainty: relation.certainty,
  };
}

function quoteMatchesSource(unit: QuoteUnit, ref: InfoUnit["source_refs"][number]): boolean {
  return unit.file_id === ref.file_id && unit.start === ref.start && unit.end === ref.end && unit.text === ref.quote;
}

const CANVAS_WIDTH = 3200;
const CANVAS_HEIGHT = 2200;
const NODE_WIDTH = 230;
const NODE_HEIGHT = 120;
const DEFAULT_NODE_SIZE: NodeSize = { width: NODE_WIDTH, height: NODE_HEIGHT };
const ISLAND_WIDTH = 350;
const ISLAND_MIN_HEIGHT = 38;
const ISLAND_MAX_INPUT_HEIGHT = 120;
const ISLAND_PADDING = 8;
const ISLAND_BOTTOM_DOCK_THRESHOLD = 28;
const MIN_CANVAS_ZOOM = 0.25;
const MAX_CANVAS_ZOOM = 2.5;
const FIT_NODES_PADDING = 64;
const VIEWPORT_SAVE_DELAY_MS = 180;
const DISPLAY_LEVEL_SAVE_DELAY_MS = 160;

function clampZoom(zoom: number): number {
  return Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, zoom));
}

function clampViewport(transform: CanvasTransform, viewportWidth: number, viewportHeight: number): CanvasTransform {
  const canvasWidth = CANVAS_WIDTH * transform.zoom;
  const canvasHeight = CANVAS_HEIGHT * transform.zoom;
  const centeredX = Math.max(0, (viewportWidth - canvasWidth) / 2);
  const centeredY = Math.max(0, (viewportHeight - canvasHeight) / 2);
  const minX = viewportWidth >= canvasWidth ? centeredX : viewportWidth - canvasWidth;
  const maxX = viewportWidth >= canvasWidth ? centeredX : 0;
  const minY = viewportHeight >= canvasHeight ? centeredY : viewportHeight - canvasHeight;
  const maxY = viewportHeight >= canvasHeight ? centeredY : 0;
  return {
    x: Math.min(maxX, Math.max(minX, transform.x)),
    y: Math.min(maxY, Math.max(minY, transform.y)),
    zoom: transform.zoom,
  };
}

function clampViewportToWrapper(transform: CanvasTransform, wrapper: HTMLDivElement | null): CanvasTransform {
  if (!wrapper) return transform;
  const rect = wrapper.getBoundingClientRect();
  return clampViewport(transform, rect.width, rect.height);
}

function inferType(file: File): "document" | "image" | "video" | "audio" {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "document";
}

function firstLine(text?: string) {
  return (text ?? "").split(/\r?\n/, 1)[0] ?? "";
}

function evidenceStatusLabel(status: EvidenceStatus) {
  if (status === "submitted") return "submitted";
  if (status === "success") return "success";
  return "pending";
}

function parseStatusLabel(status?: string) {
  if (status === "parsed") return "success";
  if (status === "parsing") return "partial";
  if (status === "failed" || status === "unsupported") return "unsupported";
  return "unknown";
}

function kindFromInfoType(type: InfoUnitType): CanvasKind {
  if (type === "event") return "event";
  if (type === "position") return "claim";
  if (type === "rule") return "law";
  if (type === "entity") return "person";
  return "object";
}


function infoTypeLabel(type: InfoUnitType): string {
  if (type === "entity") return "实体";
  if (type === "event") return "事件";
  if (type === "state") return "状态";
  if (type === "rule") return "规则";
  if (type === "position") return "立场";
  return type;
}

function conflictDecisionLabel(decision: InferenceCard["decision"]): string {
  if (decision === "accepted") return "已形成结论";
  if (decision === "rejected") return "已排除";
  if (decision === "pending") return "待确认";
  return "候选冲突";
}

function conflictNodeState(card: InferenceCard): ConflictNodeState {
  if (card.status !== "active") return "muted";
  if (card.decision === "accepted" || card.decision === "rejected") return "conclusion";
  if (card.decision === "pending") return "pending";
  return "candidate";
}

function conflictStateLabel(state: ConflictNodeState): string {
  if (state === "conclusion") return "结论态";
  if (state === "pending") return "待确认";
  if (state === "muted") return "灰态";
  return "候选态";
}

function formatConflictConfidence(confidence?: number | null): string | null {
  if (confidence === null || confidence === undefined || Number.isNaN(confidence)) return null;
  const normalized = confidence <= 1 ? Math.round(confidence * 100) : Math.round(confidence);
  return `置信度 ${normalized}%`;
}

function resolveConflictReference(caseData: CaseData, cardId: string): ConflictReferenceItem {
  const normalizedId = cardId.trim();
  const metaCard = caseData.meta_cards.find((card) => card.id === normalizedId);
  if (metaCard) {
    return {
      id: normalizedId,
      title: metaCard.title,
      meta: firstLine(metaCard.summary || metaCard.detail.description || infoTypeLabel(metaCard.info_type)) || "元信息",
    };
  }

  const inferenceCard = caseData.inference_cards.find((card) => card.id === normalizedId);
  if (inferenceCard) {
    return {
      id: normalizedId,
      title: inferenceCard.title,
      meta: firstLine(inferenceCard.detail.claim || conflictDecisionLabel(inferenceCard.decision)) || "推理",
    };
  }

  const lawCard = caseData.law_cards.find((card) => card.id === normalizedId);
  if (lawCard) {
    return {
      id: normalizedId,
      title: lawCard.title,
      meta: firstLine(lawCard.detail.text || lawCard.source_type) || "法条",
    };
  }

  return {
    id: normalizedId,
    title: "待补充证据",
    meta: normalizedId,
  };
}

function buildConflictDetail(caseData: CaseData, card: InferenceCard): ConflictDetail {
  const state = conflictNodeState(card);
  return {
    state,
    stateLabel: conflictStateLabel(state),
    decisionLabel: conflictDecisionLabel(card.decision),
    claim: firstLine(card.detail.claim) || firstLine(card.summary || undefined) || card.title,
    confidenceLabel: formatConflictConfidence(card.detail.confidence),
    supportItems: card.detail.supporting_card_ids.map((id) => resolveConflictReference(caseData, id)),
    opposeItems: card.detail.opposing_card_ids.map((id) => resolveConflictReference(caseData, id)),
    missingItems: card.detail.missing_card_ids.map((id) => resolveConflictReference(caseData, id)),
    reasoningSteps: card.detail.reasoning_steps.map((step) => step.trim()).filter(Boolean),
  };
}

function findMatchedInfoUnit(caseData: CaseData, card: CaseData["meta_cards"][number]) {
  const exact = caseData.info_units.find(
    (unit) => unit.type === card.info_type && unit.subtype === card.info_subtype && unit.title === card.title,
  );
  if (exact) return exact;

  const byTypeAndTitle = caseData.info_units.find(
    (unit) => unit.type === card.info_type && unit.title === card.title,
  );
  if (byTypeAndTitle) return byTypeAndTitle;

  return caseData.info_units.find((unit) => unit.title === card.title);
}

function formatDetailValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => formatDetailValue(item))
      .filter((item): item is string => Boolean(item));
    if (parts.length === 0) return null;
    return parts.join(", ");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => {
        const normalized = formatDetailValue(v);
        if (!normalized) return null;
        return `${k}=${normalized}`;
      })
      .filter((item): item is string => Boolean(item));
    if (entries.length === 0) return null;
    return entries.join(", ");
  }
  return null;
}

function buildDetailFields(fields: Array<[string, unknown]>): CanvasDetailField[] {
  return fields
    .map(([key, raw]) => {
      const value = formatDetailValue(raw);
      if (!value) return null;
      return { key, value };
    })
    .filter((item): item is CanvasDetailField => Boolean(item));
}

function edgeStrength(edgeType: string) {
  if (edgeType === "supports" || edgeType === "grounded_in" || edgeType === "retrieved_for") return 3;
  if (edgeType === "opposes" || edgeType === "conflicts_with" || edgeType === "missing_for") return 2;
  return 1;
}

function edgeTypeLabel(edgeType: string, fallback?: string | null) {
  if (fallback && fallback.trim()) return fallback;
  const labels: Record<string, string> = {
    relates_to: "\u76f8\u5173",
    supports: "\u652f\u6301",
    opposes: "\u53cd\u9a73",
    derives: "\u63a8\u5bfc",
    mentions: "\u63d0\u53ca",
    conflicts_with: "\u51b2\u7a81",
    missing_for: "\u7f3a\u5931\u4e8e",
    cites: "\u5f15\u7528",
    belongs_to: "\u5c5e\u4e8e",
    grounded_in: "\u4f9d\u636e\u4e8e",
    applies_to: "\u9002\u7528\u4e8e",
    retrieved_for: "\u4e3a\u6b64\u68c0\u7d22",
  };
  return labels[edgeType] ?? edgeType;
}

function readableBytes(size: number) {
  if (size <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = size;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatFileDate(ts: number | string) {
  const value = typeof ts === "string" ? Date.parse(ts) : ts;
  return new Date(value).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatUploadFileNames(files: File[]) {
  const names = files.map((file) => file.name.trim()).filter(Boolean);
  if (names.length === 0) return "";
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")}...`;
}

function pickFileIcon(type: "document" | "image", fileName: string) {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return pdfIcon;
  if (ext === "ppt" || ext === "pptx") return pptIcon;
  if (ext === "xls" || ext === "xlsx") return xlsIcon;
  if (ext === "doc" || ext === "docx") return docIcon;
  if (ext === "txt" || ext === "md") return txtIcon;
  if (ext === "jpg" || ext === "jpeg") return jpgIcon;
  if (ext === "png") return pngIcon;
  if (ext === "svg") return svgIcon;
  if (ext === "mp3" || ext === "wav") return mp3Icon;
  if (ext === "zip" || ext === "rar" || ext === "7z") return zipIcon;
  if (type === "image") return pngIcon;
  return docIcon;
}

const EMPTY_REASONING: ReasoningState = { hypotheses: [], gaps: [], links: [], accepted_proposals: {} };

export default function App() {
  const [evidences, setEvidences] = useState<AddedEvidence[]>([]);
  const [currentCase, setCurrentCase] = useState<CaseData | null>(null);
  const [materialsCaseId, setMaterialsCaseId] = useState<string | null>(null);
  const [caseLoading, setCaseLoading] = useState(false);
  const [error, setError] = useState("");
  const [isDropActive, setIsDropActive] = useState(false);
  const [isDropSelected, setIsDropSelected] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState("");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState<"idle" | "uploading">("idle");
  const [uploadDisplayText, setUploadDisplayText] = useState("");
  const [caseOptions, setCaseOptions] = useState<CaseSummary[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState("");
  const [caseMenuOpen, setCaseMenuOpen] = useState(false);
  const [caseNameEditing, setCaseNameEditing] = useState(false);
  const [caseNameDraft, setCaseNameDraft] = useState("");
  const [caseActionBusy, setCaseActionBusy] = useState(false);
  const [infoUnitEditor, setInfoUnitEditor] = useState<InfoUnitEditorState | null>(null);
  const [infoUnitDraftState, setInfoUnitDraftState] = useState<InfoUnitDraft>(emptyInfoUnitDraft);
  const [quoteUnits, setQuoteUnits] = useState<QuoteUnit[]>([]);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [evidenceChanged, setEvidenceChanged] = useState(false);
  const [quoteSearch, setQuoteSearch] = useState("");
  const [editorError, setEditorError] = useState("");
  const [editorBusy, setEditorBusy] = useState(false);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [extractionRunning, setExtractionRunning] = useState(false);
  const [relationRunning, setRelationRunning] = useState(false);
  const [relationStatus, setRelationStatus] = useState("");
  const [relationEditor, setRelationEditor] = useState<RelationEditorState | null>(null);
  const [relationDraftState, setRelationDraftState] = useState<RelationDraft>(emptyRelationDraft);
  const [relationEditorError, setRelationEditorError] = useState("");
  const [relationEditorBusy, setRelationEditorBusy] = useState(false);

  const [transform, setTransform] = useState<CanvasTransform>({ x: 0, y: 0, zoom: 1 });
  const [nodePositions, setNodePositions] = useState<Record<string, Point>>({});
  const [nodeSizes, setNodeSizes] = useState<Record<string, NodeSize>>({});

  const [island, setIsland] = useState({ visible: false, x: 20, y: 20, text: "" });
  const [issueState, setIssueState] = useState<{ caseId: string; data: IssueWorkspaces } | null>(null);
  const issueStateRef = useRef(issueState);
  const [workspaceError, setWorkspaceError] = useState("");
  const workspaceErrorRef = useRef("");
  const [workspaceSaving, setWorkspaceSaving] = useState(0);
  const [nodePickerOpen, setNodePickerOpen] = useState(false);
  const [nodePickerSearch, setNodePickerSearch] = useState("");
  const issues = [...new Set([currentCase?.core_issue, ...(currentCase?.issue_set ?? [])]
    .filter((issue): issue is string => Boolean(issue)))];
  const issueData = issueState?.caseId === currentCase?.case_id ? issueState?.data : null;
  const activeIssue = issueData?.active_issue ?? "";
  const issueCanvas = activeIssue ? issueData?.workspaces[activeIssue]?.canvas : null;
  const positionsScopeRef = useRef("");
  const reasoning = activeIssue ? issueData?.workspaces[activeIssue]?.reasoning ?? EMPTY_REASONING : EMPTY_REASONING;
  const [reasoningEditor, setReasoningEditor] = useState<ReasoningEditorTarget | null>(null);
  const [reasoningBusy, setReasoningBusy] = useState(false);
  const [reasoningError, setReasoningError] = useState("");
  const selectedReasoningIds = selectedNodeIds.filter(id => [...reasoning.hypotheses, ...reasoning.gaps].some(obj => obj.id === id));
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId: string | null; relationId: string | null; reasoningLinkId: string | null } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [islandHeight, setIslandHeight] = useState(ISLAND_MIN_HEIGHT);
  const { runs: agentRuns, update: updateAgentRun, start: startAgentRun, restore: restoreAgentRun, get: getAgentRun } = useWorkspaceAgentRuns();
  const agentRun = agentRuns[JSON.stringify([currentCase?.case_id ?? "", activeIssue])];
  const agentResult = agentRun?.result ?? null;
  const agentBusy = agentRun?.status === "running";
  const agentError = agentRun?.error ?? "";
  const [viewSelection, setViewSelection] = useState({ scope: "", view: "workspace" });
  const viewScope = `${currentCase?.case_id ?? ""}:${activeIssue}`;
  const activeView = viewSelection.scope === viewScope ? viewSelection.view : "workspace";
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 1150);
  const [materialsSidebarOpen, setMaterialsSidebarOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<"object" | "agent">("agent");
  const [viewNavOpen, setViewNavOpen] = useState(false);
  const [relationVisibility, setRelationVisibility] = useState<RelationVisibility>({ support: true, oppose: true, related: false });
  const [fileFilterOpen, setFileFilterOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState("all");
  const [pendingLocate, setPendingLocate] = useState<{ scope: string; id: string } | null>(null);
  const workspaceUnits = useMemo(() => workspaceInfoUnits(currentCase?.info_units ?? [], activeIssue,
    issueCanvas?.visible_node_ids ?? [], reasoning), [currentCase, activeIssue, issueCanvas, reasoning]);
  const filenames = useMemo(() => Object.fromEntries((currentCase?.files ?? []).map(file => [file.file_id, file.filename])), [currentCase]);
  const panelStatus = agentBusy ? "running" : agentError || agentRun?.status === "failed" || agentResult?.summary_status === "failed" ? "failed"
    : agentRun?.status === "cancelled" ? "cancelled" : agentResult ? agentRun?.status === "incomplete" || agentResult.completion_status !== "completed" ? "incomplete" : "completed" : "idle";

  function showObject(unit: InfoUnit) {
    setSelectedNodeIds([unit.id]); setFocusedNodeId(unit.id);
    scheduleSelectionSync([unit.id], unit.id); setPanelOpen(true); setPanelTab("object");
  }

  function edgeMeaning(edge: CanvasEdge): keyof RelationVisibility {
    if (edge.reasoningMeaning === "support" || edge.businessRelationType === "support") return "support";
    if (edge.reasoningMeaning === "oppose" || edge.businessRelationType === "contradict") return "oppose";
    return "related";
  }

  useEffect(() => {
    if (!pendingLocate) return;
    if (pendingLocate.scope !== viewScope) { setPendingLocate(null); return; }
    if (activeView !== "workspace") return;
    setPendingLocate(null);
    locateAgentNode(pendingLocate.id);
  }, [activeView, pendingLocate, viewScope]);
  function setAgentError(error: string) {
    updateAgentRun(currentCase?.case_id ?? "", activeIssue, { error });
  }
  const agentCaseIdRef = useRef(currentCase?.case_id);
  agentCaseIdRef.current = currentCase?.case_id;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const nodeElementRefs = useRef<Record<string, HTMLElement | null>>({});
  const caseSelectorRef = useRef<HTMLDivElement | null>(null);
  const caseNameInputRef = useRef<HTMLInputElement | null>(null);
  const hiddenFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const selectionSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const displayLevelSyncTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingDisplayLevelsRef = useRef<Record<string, 1 | 2 | 3>>({});
  const workspaceMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const canvasWheelHandlerRef = useRef<(event: WheelEvent) => void>(() => undefined);
  const quoteRequestRef = useRef(0);

  const panStateRef = useRef<{ active: boolean; startMouseX: number; startMouseY: number; startX: number; startY: number }>({
    active: false,
    startMouseX: 0,
    startMouseY: 0,
    startX: 0,
    startY: 0,
  });
  const nodeDragRef = useRef<{
    id: string;
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
    zoom: number;
  } | null>(null);
  const islandDragRef = useRef<{ offsetX: number; offsetY: number } | null>(null);
  const transformRef = useRef(transform);
  const pendingDragRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const panRafRef = useRef<number | null>(null);
  const dragPreviewPointRef = useRef<Point | null>(null);
  const islandContainerRef = useRef<HTMLDivElement | null>(null);
  const islandInputRef = useRef<HTMLTextAreaElement | null>(null);
  const islandHeightRef = useRef(ISLAND_MIN_HEIGHT);

  const selectedInfoUnit = useMemo(
    () => currentCase?.info_units.find((unit) => unit.id === focusedNodeId) ?? null,
    [currentCase, focusedNodeId],
  );

  const editedInfoUnit = useMemo(
    () => infoUnitEditor?.infoUnitId
      ? currentCase?.info_units.find((unit) => unit.id === infoUnitEditor.infoUnitId) ?? null
      : null,
    [currentCase, infoUnitEditor],
  );

  const selectedInfoUnitIds = useMemo(() => {
    const ids = new Set(currentCase?.info_units.map((unit) => unit.id) ?? []);
    return selectedNodeIds.filter((id) => ids.has(id));
  }, [currentCase, selectedNodeIds]);

  const editedRelation = useMemo(
    () => relationEditor?.relationId
      ? currentCase?.relations.find((relation) => relation.id === relationEditor.relationId) ?? null
      : null,
    [currentCase, relationEditor],
  );

  const filteredQuoteUnits = useMemo(() => {
    const keyword = quoteSearch.trim().toLowerCase();
    return quoteUnits.filter((unit) => {
      if (unit.role === "group_boundary") return false;
      if (!keyword) return true;
      const file = currentCase?.files.find((item) => item.file_id === unit.file_id);
      return unit.text.toLowerCase().includes(keyword) || file?.filename.toLowerCase().includes(keyword) === true;
    });
  }, [currentCase, quoteSearch, quoteUnits]);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  useEffect(() => () => {
    if (selectionSyncTimerRef.current) clearTimeout(selectionSyncTimerRef.current);
    if (viewportSyncTimerRef.current) clearTimeout(viewportSyncTimerRef.current);
    Object.values(displayLevelSyncTimersRef.current).forEach((timer) => clearTimeout(timer));
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const handleWheel = (event: WheelEvent) => canvasWheelHandlerRef.current(event);
    wrapper.addEventListener("wheel", handleWheel, { passive: false });
    return () => wrapper.removeEventListener("wheel", handleWheel);
  }, []);

  useEffect(() => {
    islandHeightRef.current = islandHeight;
  }, [islandHeight]);

  useEffect(() => {
    const input = islandInputRef.current;
    if (!input) return;
    input.style.height = "auto";
    const nextHeight = Math.min(ISLAND_MAX_INPUT_HEIGHT, Math.max(20, input.scrollHeight));
    input.style.height = `${nextHeight}px`;
  }, [agentError, agentResult, island.text, island.visible]);

  useEffect(() => {
    const islandEl = islandContainerRef.current;
    if (!islandEl || !island.visible) return;
    const nextHeight = Math.max(ISLAND_MIN_HEIGHT, islandEl.offsetHeight);
    if (nextHeight !== islandHeightRef.current) {
      setIslandHeight(nextHeight);
    }
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    setIsland((current) => {
      const x = Math.max(ISLAND_PADDING, Math.min(
        current.x, wrapperRect.width - islandEl.offsetWidth - ISLAND_PADDING));
      const y = Math.max(ISLAND_PADDING, Math.min(
        current.y, wrapperRect.height - nextHeight - ISLAND_PADDING));
      return x === current.x && y === current.y ? current : { ...current, x, y };
    });
  }, [agentError, agentResult, island.text, island.visible, activeIssue, selectedInfoUnitIds.length, agentBusy]);

  useEffect(() => {
    setContextMenu(null);
    setReasoningEditor(null); setReasoningError("");
    const run = agentRuns[JSON.stringify([currentCase?.case_id ?? "", activeIssue])];
    setIsland(current => ({ ...current, visible: Boolean(run?.result || run?.status === "running" || run?.error),
      text: run?.goal ?? "" }));
    const caseId = currentCase?.case_id;
    if (!caseId || (issues.length && !activeIssue) || run) return;
    let cancelled = false;
    void getLatestAgentResult(caseId, activeIssue).then(result => {
      if (!cancelled && result && restoreAgentRun(caseId, activeIssue, result))
        setIsland(current => ({ ...current, visible: false, text: result.goal }));
    }).catch(err => {
      if (!cancelled && !getAgentRun(caseId, activeIssue)) {
        updateAgentRun(caseId, activeIssue, { error: `历史调查结果加载失败：${err instanceof Error ? err.message : "未知错误"}` });
        setIsland(current => ({ ...current, visible: true }));
      }
    });
    return () => { cancelled = true; };
  }, [currentCase?.case_id, activeIssue]);

  useEffect(() => {
    const caseId = currentCase?.case_id;
    let cancelled = false;
    setWorkspaceError(""); workspaceErrorRef.current = "";
    setNodePickerOpen(false);
    if (!caseId) { issueStateRef.current = null; setIssueState(null); return; }
    void (async () => {
      try {
        await workspaceMutationQueueRef.current;
        const data = await getIssueWorkspaces(caseId);
        if (cancelled) return;
        const next = { caseId, data };
        issueStateRef.current = next;
        setIssueState(next);
        if (data.active_issue) queueIssueSave(caseId, { issue: data.active_issue });
      } catch (err) {
        if (!cancelled) setWorkspaceError(`工作区加载失败：${err instanceof Error ? err.message : "未知错误"}`);
      }
    })();
    return () => { cancelled = true; };
  }, [currentCase?.case_id, issues.join("\u0000"), currentCase?.info_units.map(unit => unit.id).join("\u0000")]);

  useLayoutEffect(() => {
    if (!issueCanvas) return;
    setSelectedNodeIds(issueCanvas.selected_node_ids);
    setFocusedNodeId(issueCanvas.focused_node_id);
    const viewport = issueCanvas.viewport;
    const restored = { x: viewport.offset_x, y: viewport.offset_y, zoom: viewport.zoom };
    transformRef.current = restored;
    setTransform(restored);
    setContextMenu(null);
    setNodePickerOpen(false);
  }, [issueState?.caseId, activeIssue]);

  function pickSelectedNodeIds(nextCase: CaseData | null) {
    if (!nextCase) return [] as string[];
    const canvas = issueStateRef.current?.caseId === nextCase.case_id
      ? issueStateRef.current.data.workspaces[issueStateRef.current.data.active_issue ?? ""]?.canvas : null;
    const ids = canvas?.selected_node_ids ?? nextCase.workspace_state?.selected_card_ids ?? [];
    const known = new Set([...nextCase.info_units.map(unit => unit.id), ...nextCase.reasoning_views.map(view => view.id), ...reasoning.hypotheses.map(h => h.id), ...reasoning.gaps.map(g => g.id)]);
    if (canvas || ids.length > 0) return ids.filter(id => known.has(id));
    const focused = nextCase.workspace_state?.focused_card_id;
    return focused ? [focused] : [];
  }

  function pickFocusedNodeId(nextCase: CaseData | null) {
    if (!nextCase) return null;
    return pickSelectedNodeIds(nextCase)[0] ?? null;
  }

  const [nodeVisualLevels, setNodeVisualLevels] = useState<Record<string, 0 | 1 | 2 | 3>>({});
  useEffect(() => { setNodeVisualLevels({}); }, [viewScope]);

  function getNodeVisualLevel(node: CanvasNode): 0 | 1 | 2 | 3 {
    if (nodeVisualLevels[node.id] !== undefined) return nodeVisualLevels[node.id];
    return canvasVisualLevel(transform.zoom, node.level, node.id === focusedNodeId);
  }

  function getNodeHeaderKind(node: CanvasNode): string {
    if (node.semanticRole === "conflict") return "冲突";
    if (node.source === "meta") return node.actionLabel || "";
    if (node.source === "inference") return "推论";
    if (node.source === "law") return "法条";
    if (node.source === "evidence") return "证据";
    return "";
  }

  useEffect(() => {
    void (async () => {
      try {
        const [current, cases] = await Promise.all([getCase(), listCases()]);
        setCurrentCase(current.case);
        setCaseOptions(cases.cases);

        if (current.case?.case_id) {
          setSelectedCaseId(current.case.case_id);
          setSelectedNodeIds(pickSelectedNodeIds(current.case));
          setFocusedNodeId(pickFocusedNodeId(current.case));
          const viewport = current.case.workspace_state?.viewport;
          if (viewport) {
            setTransform(clampViewportToWrapper({
              x: viewport.offset_x,
              y: viewport.offset_y,
              zoom: clampZoom(viewport.zoom),
            }, wrapperRef.current));
          }
          return;
        }

        const selected = cases.cases.find((item) => item.is_current) ?? cases.cases[0];
        if (selected) {
          setSelectedCaseId(selected.case_id);
        }
      } catch {
        // ignore initial load failures
      }
    })();
  }, []);

  useEffect(() => {
    if (selectedNodeIds.length === 0) {
      setFocusedNodeId(issueCanvas ? issueCanvas.focused_node_id : currentCase?.workspace_state?.focused_card_id ?? null);
      return;
    }

    setFocusedNodeId((current) => {
      if (current && selectedNodeIds.includes(current)) return current;
      return selectedNodeIds[selectedNodeIds.length - 1] ?? null;
    });
  }, [currentCase?.workspace_state?.focused_card_id, selectedNodeIds, activeIssue]);

  useEffect(() => {
    const clampCurrentViewport = () => {
      setTransform((current) => clampViewportToWrapper(current, wrapperRef.current));
    };

    clampCurrentViewport();
    window.addEventListener("resize", clampCurrentViewport);
    return () => window.removeEventListener("resize", clampCurrentViewport);
  }, []);

  useEffect(() => {
    const onWindowClick = (event: MouseEvent) => {
      if (contextMenuRef.current && !event.composedPath().includes(contextMenuRef.current)) setContextMenu(null);
      if (!caseSelectorRef.current) return;
      if (event.composedPath().includes(caseSelectorRef.current)) return;
      setCaseMenuOpen(false);
      setCaseNameEditing(false);
      setCaseNameDraft("");
    };
    window.addEventListener("click", onWindowClick);
    return () => window.removeEventListener("click", onWindowClick);
  }, []);

  useEffect(() => {
    if (!caseNameEditing) return;
    caseNameInputRef.current?.focus();
    caseNameInputRef.current?.select();
  }, [caseNameEditing, selectedCaseId]);

  const allFiles = useMemo<FileTreeItem[]>(() => {
    const items: FileTreeItem[] = [];

    evidences.forEach((item) => {
      items.push({
        id: item.id,
        name: item.file.name,
        type: item.type === "image" ? "image" : "document",
        status: evidenceStatusLabel(item.status),
        source: "queued",
        subText: `${formatFileDate(item.file.lastModified)} | ${readableBytes(item.file.size)}`,
      });
    });

    (currentCase?.files ?? []).forEach((file) => {
      items.push({
        id: file.file_id,
        name: file.filename,
        type: file.file_type === "image" ? "image" : "document",
        status: parseStatusLabel(file.parse_status),
        source: "parsed",
        subText: `${formatFileDate(file.uploaded_at)} | ${readableBytes(file.file_size ?? 0)}`,
      });
    });

    const keyword = searchKeyword.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter((item) => item.name.toLowerCase().includes(keyword));
  }, [evidences, currentCase, searchKeyword]);

    const allCanvasData = useMemo(() => {
    if (!currentCase) {
      return { nodes: [] as CanvasNode[], edges: [] as CanvasEdge[] };
    }

    const nodes: CanvasNode[] = [];
    const edges: CanvasEdge[] = [];

    currentCase.meta_cards.forEach((card, index) => {
      const matchedInfoUnit = findMatchedInfoUnit(currentCase, card);
      const description = card.detail.description || card.summary || card.title;
      nodes.push({
        id: card.id,
        label: card.title,
        meta: card.summary || card.detail.description || card.info_subtype || card.info_type,
        actionLabel: infoTypeLabel(card.info_type),
        detailFields: buildDetailFields([
          ["subType", card.info_subtype],
          ["description", description],
          ["speaker", matchedInfoUnit?.speaker ?? null],
          ["side", matchedInfoUnit?.side ?? null],
          ["actor", matchedInfoUnit?.actor ?? null],
          ["target", matchedInfoUnit?.target ?? null],
          ["relatedIssue", matchedInfoUnit?.related_issue ?? null],
          ["sourceQuotes", matchedInfoUnit?.source_refs.map((ref) => ref.quote) ?? []],
        ]),
        kind: kindFromInfoType(card.info_type),
        source: "meta",
        level: card.display_level,
        state: "normal",
        x: card.position?.x ?? (120 + (index % 4) * 280),
        y: card.position?.y ?? (120 + Math.floor(index / 4) * 170),
      });
    });

    currentCase.inference_cards.slice(0, 16).forEach((card, index) => {
      const isConflictCard = card.inference_type === "conflict";
      const conflictDetail = isConflictCard ? buildConflictDetail(currentCase, card) : undefined;
      nodes.push({
        id: card.id,
        label: card.title,
        meta: card.detail.claim,
        actionLabel: isConflictCard ? "冲突" : "推论",
        detailFields: buildDetailFields([
          ["ID", card.id],
          ["InferenceType", card.inference_type],
          ["Decision", card.decision],
          ["Claim", card.detail.claim],
          ["ReasoningSteps", card.detail.reasoning_steps],
          ["Supporting", card.detail.supporting_card_ids],
          ["Opposing", card.detail.opposing_card_ids],
          ["Missing", card.detail.missing_card_ids],
          ["Confidence", card.detail.confidence],
                  ]),
        kind: "claim",
        source: "inference",
        level: card.display_level,
        state: conflictDetail?.state === "muted" ? "missing" : "normal",
        semanticRole: isConflictCard ? "conflict" : "default",
        conflictDetail,
        x: card.position?.x ?? (1320 + (index % 2) * 300),
        y: card.position?.y ?? (160 + Math.floor(index / 2) * 180),
      });
    });

    currentCase.law_cards.slice(0, 12).forEach((card, index) => {
      nodes.push({
        id: card.id,
        label: card.title,
        meta: card.detail.title_full || card.summary || `${card.source_type} / ${card.norm_level}`,
        actionLabel: "法条",
        detailFields: buildDetailFields([
          ["ID", card.id],
          ["SourceType", card.source_type],
          ["NormLevel", card.norm_level],
          ["ArticleNo", card.detail.article_no],
          ["TitleFull", card.detail.title_full],
          ["EffectiveStatus", card.detail.effective_status],
          ["SourceUrl", card.detail.source_url],
          ["Keywords", card.detail.keywords],
          ["Text", card.detail.text],
          ["Summary", card.summary],
        ]),
        kind: "law",
        source: "law",
        level: card.display_level,
        state: "normal",
        x: card.position?.x ?? (1880 + (index % 2) * 300),
        y: card.position?.y ?? (140 + Math.floor(index / 2) * 180),
      });
    });

    const existingNodeIds = new Set(nodes.map((node) => node.id));
    const missingEvidenceIds = new Set<string>();
    currentCase.inference_cards.forEach((card) => {
      (card.detail?.missing_card_ids ?? []).forEach((missingId) => {
        const normalized = missingId.trim();
        if (!normalized) return;
        if (existingNodeIds.has(normalized)) return;
        missingEvidenceIds.add(normalized);
      });
    });

    Array.from(missingEvidenceIds)
      .slice(0, 18)
      .forEach((missingId, index) => {
        nodes.push({
          id: `missing-${missingId}`,
          label: "待补充",
          meta: `缺失证据: ${missingId}`,
          detailFields: buildDetailFields([
            ["Type", "待补充"],
            ["MissingTarget", missingId],
          ]),
          kind: "object",
          source: "placeholder",
          level: 2,
          state: "missing",
          x: 440 + (index % 2) * 460,
          y: 620 + Math.floor(index / 2) * 164,
        });
      });

    evidences.slice(0, 12).forEach((item, index) => {
      nodes.push({
        id: `queued-${item.id}`,
        label: item.file.name,
        meta: item.type,
        actionLabel: "证据",
        detailFields: buildDetailFields([
          ["ID", item.id],
          ["File", item.file.name],
          ["MimeType", item.file.type],
          ["Size", readableBytes(item.file.size)],
          ["Status", item.status],
        ]),
        kind: "evidence",
        source: "evidence",
        level: 1,
        state: "normal",
        x: 120 + (index % 3) * 280,
        y: 1180 + Math.floor(index / 3) * 160,
      });
    });

    currentCase.edges.forEach((edge) => {
      const businessRelation = currentCase.relations.find((relation) => relation.id === edge.id) ?? null;
      edges.push({
        id: edge.id,
        sourceId: edge.source,
        targetId: edge.target,
        relationType: edgeTypeLabel(edge.edge_type, edge.relation_type || edge.label),
        strength: edgeStrength(edge.edge_type),
        businessRelationType: businessRelation?.relation_type ?? null,
      });
    });

    for (const obj of [...reasoning.hypotheses, ...reasoning.gaps]) {
      const hypothesis = "judgment" in obj;
      nodes.push({ id: obj.id, label: hypothesis ? "假设" : "证据缺口", meta: obj.content,
        actionLabel: hypothesis ? judgments[obj.judgment] : obj.status === "open" ? "未解决" : "已解决",
        detailFields: [], kind: "claim", source: hypothesis ? "hypothesis" : "gap", level: 2,
        x: 800, y: 200 });
    }
    for (const link of reasoning.links) edges.push({ id: link.id, sourceId: link.info_unit_id, targetId: link.hypothesis_id,
      relationType: meanings[link.meaning], strength: 2, businessRelationType: null, reasoningMeaning: link.meaning, reasoningLinkId: link.id });
    for (const gap of reasoning.gaps) for (const hid of gap.hypothesis_ids) edges.push({ id: `${gap.id}:${hid}`,
      sourceId: gap.id, targetId: hid, relationType: gap.status === "resolved" ? "已解决缺口" : "待补证据", strength: 2, businessRelationType: null, reasoningMeaning: "gap" });
    return { nodes, edges };
  }, [currentCase, evidences, reasoning]);

  const canvasData = useMemo(() => {
    if (issues.length && !issueCanvas) return { nodes: [], edges: [] };
    const visible = issueCanvas ? new Set(issueCanvas.visible_node_ids) : null;
    const nodes = allCanvasData.nodes.filter(node => !visible || visible.has(node.id)).map((node, index) => ({
      ...node, level: issueCanvas?.display_levels[node.id] ?? node.level,
      x: issueCanvas ? issueCanvas.node_positions[node.id]?.x ?? (120 + (index % 2) * 440) : node.x,
      y: issueCanvas ? issueCanvas.node_positions[node.id]?.y ?? (120 + Math.floor(index / 2) * 210) : node.y,
    }));
    const ids = new Set(nodes.map(node => node.id));
    return { nodes, edges: allCanvasData.edges.filter(edge => ids.has(edge.sourceId) && ids.has(edge.targetId)) };
  }, [allCanvasData, issueCanvas, issues.length]);

  const canvasNodeIdsKey = canvasData.nodes.map((node) => node.id).join("\u0000");
  const canvasNodeLayoutKey = canvasData.nodes.map((node) => `${node.id}:${node.level}`).join("\u0000");

  useEffect(() => {
    if (canvasData.nodes.length === 0) {
      setNodePositions({});
      return;
    }

    const scope = `${currentCase?.case_id}\u0000${activeIssue}`;
    const switched = positionsScopeRef.current !== scope;
    positionsScopeRef.current = scope;
    setNodePositions((previous) => {
      const next: Record<string, Point> = switched ? {} : { ...previous };
      let changed = switched;
      canvasData.nodes.forEach((node) => {
        if (!next[node.id]) {
          next[node.id] = issueCanvas?.node_positions[node.id] ?? { x: node.x, y: node.y };
          changed = true;
        }
      });
      Object.keys(next).forEach((id) => {
        if (!canvasData.nodes.some((node) => node.id === id)) {
          delete next[id];
          changed = true;
        }
      });
      return changed ? next : previous;
    });
  }, [canvasNodeIdsKey, currentCase?.case_id, activeIssue]);

  useEffect(() => {
    const handleMove = (event: MouseEvent) => {
      const draggingNode = nodeDragRef.current;
      if (draggingNode) {
        const dx = (event.clientX - draggingNode.startMouseX) / draggingNode.zoom;
        const dy = (event.clientY - draggingNode.startMouseY) / draggingNode.zoom;
        pendingDragRef.current = { id: draggingNode.id, x: draggingNode.startX + dx, y: draggingNode.startY + dy };

        if (dragRafRef.current === null) {
          dragRafRef.current = window.requestAnimationFrame(() => {
            dragRafRef.current = null;
            const pending = pendingDragRef.current;
            if (!pending) return;
            const nextPoint = { x: pending.x, y: pending.y };
            dragPreviewPointRef.current = nextPoint;
            setNodePositions((previous) => {
              const current = previous[pending.id];
              if (current && current.x === nextPoint.x && current.y === nextPoint.y) {
                return previous;
              }
              return {
                ...previous,
                [pending.id]: nextPoint,
              };
            });
          });
        }
        return;
      }

      const draggingIsland = islandDragRef.current;
      if (draggingIsland) {
        const wrapper = wrapperRef.current;
        if (!wrapper) return;
        const rect = wrapper.getBoundingClientRect();
        const rawX = event.clientX - rect.left - draggingIsland.offsetX;
        const rawY = event.clientY - rect.top - draggingIsland.offsetY;
        const clampedX = Math.max(ISLAND_PADDING, Math.min(rawX, rect.width - ISLAND_WIDTH - ISLAND_PADDING));
        const currentIslandHeight = islandContainerRef.current?.offsetHeight ?? islandHeightRef.current;
        const clampedY = Math.max(ISLAND_PADDING, Math.min(rawY, rect.height - currentIslandHeight - ISLAND_PADDING));
        setIsland((current) => ({ ...current, x: clampedX, y: clampedY }));
        return;
      }

      const pan = panStateRef.current;
      if (!pan.active) return;
      const dx = event.clientX - pan.startMouseX;
      const dy = event.clientY - pan.startMouseY;
      pendingPanRef.current = clampViewportToWrapper({
        x: pan.startX + dx,
        y: pan.startY + dy,
        zoom: transformRef.current.zoom,
      }, wrapperRef.current);

      if (panRafRef.current === null) {
        panRafRef.current = window.requestAnimationFrame(() => {
          panRafRef.current = null;
          const pending = pendingPanRef.current;
          if (!pending) return;
          transformRef.current = { ...transformRef.current, x: pending.x, y: pending.y };
          setTransform(transformRef.current);
        });
      }
    };

    const handleUp = () => {
      const draggedNode = nodeDragRef.current;
      const wasPanning = panStateRef.current.active;
      let finalPanTransform = transformRef.current;

      if (islandDragRef.current) {
        const wrapper = wrapperRef.current;
        if (wrapper) {
          const rect = wrapper.getBoundingClientRect();
          setIsland((current) => {
            if (!current.visible) return current;
            const currentIslandHeight = islandContainerRef.current?.offsetHeight ?? islandHeightRef.current;
            const bottomGap = rect.height - (current.y + currentIslandHeight);
            if (bottomGap <= ISLAND_BOTTOM_DOCK_THRESHOLD) {
              const dockX = Math.max(ISLAND_PADDING, (rect.width - ISLAND_WIDTH) / 2);
              const dockY = Math.max(ISLAND_PADDING, rect.height - currentIslandHeight - ISLAND_PADDING);
              return { ...current, x: dockX, y: dockY };
            }
            return current;
          });
        }
      }

      islandDragRef.current = null;
      panStateRef.current.active = false;
      nodeDragRef.current = null;

      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (panRafRef.current !== null) {
        window.cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
      if (wasPanning && pendingPanRef.current) {
        finalPanTransform = {
          ...transformRef.current,
          x: pendingPanRef.current.x,
          y: pendingPanRef.current.y,
        };
        transformRef.current = finalPanTransform;
        setTransform(finalPanTransform);
      }

      if (draggedNode) {
        const pending = pendingDragRef.current;
        const finalPoint = pending
          ? { x: pending.x, y: pending.y }
          : dragPreviewPointRef.current ?? nodePositions[draggedNode.id];

        if (finalPoint) {
          setNodePositions((previous) => ({
            ...previous,
            [draggedNode.id]: finalPoint,
          }));
          void persistCardPosition(draggedNode.id, finalPoint);
        }
      }

      setDraggingNodeId(null);
      pendingDragRef.current = null;
      pendingPanRef.current = null;
      dragPreviewPointRef.current = null;

      if (wasPanning) {
        void persistWorkspace(finalPanTransform);
      }
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (panRafRef.current !== null) {
        window.cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
    };
  }, [nodePositions, currentCase, activeIssue]);

  function addDroppedFiles(fileList: FileList | File[]) {
    const list = Array.from(fileList);
    if (list.length === 0) return;

    let nextFiles: File[] = [];
    setEvidences((current) => {
      const next = [
        ...current,
        ...list.map((file) => ({
          id: `evidence-${Date.now()}-${file.name}`,
          status: "pending" as const,
          type: inferType(file),
          file,
        })),
      ];
      nextFiles = next.map((item) => item.file);
      return next;
    });

    setError("");
    setIsDropSelected(true);
    setTimeout(() => {
      void submitCase(nextFiles);
    }, 0);
  }

  function onDropUpload(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDropActive(false);
    if (event.dataTransfer.files?.length) {
      addDroppedFiles(event.dataTransfer.files);
    }
  }

  function removeEvidence(id: string) {
    setEvidences((current) => current.filter((item) => item.id !== id));
  }

  function stopProgressTimer() {
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }

  async function submitCase(filesOverride?: File[]) {
    const files = filesOverride ?? evidences.map((item) => item.file);

    if (files.length === 0) {
      setError("Please add at least one file.");
      return;
    }

    setCaseLoading(true);
    setUploadStage("uploading");
    setUploadDisplayText(formatUploadFileNames(files));
    setError("");
    setUploadProgress(3);

    stopProgressTimer();
    progressTimerRef.current = setInterval(() => {
      setUploadProgress((current) => (current >= 90 ? current : current + 3));
    }, 180);

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setEvidences((current) => current.map((item) => ({ ...item, status: "submitted" as const })));

    try {
      const response = currentCase?.case_id
        ? await appendFilesToCase(currentCase.case_id, files, controller.signal)
        : await createCase(currentCase?.case_title ?? "未命名案件", files, controller.signal);
      setUploadProgress(100);
      setCurrentCase(response.case);
      closeInfoUnitEditor();
      closeRelationEditor();
      setSelectedNodeIds(pickSelectedNodeIds(response.case));
      setFocusedNodeId(pickFocusedNodeId(response.case));
      if (!issueCanvas && response.case.workspace_state?.viewport) {
        const viewport = response.case.workspace_state.viewport;
        setTransform(clampViewportToWrapper({
          x: viewport.offset_x,
          y: viewport.offset_y,
          zoom: clampZoom(viewport.zoom),
        }, wrapperRef.current));
      }
      setEvidences([]);
      setUploadStage("idle");
      try {
        const cases = await listCases();
        setCaseOptions(cases.cases);
        setSelectedCaseId(response.case.case_id);
      } catch {
        // ignore refresh failures
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setEvidences((current) => current.map((item) => ({ ...item, status: "pending" as const })));
        setError(err instanceof Error ? err.message : "Unknown error");
        setUploadStage("idle");
      }
    } finally {
      stopProgressTimer();
      uploadAbortRef.current = null;
      setCaseLoading(false);
    }
  }

  async function onRunExtraction() {
    if (!currentCase) return;
    const workflowId = crypto.randomUUID();
    setExtractionRunning(true);
    setError("");
    try {
      const extracted = await runExtraction({ case_id: currentCase.case_id, workflow_id: workflowId });
      if (extracted === null) {
        setError("没有尚未提取的已解析新材料。请先上传新文件。");
        return;
      }
      try {
        await runRelation({ case_id: currentCase.case_id, workflow_id: workflowId });
      } catch (relationError) {
        const refreshed = await getCaseById(currentCase.case_id);
        setCurrentCase(refreshed.case);
        setSelectedNodeIds(pickSelectedNodeIds(refreshed.case));
        setFocusedNodeId(pickFocusedNodeId(refreshed.case));
        setError(`Extraction 已保存；Relation 生成失败：${relationError instanceof Error ? relationError.message : "未知错误"}`);
        return;
      }
      const refreshed = await getCaseById(currentCase.case_id);
      setCurrentCase(refreshed.case);
      setSelectedNodeIds(pickSelectedNodeIds(refreshed.case));
      setFocusedNodeId(pickFocusedNodeId(refreshed.case));
    } catch (err) {
      setError(`Extraction failed: ${err instanceof Error ? err.message : "Unknown error"}`);
    } finally {
      setExtractionRunning(false);
    }
  }

  function onCancelUpload() {
    uploadAbortRef.current?.abort();
    stopProgressTimer();
    setCaseLoading(false);
    setUploadProgress(0);
    setUploadStage("idle");
    setUploadDisplayText("");
    setEvidences((current) => current.map((item) => ({ ...item, status: "pending" as const })));
  }

  async function onClearCase() {
    uploadAbortRef.current?.abort();
    stopProgressTimer();
    setUploadProgress(0);
    setError("");
    await deleteCase();
    closeInfoUnitEditor();
    closeRelationEditor();
    setCurrentCase(null);
    setSelectedNodeIds([]);
    setFocusedNodeId(null);
    setDraggingNodeId(null);
    setEvidences([]);
    setNodePositions({});
    setTransform(clampViewportToWrapper({ x: 0, y: 0, zoom: 1 }, wrapperRef.current));
    setUploadStage("idle");
    setUploadDisplayText("");
    try {
      const cases = await listCases();
      setCaseOptions(cases.cases);
      const selected = cases.cases.find((item) => item.is_current) ?? cases.cases[0];
      setSelectedCaseId(selected?.case_id ?? "");
    } catch {
      // ignore refresh failures
    }
  }

  function enqueueWorkspaceMutation(mutation: () => Promise<void>): Promise<void> {
    const queued = workspaceMutationQueueRef.current.catch(() => undefined).then(mutation);
    workspaceMutationQueueRef.current = queued.catch(() => undefined);
    return queued;
  }

  function reasoningPosition(index = 0, rowHeight = 180): Point {
    const origin = { x: Math.max(20, -transformRef.current.x / transformRef.current.zoom + 20),
      y: Math.max(80, -transformRef.current.y / transformRef.current.zoom + 80) };
    const columns = Math.max(1, Math.floor((wrapperRef.current?.clientWidth ?? 1000) / transformRef.current.zoom / 360));
    let free = 0;
    const visible = new Set(issueCanvas?.visible_node_ids ?? []);
    for (let slot = 0; slot < 60; slot++) {
      const point = { x: origin.x + (slot % columns) * 360, y: origin.y + Math.floor(slot / columns) * rowHeight };
      const occupied = allCanvasData.nodes.some(node => {
        if (!visible.has(node.id)) return false;
        const p = nodePositions[node.id] ?? issueCanvas?.node_positions[node.id] ?? node;
        const size = getNodeSize(node.id);
        return point.x < p.x + size.width + 20 && point.x + 350 > p.x && point.y < p.y + size.height + 20 && point.y + rowHeight - 20 > p.y;
      });
      if (!occupied && free++ === index) return point;
    }
    return { x: 1100, y: 160 + index * 180 };
  }

  function openReasoningEditor(target: ReasoningEditorTarget) {
    setContextMenu(null); setReasoningError(""); setReasoningEditor(target);
  }

  function reasoningFailure(err: unknown) {
    const text = err instanceof Error ? err.message : "";
    return text.includes("stale_investigation_change") ? "这些对象已有后续编辑或依赖，无法撤销或恢复整轮变更。请直接编辑当前对象。"
      : text.includes("stale_reasoning_proposal") ? "调查期间推理或材料已被修改，请重新调查。原变更未写入。"
      : text.includes("duplicate_evidence_link") ? "该信息已与此假设关联，请编辑已有连线。"
      : "保存推理失败，内容尚未保存，请重试。";
  }

  function mergeReasoningWorkspaces(caseId: string, issue: string, workspaces: IssueWorkspaces, previousVisible: Set<string>) {
    if (agentCaseIdRef.current !== caseId || issueStateRef.current?.caseId !== caseId) return;
    // Only merge server-owned reasoning and new membership/positions. The
    // user may have panned or selected while this write was in flight.
    const latest = issueStateRef.current;
    if (!latest) return;
    const local = latest.data.workspaces[issue];
    const remote = workspaces.workspaces[issue];
    if (!local || !remote) return;
    const remoteIds = new Set([...remote.reasoning.hypotheses, ...remote.reasoning.gaps].map(obj => obj.id));
    const deletedIds = new Set([...local.reasoning.hypotheses, ...local.reasoning.gaps]
      .filter(obj => !remoteIds.has(obj.id)).map(obj => obj.id));
    const merged = { ...local, reasoning: remote.reasoning, canvas: { ...local.canvas,
      visible_node_ids: [...new Set([...local.canvas.visible_node_ids, ...remote.canvas.visible_node_ids.filter(id => !previousVisible.has(id))])].filter(id => !deletedIds.has(id)),
      selected_node_ids: local.canvas.selected_node_ids.filter(id => !deletedIds.has(id)),
      focused_node_id: deletedIds.has(local.canvas.focused_node_id ?? "") ? null : local.canvas.focused_node_id,
      node_positions: Object.fromEntries(Object.entries({ ...remote.canvas.node_positions, ...local.canvas.node_positions }).filter(([id]) => !deletedIds.has(id))),
      display_levels: Object.fromEntries(Object.entries(local.canvas.display_levels).filter(([id]) => !deletedIds.has(id))),
    } };
    const next = { ...latest, data: { ...latest.data, workspaces: { ...latest.data.workspaces, [issue]: merged } } };
    issueStateRef.current = next; setIssueState(next);
    // Background merges must not move the currently displayed selection/view.
    return next.data.active_issue === issue ? remote : undefined;
  }

  async function refreshReasoning(caseId: string, issue: string, previousVisible: Set<string>) {
    await enqueueWorkspaceMutation(async () => {
      const workspaces = await getIssueWorkspaces(caseId);
      mergeReasoningWorkspaces(caseId, issue, workspaces, previousVisible);
    });
  }

  async function reverseAgentRun(runId: string, restore: boolean) {
    if (!currentCase || !activeIssue || reasoningBusy) return;
    const caseId = currentCase.case_id, issue = activeIssue;
    setReasoningBusy(true); setReasoningError("");
    try {
      await enqueueWorkspaceMutation(async () => {
        const previousVisible = new Set(issueStateRef.current?.data.workspaces[issue]?.canvas.visible_node_ids ?? []);
        const response = await reverseInvestigationChanges(caseId, { issue, run_id: runId, restore });
        if (mergeReasoningWorkspaces(caseId, issue, response.workspaces, previousVisible)) {
          const canvas = issueStateRef.current!.data.workspaces[issue].canvas;
          setSelectedNodeIds(canvas.selected_node_ids); setFocusedNodeId(canvas.focused_node_id);
        }
      });
    } catch (err) {
      if (agentCaseIdRef.current === caseId && issueStateRef.current?.data.active_issue === issue) setReasoningError(reasoningFailure(err));
    } finally { setReasoningBusy(false); }
  }

  async function retryAgentRun(runId: string) {
    if (!currentCase || !activeIssue || reasoningBusy) return;
    const caseId = currentCase.case_id, issue = activeIssue;
    setReasoningBusy(true); setReasoningError("");
    try {
      await enqueueWorkspaceMutation(async () => {
        const previousVisible = new Set(issueStateRef.current?.data.workspaces[issue]?.canvas.visible_node_ids ?? []);
        const response = await retryInvestigationChanges(caseId, { issue, run_id: runId });
        mergeReasoningWorkspaces(caseId, issue, response.workspaces, previousVisible);
        const run = agentRuns[JSON.stringify([caseId, issue])];
        if (run?.result?.run_id === runId)
          updateAgentRun(caseId, issue, { result: { ...run.result, workspace_commit: response.workspace_commit } }, runId);
      });
    } catch (err) {
      if (agentCaseIdRef.current === caseId && issueStateRef.current?.data.active_issue === issue) setReasoningError(reasoningFailure(err));
    } finally { setReasoningBusy(false); }
  }

  async function mutateReasoning(edit: ReasoningEdit) {
    if (!currentCase || !activeIssue || reasoningBusy) return;
    const caseId = currentCase.case_id;
    const issue = activeIssue;
    setReasoningBusy(true); setReasoningError("");
    try {
      let objectId = "";
      await enqueueWorkspaceMutation(async () => {
        const previousVisible = new Set(issueStateRef.current?.data.workspaces[issue]?.canvas.visible_node_ids ?? []);
        const response = await editIssueReasoning(caseId, { ...edit, position: edit.position ?? reasoningPosition() });
        objectId = response.object_id;
        const remote = mergeReasoningWorkspaces(caseId, issue, response.workspaces, previousVisible);
        if (!remote) return;
        const point = remote.canvas.node_positions[objectId];
        const rect = wrapperRef.current?.getBoundingClientRect();
        if (point && rect && !previousVisible.has(objectId)) {
          const view = transformRef.current;
          const x = point.x * view.zoom + view.x, y = point.y * view.zoom + view.y;
          if (x < 0 || y < 0 || x + 330 * view.zoom > rect.width || y + 170 * view.zoom > rect.height)
            applyCanvasTransform({ ...view, x: rect.width / 2 - (point.x + 165) * view.zoom,
              y: rect.height / 2 - (point.y + 85) * view.zoom });
        }
      });
      if (agentCaseIdRef.current === caseId && issueStateRef.current?.data.active_issue === issue) {
        setReasoningEditor(null);
        if (edit?.delete_hypothesis_id || edit?.delete_gap_id) {
          const canvas = issueStateRef.current.data.workspaces[issue].canvas;
          setSelectedNodeIds(canvas.selected_node_ids); setFocusedNodeId(canvas.focused_node_id);
          scheduleSelectionSync(canvas.selected_node_ids, canvas.focused_node_id);
        } else if (edit?.hypothesis || edit?.gap) {
          setSelectedNodeIds([objectId]); setFocusedNodeId(objectId);
          scheduleSelectionSync([objectId], objectId);
        }
      }
    } catch (err) {
      if (agentCaseIdRef.current === caseId && issueStateRef.current?.data.active_issue === issue) setReasoningError(reasoningFailure(err));
    } finally { setReasoningBusy(false); }
  }

  function investigateReasoning(id: string, question: string) {
    setReasoningEditor(null); setSelectedNodeIds([id]); setFocusedNodeId(id);
    scheduleSelectionSync([id], id);
    openAgentAt(20, 70); setIsland(current => ({ ...current, text: question }));
  }

  function queueIssueSave(caseId: string, patch: { issue: string; status?: IssueStatus; canvas?: IssueCanvas }) {
    const latest = issueStateRef.current;
    const workspace = latest?.caseId === caseId ? latest.data.workspaces[patch.issue] : null;
    // Every acknowledgement covers a complete Issue snapshot, including changes
    // whose earlier write may have failed.
    const snapshot = workspace ? { ...workspace, ...patch } : patch;
    setWorkspaceSaving(count => count + 1);
    void enqueueWorkspaceMutation(async () => {
      const atWrite = issueStateRef.current?.caseId === caseId ? issueStateRef.current.data.workspaces[patch.issue] : null;
      await updateIssueWorkspace(caseId, { issue: patch.issue, status: atWrite?.status ?? snapshot.status, canvas: atWrite?.canvas ?? snapshot.canvas });
      if (issueStateRef.current?.caseId === caseId) { setWorkspaceError(""); workspaceErrorRef.current = ""; }
    }).catch(err => {
      if (issueStateRef.current?.caseId === caseId) {
        workspaceErrorRef.current = `工作区尚未保存：${err instanceof Error ? err.message : "未知错误"}`;
        setWorkspaceError(workspaceErrorRef.current);
      }
    }).finally(() => setWorkspaceSaving(count => count - 1));
  }

  function patchIssueCanvas(patch: Partial<IssueCanvas>) {
    const state = issueStateRef.current;
    const workspace = state?.data.workspaces[activeIssue];
    if (!state || state.caseId !== currentCase?.case_id || !workspace) return;
    const canvas = { ...workspace.canvas, ...patch };
    const next = { ...state, data: { ...state.data, workspaces: {
      ...state.data.workspaces, [activeIssue]: { ...workspace, canvas },
    } } };
    issueStateRef.current = next;
    setIssueState(next);
    queueIssueSave(state.caseId, { issue: activeIssue, canvas });
  }

  async function switchIssue(issue: string) {
    const state = issueStateRef.current;
    if (!state || reasoningBusy || issue === activeIssue || !state.data.workspaces[issue]) return;
    // Finish the old canvas before changing scope, including any pending pan.
    const canvas = state.data.workspaces[activeIssue]?.canvas;
    if (canvas) patchIssueCanvas({ node_positions: { ...canvas.node_positions, ...nodePositions },
      viewport: { zoom: transformRef.current.zoom, offset_x: transformRef.current.x, offset_y: transformRef.current.y } });
    if (selectionSyncTimerRef.current) clearTimeout(selectionSyncTimerRef.current);
    if (viewportSyncTimerRef.current) clearTimeout(viewportSyncTimerRef.current);
    Object.values(displayLevelSyncTimersRef.current).forEach(clearTimeout);
    await workspaceMutationQueueRef.current;
    if (workspaceErrorRef.current || issueStateRef.current?.caseId !== state.caseId) return;
    const next = { ...issueStateRef.current!, data: { ...issueStateRef.current!.data, active_issue: issue } };
    issueStateRef.current = next;
    setIssueState(next);
    queueIssueSave(state.caseId, { issue });
  }

  function changeIssueStatus(status: IssueStatus) {
    const state = issueStateRef.current;
    const workspace = state?.data.workspaces[activeIssue];
    if (!state || !workspace) return;
    const next = { ...state, data: { ...state.data, workspaces: {
      ...state.data.workspaces, [activeIssue]: { ...workspace, status },
    } } };
    issueStateRef.current = next;
    setIssueState(next);
    queueIssueSave(state.caseId, { issue: activeIssue, status });
  }

  function addVisibleNodes(ids: string[]) {
    const canvas = issueStateRef.current?.data.workspaces[activeIssue]?.canvas;
    if (!canvas) return;
    const positions = { ...canvas.node_positions };
    ids.forEach((id, index) => {
      if (!positions[id]) positions[id] = nodePositions[id] ?? {
        x: Math.max(0, (120 - transformRef.current.x) / transformRef.current.zoom + index * 40),
        y: Math.max(70, (140 - transformRef.current.y) / transformRef.current.zoom + index * 40),
      };
    });
    patchIssueCanvas({ visible_node_ids: [...new Set([...canvas.visible_node_ids, ...ids])], node_positions: positions });
  }

  function hideSelectedNodes() {
    const canvas = issueStateRef.current?.data.workspaces[activeIssue]?.canvas;
    if (!canvas) return;
    const hidden = new Set(selectedInfoUnitIds);
    patchIssueCanvas({ visible_node_ids: canvas.visible_node_ids.filter(id => !hidden.has(id)),
      selected_node_ids: [], focused_node_id: null });
    setSelectedNodeIds([]);
    setFocusedNodeId(null);
  }

  function restoreLegacyNodes() {
    if (!currentCase) return;
    // The former canvas displayed the case nodes. Retain explicit coordinates,
    // including nodes hidden by the initial related_issue recommendation.
    const canvas = issueStateRef.current?.data.workspaces[activeIssue]?.canvas;
    if (!canvas) return;
    patchIssueCanvas({ visible_node_ids: [...new Set([...canvas.visible_node_ids, ...allCanvasData.nodes.filter(node => !["placeholder", "evidence", "hypothesis", "gap"].includes(node.source)).map(node => node.id)])],
      node_positions: { ...Object.fromEntries(allCanvasData.nodes.map(node => [node.id, { x: node.x, y: node.y }])),
        ...currentCase.workspace_state.node_positions, ...canvas.node_positions } });
  }

  async function persistWorkspace(nextTransform: CanvasTransform) {
    if (!currentCase?.case_id) return;
    if (issueCanvas) { patchIssueCanvas({ viewport: { zoom: nextTransform.zoom, offset_x: nextTransform.x, offset_y: nextTransform.y } }); return; }
    if (issues.length) return;
    try {
      await enqueueWorkspaceMutation(async () => {
        await updateWorkspaceState(currentCase.case_id, {
          viewport: {
            zoom: nextTransform.zoom,
            offset_x: nextTransform.x,
            offset_y: nextTransform.y,
          },
        });
      });
    } catch {
      // keep local interaction smooth even if persistence fails
    }
  }

  function scheduleViewportSync(nextTransform: CanvasTransform) {
    if (issueCanvas) { void persistWorkspace(nextTransform); return; }
    if (viewportSyncTimerRef.current) clearTimeout(viewportSyncTimerRef.current);
    viewportSyncTimerRef.current = setTimeout(() => {
      void persistWorkspace(nextTransform);
    }, VIEWPORT_SAVE_DELAY_MS);
  }

  async function persistSelectedNodes(nodeIds: string[], focusedNodeId: string | null) {
    if (!currentCase?.case_id) return;
    const knownCardIds = new Set([
      ...currentCase.meta_cards.map((card) => card.id),
      ...currentCase.inference_cards.map((card) => card.id),
      ...currentCase.law_cards.map((card) => card.id),
    ]);
    const filteredIds = nodeIds.filter((id) => knownCardIds.has(id));
    const focused = focusedNodeId && knownCardIds.has(focusedNodeId) ? focusedNodeId : (filteredIds[0] ?? null);

    try {
      await enqueueWorkspaceMutation(async () => {
        await updateWorkspaceState(currentCase.case_id, {
          selected_card_ids: filteredIds,
          focused_card_id: focused,
        });
      });
    } catch {
      // keep local interaction smooth even if persistence fails
    }
  }

  function scheduleSelectionSync(nodeIds: string[], focusedNodeId: string | null) {
    if (issueCanvas) {
      const visible = new Set(issueStateRef.current?.data.workspaces[activeIssue]?.canvas.visible_node_ids ?? []);
      patchIssueCanvas({ selected_node_ids: nodeIds.filter(id => visible.has(id)),
        focused_node_id: focusedNodeId && visible.has(focusedNodeId) ? focusedNodeId : null });
      return;
    }
    if (issues.length) return;
    if (selectionSyncTimerRef.current) {
      clearTimeout(selectionSyncTimerRef.current);
    }
    selectionSyncTimerRef.current = setTimeout(() => {
      void persistSelectedNodes(nodeIds, focusedNodeId);
    }, 120);
  }

  async function persistCardPosition(cardId: string, point: Point) {
    if (issueCanvas) {
      const canvas = issueStateRef.current?.data.workspaces[activeIssue]?.canvas;
      if (canvas) patchIssueCanvas({ node_positions: { ...canvas.node_positions, [cardId]: point } });
      return;
    }
    if (issues.length) return;
    if (!currentCase?.case_id) return;
    const isKnownCard =
      currentCase.meta_cards.some((card) => card.id === cardId) ||
      currentCase.inference_cards.some((card) => card.id === cardId) ||
      currentCase.law_cards.some((card) => card.id === cardId);
    if (!isKnownCard) return;

    try {
      await enqueueWorkspaceMutation(async () => {
        await updateCardPosition(currentCase.case_id, cardId, point);
      });
    } catch {
      // keep local interaction smooth even if persistence fails
    }
  }

  async function persistCardDisplayLevel(cardId: string, displayLevel: 1 | 2 | 3) {
    if (!currentCase?.case_id) return;
    const isKnownCard =
      currentCase.meta_cards.some((card) => card.id === cardId) ||
      currentCase.inference_cards.some((card) => card.id === cardId) ||
      currentCase.law_cards.some((card) => card.id === cardId);
    if (!isKnownCard) return;

    try {
      await enqueueWorkspaceMutation(async () => {
        await updateCardDisplayLevel(currentCase.case_id, cardId, displayLevel);
      });
    } catch {
      // keep local interaction smooth even if persistence fails
    }
  }

  function updateCardDisplayLevelLocally(cardId: string, displayLevel: 1 | 2 | 3) {
    if (issueCanvas) {
      const canvas = issueStateRef.current?.data.workspaces[activeIssue]?.canvas;
      if (canvas) patchIssueCanvas({ display_levels: { ...canvas.display_levels, [cardId]: displayLevel } });
      return;
    }
    if (issues.length) return;
    pendingDisplayLevelsRef.current[cardId] = displayLevel;
    setCurrentCase((existing) => {
      if (!existing) return existing;
      return {
        ...existing,
        meta_cards: existing.meta_cards.map((card) => (card.id === cardId ? { ...card, display_level: displayLevel } : card)),
        inference_cards: existing.inference_cards.map((card) => (card.id === cardId ? { ...card, display_level: displayLevel } : card)),
        law_cards: existing.law_cards.map((card) => (card.id === cardId ? { ...card, display_level: displayLevel } : card)),
        workspace_state: {
          ...existing.workspace_state,
          display_levels: {
            ...(existing.workspace_state.display_levels ?? {}),
            [cardId]: displayLevel,
          },
        },
      };
    });

    const currentTimer = displayLevelSyncTimersRef.current[cardId];
    if (currentTimer) clearTimeout(currentTimer);
    displayLevelSyncTimersRef.current[cardId] = setTimeout(() => {
      delete displayLevelSyncTimersRef.current[cardId];
      void persistCardDisplayLevel(cardId, displayLevel).finally(() => {
        if (pendingDisplayLevelsRef.current[cardId] === displayLevel) {
          delete pendingDisplayLevelsRef.current[cardId];
        }
      });
    }, DISPLAY_LEVEL_SAVE_DELAY_MS);
  }

  function closeInfoUnitEditor() {
    quoteRequestRef.current += 1;
    setInfoUnitEditor(null);
    setEditorError("");
    setQuoteSearch("");
    setQuoteUnits([]);
    setSelectedEvidenceIds([]);
    setEvidenceChanged(false);
    setQuotesLoading(false);
  }

  async function openInfoUnitEditor(unit: InfoUnit | null = null) {
    if (!currentCase) return;
    const requestId = quoteRequestRef.current + 1;
    quoteRequestRef.current = requestId;
    setInfoUnitEditor({ mode: unit ? "edit" : "create", infoUnitId: unit?.id ?? null });
    setInfoUnitDraftState(unit ? infoUnitDraft(unit) : emptyInfoUnitDraft());
    setSelectedEvidenceIds([]);
    setEvidenceChanged(false);
    setQuoteSearch("");
    setEditorError("");
    setQuotesLoading(true);
    try {
      const units = await listQuoteUnits(currentCase.case_id);
      if (quoteRequestRef.current !== requestId) return;
      setQuoteUnits(units);
      if (unit) {
        setSelectedEvidenceIds(units
          .filter((quoteUnit) => unit.source_refs.some((ref) => quoteMatchesSource(quoteUnit, ref)))
          .map((quoteUnit) => quoteUnit.quote_id));
      }
    } catch (err) {
      if (quoteRequestRef.current !== requestId) return;
      setEditorError(err instanceof Error ? err.message : "Quote Unit 列表加载失败");
    } finally {
      if (quoteRequestRef.current === requestId) setQuotesLoading(false);
    }
  }

  function changeInfoUnitType(type: InfoUnitType) {
    setInfoUnitDraftState((current) => {
      let subtype: InfoUnitSubtype | null = null;
      if (type === "entity") {
        subtype = current.subtype && ENTITY_SUBTYPES.includes(current.subtype) ? current.subtype : "person";
      } else if (type === "event") {
        subtype = current.subtype && EVENT_SUBTYPES.includes(current.subtype) ? current.subtype : null;
      }
      return { ...current, type, subtype, eventTime: type === current.type ? current.eventTime : "" };
    });
  }

  function toggleEvidence(quoteId: string) {
    setInfoUnitDraftState((current) => ({ ...current, eventTime: "" }));
    setSelectedEvidenceIds((current) => current.includes(quoteId)
      ? current.filter((id) => id !== quoteId)
      : [...current, quoteId]);
    setEvidenceChanged(true);
  }

  function buildInfoUnitPayload(): InfoUnitMutationInput {
    return {
      type: infoUnitDraftState.type,
      subtype: infoUnitDraftState.subtype,
      title: infoUnitDraftState.title.trim(),
      content: infoUnitDraftState.content.trim(),
      event_time: infoUnitDraftState.type === "event" ? nullableText(infoUnitDraftState.eventTime) : null,
      speaker: nullableText(infoUnitDraftState.speaker),
      side: nullableText(infoUnitDraftState.side),
      actor: nullableText(infoUnitDraftState.actor),
      target: nullableText(infoUnitDraftState.target),
      related_issue: nullableText(infoUnitDraftState.relatedIssue),
    };
  }

  async function refreshAfterInfoUnitMutation(caseId: string, fallback: CaseData): Promise<CaseData> {
    try {
      return (await getCaseById(caseId)).case;
    } catch (err) {
      setError(`InfoUnit 已保存，但案件重新加载失败：${err instanceof Error ? err.message : "未知错误"}`);
      return fallback;
    }
  }

  async function saveInfoUnit() {
    if (!currentCase || !infoUnitEditor) return;
    setEditorError("");
    if (!infoUnitDraftState.title.trim() || !infoUnitDraftState.content.trim()) {
      setEditorError("title 和 content 不能为空");
      return;
    }
    if (infoUnitEditor.mode === "create" && selectedEvidenceIds.length === 0) {
      setEditorError("新建 InfoUnit 至少需要选择一条来源");
      return;
    }
    if (infoUnitEditor.mode === "edit" && evidenceChanged && selectedEvidenceIds.length === 0) {
      setEditorError("InfoUnit 至少需要保留一条来源");
      return;
    }

    setEditorBusy(true);
    try {
      const beforeIds = new Set(currentCase.info_units.map((unit) => unit.id));
      const basePayload = buildInfoUnitPayload();
      const result = infoUnitEditor.mode === "create"
        ? await createInfoUnit(currentCase.case_id, { ...basePayload, evidence_ids: selectedEvidenceIds })
        : await updateInfoUnit(currentCase.case_id, infoUnitEditor.infoUnitId!, {
            ...basePayload,
            ...(evidenceChanged ? { evidence_ids: selectedEvidenceIds } : {}),
          });
      const refreshed = await refreshAfterInfoUnitMutation(currentCase.case_id, result.case);
      setCurrentCase(refreshed);
      const savedId = infoUnitEditor.mode === "edit"
        ? infoUnitEditor.infoUnitId
        : refreshed.info_units.find((unit) => !beforeIds.has(unit.id))?.id ?? null;
      if (savedId) {
        addVisibleNodes([savedId]);
        scheduleSelectionSync([savedId], savedId);
        setSelectedNodeIds([savedId]);
        setFocusedNodeId(savedId);
      }
      closeInfoUnitEditor();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "InfoUnit 保存失败");
    } finally {
      setEditorBusy(false);
    }
  }

  async function removeEditedInfoUnit() {
    if (!currentCase || infoUnitEditor?.mode !== "edit" || !infoUnitEditor.infoUnitId) return;
    if (!window.confirm("确认删除该 InfoUnit？存在业务引用时服务端会拒绝删除。")) return;
    setEditorBusy(true);
    setEditorError("");
    try {
      const result = await deleteInfoUnit(currentCase.case_id, infoUnitEditor.infoUnitId);
      const refreshed = await refreshAfterInfoUnitMutation(currentCase.case_id, result.case);
      setCurrentCase(refreshed);
      setSelectedNodeIds(pickSelectedNodeIds(refreshed));
      setFocusedNodeId(pickFocusedNodeId(refreshed));
      closeInfoUnitEditor();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "InfoUnit 删除失败");
    } finally {
      setEditorBusy(false);
    }
  }

  function closeRelationEditor() {
    setRelationEditor(null);
    setRelationEditorError("");
  }

  function openRelationEditor(relation: Relation | null = null) {
    if (!currentCase) return;
    setRelationEditor({ mode: relation ? "edit" : "create", relationId: relation?.id ?? null });
    setRelationDraftState(relation ? relationDraft(relation) : emptyRelationDraft(selectedInfoUnitIds));
    setRelationEditorError("");
  }

  function toggleRelationEvidence(infoUnitId: string) {
    setRelationDraftState((current) => ({
      ...current,
      evidenceUnitIds: current.evidenceUnitIds.includes(infoUnitId)
        ? current.evidenceUnitIds.filter((id) => id !== infoUnitId)
        : [...current.evidenceUnitIds, infoUnitId],
    }));
  }

  function buildRelationPayload(): RelationMutationInput {
    return {
      source_id: relationDraftState.sourceId,
      target_id: relationDraftState.targetId,
      relation_type: relationDraftState.relationType,
      evidence_unit_ids: relationDraftState.evidenceUnitIds,
      rationale: relationDraftState.rationale.trim(),
      certainty: relationDraftState.certainty,
    };
  }

  async function saveRelation() {
    if (!currentCase || !relationEditor) return;
    setRelationEditorError("");
    if (!relationDraftState.sourceId || !relationDraftState.targetId || !relationDraftState.rationale.trim()) {
      setRelationEditorError("起点、终点和理由不能为空");
      return;
    }
    if (relationDraftState.evidenceUnitIds.length === 0) {
      setRelationEditorError("至少选择一个依据节点");
      return;
    }
    setRelationEditorBusy(true);
    try {
      const payload = buildRelationPayload();
      const result = relationEditor.mode === "create"
        ? await createRelation(currentCase.case_id, payload)
        : await updateRelation(currentCase.case_id, relationEditor.relationId!, payload);
      setCurrentCase(result.case);
      closeRelationEditor();
    } catch (err) {
      setRelationEditorError(err instanceof Error ? err.message : "Relation 保存失败");
    } finally {
      setRelationEditorBusy(false);
    }
  }

  async function removeEditedRelation() {
    if (!currentCase || relationEditor?.mode !== "edit" || !relationEditor.relationId) return;
    if (!window.confirm("确认删除该 Relation？")) return;
    setRelationEditorBusy(true);
    setRelationEditorError("");
    try {
      const result = await deleteRelation(currentCase.case_id, relationEditor.relationId);
      setCurrentCase(result.case);
      closeRelationEditor();
    } catch (err) {
      setRelationEditorError(err instanceof Error ? err.message : "Relation 删除失败");
    } finally {
      setRelationEditorBusy(false);
    }
  }

  async function generateSelectedRelations() {
    if (!currentCase || selectedInfoUnitIds.length < 2) return;
    setRelationRunning(true);
    setRelationStatus("正在检查选中节点之间的关系…");
    setAgentError("");
    try {
      const result = await runRelation({
        case_id: currentCase.case_id,
        selected_info_unit_ids: selectedInfoUnitIds,
      });
      const refreshed = await getCaseById(currentCase.case_id);
      setCurrentCase(refreshed.case);
      setRelationStatus(result.added_relations.length
        ? `已新增 ${result.added_relations.length} 条关系。`
        : "未发现新的合法关系。");
    } catch (err) {
      setRelationStatus("");
      setAgentError(`Relation 生成失败：${err instanceof Error ? err.message : "未知错误"}`);
    } finally {
      setRelationRunning(false);
    }
  }

  function onCanvasMouseDown(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    setContextMenu(null);
    if ((event.target as HTMLElement).closest(".canvas-node") || (event.target as HTMLElement).closest(".dynamic-island")) {
      return;
    }
    if (island.visible) {
      setIsland((current) => ({ ...current, visible: false }));
    }
    event.preventDefault();

    const current = transformRef.current;
    panStateRef.current = {
      active: true,
      startMouseX: event.clientX,
      startMouseY: event.clientY,
      startX: current.x,
      startY: current.y,
    };
  }

  function openAgentAt(x: number, y: number) {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const height = islandContainerRef.current?.offsetHeight ?? islandHeightRef.current;
    const width = islandContainerRef.current?.offsetWidth ?? ISLAND_WIDTH;
    setContextMenu(null);
    setIsland((current) => ({ ...current, visible: true,
      x: Math.max(ISLAND_PADDING, Math.min(x, rect.width - width - ISLAND_PADDING)),
      y: Math.max(ISLAND_PADDING, Math.min(y, rect.height - height - ISLAND_PADDING)) }));
    requestAnimationFrame(() => islandInputRef.current?.focus());
  }

  function onCanvasContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const target = event.target as Element;
    const nodeId = target.closest<HTMLElement>(".canvas-node")?.dataset.nodeId ?? null;
    const reasoningLinkId = target.closest<SVGElement>("[data-reasoning-link-id]")?.getAttribute("data-reasoning-link-id") ?? null;
    const relationId = target.closest<SVGElement>("[data-relation-id]")?.getAttribute("data-relation-id") ?? null;
    if (nodeId) {
      const ids = selectedNodeIds.includes(nodeId) ? selectedNodeIds : [nodeId];
      setSelectedNodeIds(ids);
      setFocusedNodeId(nodeId);
      scheduleSelectionSync(ids, nodeId);
    }
    setContextMenu({ x: event.clientX - rect.left, y: event.clientY - rect.top, nodeId, relationId, reasoningLinkId });
  }

  useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    const wrapper = wrapperRef.current;
    if (!menu || !wrapper || !contextMenu) return;
    menu.style.left = `${Math.max(8, Math.min(contextMenu.x, wrapper.clientWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(contextMenu.y, wrapper.clientHeight - menu.offsetHeight - 8))}px`;
    (menu.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? menu).focus();
  }, [contextMenu]);

  function onIslandMouseDown(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, input, select, textarea")) return;
    event.stopPropagation();
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    islandDragRef.current = {
      offsetX: event.clientX - rect.left - island.x,
      offsetY: event.clientY - rect.top - island.y,
    };
  }

  function onNodeMouseDown(event: React.MouseEvent<HTMLDivElement>, nodeId: string) {
    setContextMenu(null);
    event.preventDefault();
    event.stopPropagation();
    const point = nodePositions[nodeId];
    if (!point) return;
    setDraggingNodeId(nodeId);
    dragPreviewPointRef.current = { x: point.x, y: point.y };
    nodeDragRef.current = {
      id: nodeId,
      startMouseX: event.clientX,
      startMouseY: event.clientY,
      startX: point.x,
      startY: point.y,
      zoom: transformRef.current.zoom,
    };
  }

  async function onRunAgent() {
    if (agentBusy) return;
    setReasoningError("");
    if (!currentCase) { setAgentError("请先选择案件。"); return; }
    if (issues.length && !issueData) { setAgentError("请先加载当前 Issue 工作区。"); return; }
    if (selectedReasoningIds.length > 3) { setAgentError("每次最多选择 3 个推理对象。"); return; }
    const goal = island.text.trim();
    if (!goal) { setAgentError("请输入调查问题。"); return; }
    if (selectedInfoUnitIds.length > 5) { setAgentError("每次最多选择 5 个信息节点。"); return; }
    const caseId = currentCase.case_id;
    const runIssue = activeIssue;
    const runId = startAgentRun(caseId, runIssue, goal);
    if (!runId) return;
    const semanticFocus = focusedNodeId && [...currentCase.info_units, ...reasoning.hypotheses, ...reasoning.gaps].some(obj => obj.id === focusedNodeId) ? focusedNodeId : null;
    const previousVisible = new Set(issueStateRef.current?.data.workspaces[runIssue]?.canvas.visible_node_ids ?? []);
    try {
      await workspaceMutationQueueRef.current;
      if (issueStateRef.current?.caseId === caseId && workspaceErrorRef.current)
        throw new Error("请先重试保存当前工作区，再开展调查。");
      const result = await runAgent(caseId, { run_id: runId, goal, selected_info_unit_ids: selectedInfoUnitIds, selected_reasoning_ids: selectedReasoningIds, ...(runIssue ? { current_issue: runIssue, focused_object_id: semanticFocus } : {}) });
      updateAgentRun(caseId, runIssue, { result }, runId);
      if (runIssue && result.workspace_commit?.status === "applied") {
        try { await refreshReasoning(caseId, runIssue, previousVisible); }
        catch (err) {
          updateAgentRun(caseId, runIssue, { error: `调查结果已保存，但工作区刷新失败：${err instanceof Error ? err.message : "未知错误"}` }, runId);
        }
      }
      updateAgentRun(caseId, runIssue, { status: result.run_status ?? "completed" }, runId);
    } catch (err) {
      updateAgentRun(caseId, runIssue, { status: "failed", error: err instanceof Error ? err.message : "调查失败，请重试。" }, runId);
    }
  }

  function locateAgentNode(id: string) {
    if (activeView !== "workspace") {
      setViewSelection({ scope: viewScope, view: "workspace" });
      setPendingLocate({ scope: viewScope, id });
      return;
    }
    const node = allCanvasData.nodes.find((item) => item.id === id);
    if (!node) { setAgentError("该节点已不在当前案件中，请重新调查。"); return; }
    addVisibleNodes([id]);
    setSelectedNodeIds([id]);
    setFocusedNodeId(id);
    scheduleSelectionSync([id], id);
    const rect = wrapperRef.current?.getBoundingClientRect();
    const point = nodePositions[id] ?? issueStateRef.current?.data.workspaces[activeIssue]?.canvas.node_positions[id] ?? node;
    if (rect) applyCanvasTransform({ x: rect.width * (island.visible ? 0.75 : 0.5) - point.x - NODE_WIDTH / 2,
      y: rect.height / 2 - point.y - NODE_HEIGHT / 2, zoom: 1 }, Boolean(issueCanvas));
  }

  function beginCaseRename() {
    setCaseMenuOpen(true);
    if (!selectedCaseId || caseActionBusy) return;
    const currentTitle = caseOptions.find((item) => item.case_id === selectedCaseId)?.title ?? currentCase?.case_title ?? "";
    setCaseNameDraft(currentTitle);
    setCaseNameEditing(true);
  }

  function cancelCaseRename() {
    setCaseNameEditing(false);
    setCaseNameDraft("");
  }

  async function saveCurrentCaseName() {
    if (!selectedCaseId || caseActionBusy) return;
    const currentTitle = caseOptions.find((item) => item.case_id === selectedCaseId)?.title ?? currentCase?.case_title ?? "";
    const nextTitle = caseNameDraft.trim();
    if (!nextTitle) {
      setError("案件名称不能为空。");
      caseNameInputRef.current?.focus();
      return;
    }
    if (nextTitle === currentTitle) {
      cancelCaseRename();
      return;
    }

    setCaseActionBusy(true);
    setError("");
    try {
      const updated = await renameCase(selectedCaseId, nextTitle);
      setCurrentCase(updated.case);
      setCaseOptions((items) => items.map((item) => (
        item.case_id === selectedCaseId ? { ...item, title: nextTitle, updated_at: Date.now() } : item
      )));
      cancelCaseRename();
    } catch (err) {
      setError(err instanceof Error ? err.message : "案件重命名失败");
    } finally {
      setCaseActionBusy(false);
    }
  }

  async function createBlankCase() {
    if (caseActionBusy) return;
    setCaseActionBusy(true);
    setError("");
    try {
      const created = await createCase("未命名案件", []);
      const nextCase = created.case;
      setCurrentCase(nextCase);
      setSelectedCaseId(nextCase.case_id);
      setSelectedNodeIds([]);
      setFocusedNodeId(null);
      setEvidences([]);
      setNodePositions({});
      setTransform(clampViewportToWrapper({ x: 0, y: 0, zoom: 1 }, wrapperRef.current));
      closeInfoUnitEditor();
      closeRelationEditor();
      setCaseOptions((items) => [
        {
          case_id: nextCase.case_id,
          title: nextCase.case_title,
          updated_at: Date.parse(nextCase.updated_at) || Date.now(),
          is_current: true,
        },
        ...items.map((item) => ({ ...item, is_current: false })),
      ]);
      setCaseMenuOpen(true);
      setCaseNameDraft(nextCase.case_title);
      setCaseNameEditing(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "新建案件失败");
    } finally {
      setCaseActionBusy(false);
    }
  }
  function applyCanvasTransform(nextTransform: CanvasTransform, persist = true) {
    const clamped = clampViewportToWrapper(nextTransform, wrapperRef.current);
    transformRef.current = clamped;
    setTransform(clamped);
    if (persist) scheduleViewportSync(clamped);
  }

  function fitAllNodes() {
    const wrapper = wrapperRef.current;
    if (!wrapper || canvasData.nodes.length === 0) return;
    const rect = wrapper.getBoundingClientRect();
    const bounds = canvasData.nodes.reduce((result, node) => {
      const point = nodePositions[node.id] ?? { x: node.x, y: node.y };
      const size = getNodeSize(node.id);
      return {
        minX: Math.min(result.minX, point.x),
        minY: Math.min(result.minY, point.y),
        maxX: Math.max(result.maxX, point.x + size.width),
        maxY: Math.max(result.maxY, point.y + size.height),
      };
    }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
    const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
    const availableWidth = Math.max(1, rect.width - FIT_NODES_PADDING * 2);
    const availableHeight = Math.max(1, rect.height - FIT_NODES_PADDING * 2);
    const zoom = clampZoom(Math.min(availableWidth / contentWidth, availableHeight / contentHeight));
    const x = (rect.width - contentWidth * zoom) / 2 - bounds.minX * zoom;
    const y = (rect.height - contentHeight * zoom) / 2 - bounds.minY * zoom;
    applyCanvasTransform({ x, y, zoom });
  }

  function zoomFromToolbar(direction: number) {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const current = transformRef.current;
    const zoom = clampZoom(current.zoom * (direction > 0 ? 1.2 : 1 / 1.2));
    applyCanvasTransform({ x: rect.width / 2 - (rect.width / 2 - current.x) * zoom / current.zoom,
      y: rect.height / 2 - (rect.height / 2 - current.y) * zoom / current.zoom, zoom });
  }

  function onCanvasWheel(event: WheelEvent) {
    if ((event.target as Element).closest(".dynamic-island, .canvas-context-menu, .issue-tabs-bar, .canvas-agent-shortcut, .workspace-node-picker")) return;
    setContextMenu(null);
    event.preventDefault();
    if (event.ctrlKey) {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const current = transformRef.current;
      const nextZoom = clampZoom(current.zoom * Math.exp(-event.deltaY * 0.0015));
      if (nextZoom === current.zoom) return;
      const worldX = (pointerX - current.x) / current.zoom;
      const worldY = (pointerY - current.y) / current.zoom;
      applyCanvasTransform({
        x: pointerX - worldX * nextZoom,
        y: pointerY - worldY * nextZoom,
        zoom: nextZoom,
      });
      return;
    }

    if (!currentCase || !event.deltaY) return;
    const targetId = (event.target as Element).closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? focusedNodeId;
    const currentNode = canvasData.nodes.find((node) => node.id === targetId);
    if (!currentNode) return;
    const currentLevel = getNodeVisualLevel(currentNode);
    const nextLevel = Math.max(0, Math.min(3, currentLevel + (event.deltaY < 0 ? 1 : -1))) as 0 | 1 | 2 | 3;
    if (nextLevel === currentLevel) return;
    setNodeVisualLevels(levels => ({ ...levels, [currentNode.id]: nextLevel }));
    if (nextLevel > 0) updateCardDisplayLevelLocally(currentNode.id, nextLevel as 1 | 2 | 3);
  }

  canvasWheelHandlerRef.current = onCanvasWheel;

  const draggingNode = useMemo(() => {
    if (!draggingNodeId) return null;
    return canvasData.nodes.find((node) => node.id === draggingNodeId) ?? null;
  }, [canvasData.nodes, draggingNodeId]);

  useEffect(() => {
    const activeNodeIds = new Set(canvasData.nodes.map((node) => node.id));
    setNodeSizes((current) => {
      let changed = false;
      const next: Record<string, NodeSize> = {};

      Object.entries(current).forEach(([id, size]) => {
        if (!activeNodeIds.has(id)) {
          changed = true;
          return;
        }
        next[id] = size;
      });

      return changed ? next : current;
    });
  }, [canvasNodeIdsKey]);

  useLayoutEffect(() => {
    setNodeSizes((current) => {
      let changed = false;
      const next = { ...current };
      canvasData.nodes.forEach((node) => {
        const element = nodeElementRefs.current[node.id];
        if (!element) return;
        const width = element.offsetWidth;
        const height = element.offsetHeight;
        const previous = current[node.id];
        if (previous?.width === width && previous.height === height) return;
        next[node.id] = { width, height };
        changed = true;
      });
      return changed ? next : current;
    });
  }, [canvasNodeLayoutKey]);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      setNodeSizes((current) => {
        let changed = false;
        const next = { ...current };

        entries.forEach((entry) => {
          const element = entry.target as HTMLElement;
          const nodeId = element.dataset.nodeId;
          if (!nodeId) return;

          const width = element.offsetWidth;
          const height = element.offsetHeight;
          const prev = current[nodeId];
          if (prev && prev.width === width && prev.height === height) return;

          next[nodeId] = { width, height };
          changed = true;
        });

        return changed ? next : current;
      });
    });

    const initialSizes: Record<string, NodeSize> = {};
    canvasData.nodes.map(node => node.id).forEach((id) => {
      const element = nodeElementRefs.current[id];
      if (!element) return;

      observer.observe(element);
      initialSizes[id] = { width: element.offsetWidth, height: element.offsetHeight };
    });
    setNodeSizes((current) => {
      let changed = false;
      const next = { ...current };
      Object.entries(initialSizes).forEach(([nodeId, size]) => {
        const previous = current[nodeId];
        if (previous?.width === size.width && previous.height === size.height) return;
        next[nodeId] = size;
        changed = true;
      });
      return changed ? next : current;
    });

    return () => observer.disconnect();
  }, [canvasNodeIdsKey]);

  function getNodeSize(nodeId: string): NodeSize {
    return nodeSizes[nodeId] ?? DEFAULT_NODE_SIZE;
  }

  const selectedCaseLabel = caseOptions.find((item) => item.case_id === selectedCaseId)?.title ?? currentCase?.case_title ?? "Case";
  const dropzoneClass = `upload-dropzone figma-dropzone ${isDropActive || isDropSelected ? "active" : ""} ${uploadStage !== "idle" ? "uploading" : ""}`;
  const canvasContentStyle = {
    width: `${CANVAS_WIDTH}px`,
    height: `${CANVAS_HEIGHT}px`,
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.zoom})`,
  } as CSSProperties;

  function renderConflictGlyph() {
    return (
      <span className="conflict-glyph" aria-hidden="true">
        <span className="conflict-glyph-branch conflict-glyph-branch-left" />
        <span className="conflict-glyph-branch conflict-glyph-branch-right" />
        <span className="conflict-glyph-dot conflict-glyph-dot-top" />
        <span className="conflict-glyph-dot conflict-glyph-dot-left" />
        <span className="conflict-glyph-dot conflict-glyph-dot-right" />
      </span>
    );
  }

  function renderConflictList(title: string, tone: "support" | "oppose" | "missing", items: ConflictReferenceItem[]) {
    return (
      <section className={`conflict-section conflict-section-${tone}`}>
        <div className="conflict-section-header">
          <span>{title}</span>
          <span>{items.length}</span>
        </div>
        {items.length === 0 ? (
          <p className="conflict-empty">{"暂无"}</p>
        ) : (
          <div className="conflict-reference-list">
            {items.map((item) => (
              <article className="conflict-reference-item" key={`${tone}-${item.id}`}>
                <p className="conflict-reference-title" title={item.title}>{item.title}</p>
                <p className="conflict-reference-meta" title={item.meta}>{item.meta}</p>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderConflictContent(node: Pick<CanvasNode, "id" | "label" | "conflictDetail">, visualLevel: 1 | 2 | 3) {
    const detail = node.conflictDetail;
    if (!detail) return null;

    if (visualLevel === 1) {
      return (
        <div className="conflict-pill-shell">
          <span className="conflict-icon-badge">{renderConflictGlyph()}</span>
          <span className="conflict-pill-title">{"冲突"}</span>
        </div>
      );
    }

    if (visualLevel === 2) {
      return (
        <div className="node-content-group conflict-card-shell">
          <div className="conflict-card-head">
            <div className="conflict-card-title-row">
              <span className="conflict-icon-badge">{renderConflictGlyph()}</span>
              <div className="conflict-card-title-copy">
                <p className="conflict-card-title" title={node.label}>{node.label}</p>
                <p className="conflict-card-state">{detail.stateLabel}</p>
              </div>
            </div>
            <span className="conflict-chip">{detail.decisionLabel}</span>
          </div>
          <p className="conflict-card-claim" title={detail.claim}>{detail.claim}</p>
          <div className="conflict-metric-row">
            <span className="conflict-mini-chip">{"支持"} {detail.supportItems.length}</span>
            <span className="conflict-mini-chip">{"反证"} {detail.opposeItems.length}</span>
            <span className="conflict-mini-chip">{"缺口"} {detail.missingItems.length}</span>
            {detail.confidenceLabel ? <span className="conflict-mini-chip">{detail.confidenceLabel}</span> : null}
          </div>
        </div>
      );
    }

    return (
      <div className="node-content-group conflict-detail-shell">
        <div className="conflict-card-head">
          <div className="conflict-card-title-row">
            <span className="conflict-icon-badge">{renderConflictGlyph()}</span>
            <div className="conflict-card-title-copy">
              <p className="conflict-card-title" title={node.label}>{node.label}</p>
              <p className="conflict-card-state">{detail.stateLabel}</p>
            </div>
          </div>
          <span className="conflict-chip">{detail.decisionLabel}</span>
        </div>
        <div className="conflict-summary-panel">
          <p className="conflict-card-claim">{detail.claim}</p>
          <div className="conflict-metric-row">
            <span className="conflict-mini-chip">{"支持"} {detail.supportItems.length}</span>
            <span className="conflict-mini-chip">{"反证"} {detail.opposeItems.length}</span>
            <span className="conflict-mini-chip">{"缺口"} {detail.missingItems.length}</span>
            {detail.confidenceLabel ? <span className="conflict-mini-chip">{detail.confidenceLabel}</span> : null}
          </div>
        </div>
        <div className="conflict-compare-grid">
          {renderConflictList("支持证据", "support", detail.supportItems)}
          {renderConflictList("反向证据", "oppose", detail.opposeItems)}
        </div>
        {detail.missingItems.length > 0 ? renderConflictList("待补证据", "missing", detail.missingItems) : null}
        {detail.reasoningSteps.length > 0 ? (
          <section className="conflict-section conflict-section-neutral">
            <div className="conflict-section-header">
              <span>{"推理链"}</span>
              <span>{detail.reasoningSteps.length}</span>
            </div>
            <ol className="conflict-step-list">
              {detail.reasoningSteps.map((step, index) => (
                <li className="conflict-step-item" key={`${node.id}-step-${index}`}>{step}</li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    );
  }

  function renderNodeHeader(
    node: Pick<CanvasNode, "id" | "label" | "source">,
    headerKind: string,
    isMeta: boolean,
    isPlaceholder: boolean,
    isInference: boolean,
    isLaw: boolean,
  ) {
    return (
      <div className="node-header">
        <div className="node-type-icon-wrap">
          <img className="node-type-icon" src={isMeta || isPlaceholder ? metaTypeDefaultIcon : isInference ? inferTypeDefaultIcon : isLaw ? inferTypeDefaultIcon : detailsIcon} alt={isMeta ? "meta" : isInference ? "inference" : isLaw ? "law" : "evidence"} />
        </div>
        <span className="node-title" title={node.label}>{node.label}</span>
        {!isLaw && headerKind ? <span className="node-kind" title={headerKind}>{headerKind}</span> : null}
        <span className="node-id">{node.id}</span>
      </div>
    );
  }

  function renderNodeContent(
    node: Pick<CanvasNode, "id" | "label" | "meta" | "detailFields" | "source" | "semanticRole" | "conflictDetail">,
    visualLevel: 1 | 2 | 3,
    headerKind: string,
    isMeta: boolean,
    isPlaceholder: boolean,
    isInference: boolean,
    isLaw: boolean,
  ) {
    const unit = currentCase?.info_units.find(item => item.id === node.id);
    if (unit) return <InfoNode unit={unit} level={visualLevel} selected={selectedNodeIds.includes(node.id)} filenames={filenames} />;
    if (node.semanticRole === "conflict") {
      return renderConflictContent(node, visualLevel);
    }

    if (isLaw) {
      return (
        <div className="node-content-group">
          {renderNodeHeader(node, headerKind, isMeta, isPlaceholder, isInference, isLaw)}
          <p className="node-meta">{node.meta || "-"}</p>
        </div>
      );
    }

    return (
      <div className="node-content-group">
        {renderNodeHeader(node, headerKind, isMeta, isPlaceholder, isInference, isLaw)}
        {visualLevel >= 2 ? <p className="node-meta">{node.meta || "-"}</p> : null}
        {visualLevel >= 3 && node.detailFields.length > 0 ? (
          <div className="node-preview">
            {node.detailFields.map((field, index) => (
              <p className="node-preview-row" key={`${node.id}-field-${index}`}>
                <strong>{field.key}</strong>: {field.value}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function renderInfoUnitEditor() {
    if (!infoUnitEditor || !currentCase) return null;
    const subtypeOptions = infoUnitDraftState.type === "entity"
      ? ENTITY_SUBTYPES
      : infoUnitDraftState.type === "event"
        ? EVENT_SUBTYPES
        : [];
    const entityOptions = currentCase.info_units.filter((unit) =>
      unit.type === "entity" && !(unit.id === infoUnitEditor.infoUnitId && infoUnitDraftState.type !== "entity"));
    const currentSources = editedInfoUnit?.source_refs ?? [];

    return (
      <div className="info-unit-editor-backdrop" role="presentation" onMouseDown={(event) => event.stopPropagation()}>
        <section className="info-unit-editor" role="dialog" aria-modal="true" aria-labelledby="info-unit-editor-title">
          <header className="info-unit-editor-header">
            <div>
              <p className="info-unit-editor-kicker">InfoUnit</p>
              <h2 id="info-unit-editor-title">{infoUnitEditor.mode === "create" ? "新建信息节点" : "编辑信息节点"}</h2>
              {editedInfoUnit ? <p className="info-unit-editor-id">{editedInfoUnit.id}</p> : null}
            </div>
            <button type="button" className="editor-close" onClick={closeInfoUnitEditor} disabled={editorBusy} aria-label="关闭编辑器">×</button>
          </header>

          <div className="info-unit-editor-body">
            <div className="info-unit-form-grid">
              <label className="editor-field editor-field-wide">
                <span>Title</span>
                <input value={infoUnitDraftState.title} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, title: event.target.value }))} />
              </label>
              <label className="editor-field editor-field-wide">
                <span>Content</span>
                <textarea rows={4} value={infoUnitDraftState.content} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, content: event.target.value, eventTime: "" }))} />
              </label>
              {infoUnitDraftState.type === "event" ? (
                <label className="editor-field editor-field-wide">
                  <span>事件时间（不确定时留空）</span>
                  <input value={infoUnitDraftState.eventTime} placeholder="2026-03-05 / 2026-03 / 2026 / 2026-03-05/2026-03-07"
                    onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, eventTime: event.target.value }))} />
                </label>
              ) : null}
              <label className="editor-field">
                <span>Type</span>
                <select value={infoUnitDraftState.type} onChange={(event) => changeInfoUnitType(event.target.value as InfoUnitType)}>
                  {INFO_UNIT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label className="editor-field">
                <span>Subtype</span>
                <select
                  value={infoUnitDraftState.subtype ?? ""}
                  disabled={subtypeOptions.length === 0}
                  onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, subtype: event.target.value ? event.target.value as InfoUnitSubtype : null }))}
                >
                  <option value="">无</option>
                  {subtypeOptions.map((subtype) => <option key={subtype} value={subtype}>{subtype}</option>)}
                </select>
              </label>
              <label className="editor-field">
                <span>Speaker{infoUnitDraftState.type === "state" || infoUnitDraftState.type === "position" ? " *" : ""}</span>
                <input value={infoUnitDraftState.speaker} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, speaker: event.target.value }))} />
              </label>
              <label className="editor-field">
                <span>Side</span>
                <input value={infoUnitDraftState.side} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, side: event.target.value }))} />
              </label>
              <label className="editor-field">
                <span>Actor</span>
                <select value={infoUnitDraftState.actor} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, actor: event.target.value }))}>
                  <option value="">无</option>
                  {entityOptions.map((unit) => <option key={unit.id} value={unit.id}>{unit.title} · {unit.id}</option>)}
                </select>
              </label>
              <label className="editor-field">
                <span>Target</span>
                <select value={infoUnitDraftState.target} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, target: event.target.value }))}>
                  <option value="">无</option>
                  {entityOptions.map((unit) => <option key={unit.id} value={unit.id}>{unit.title} · {unit.id}</option>)}
                </select>
              </label>
              <label className="editor-field editor-field-wide">
                <span>Related issue</span>
                <select value={infoUnitDraftState.relatedIssue} onChange={(event) => setInfoUnitDraftState((current) => ({ ...current, relatedIssue: event.target.value }))}>
                  <option value="">无</option>
                  {currentCase.issue_set.map((issue) => <option key={issue} value={issue}>{issue}</option>)}
                </select>
              </label>
            </div>

            <section className="source-editor-section">
              <div className="source-editor-heading">
                <div>
                  <h3>当前 SourceRefs</h3>
                  <p>来源只由后端根据 Quote Unit 生成；下列内容为已保存引用。</p>
                </div>
                <span>{currentSources.length}</span>
              </div>
              {currentSources.length ? (
                <div className="current-source-list">
                  {currentSources.map((ref, index) => {
                    const file = currentCase.files.find((item) => item.file_id === ref.file_id);
                    return (
                      <article className="current-source-item" key={`${ref.file_id}-${ref.start}-${ref.end}-${index}`}>
                        <small>{file?.filename ?? ref.file_id} · {ref.source_kind} · {ref.start}–{ref.end}</small>
                        <p>{ref.quote}</p>
                      </article>
                    );
                  })}
                </div>
              ) : <p className="editor-empty">新建节点尚无已保存来源。</p>}
            </section>

            <section className="source-editor-section">
              <div className="source-editor-heading">
                <div>
                  <h3>Quote Unit 证据</h3>
                  <p>{infoUnitEditor.mode === "edit" && !evidenceChanged ? "未调整时保存会保留现有 SourceRefs。" : `将提交 ${selectedEvidenceIds.length} 条证据。`}</p>
                </div>
                <span>{selectedEvidenceIds.length}</span>
              </div>
              <input className="quote-search" value={quoteSearch} onChange={(event) => setQuoteSearch(event.target.value)} placeholder="按文件名或原文筛选" />
              <div className="quote-unit-list">
                {quotesLoading ? <p className="editor-empty">正在加载 Quote Units…</p> : null}
                {!quotesLoading && filteredQuoteUnits.length === 0 ? <p className="editor-empty">没有可选择的 Quote Unit。</p> : null}
                {filteredQuoteUnits.map((unit) => {
                  const file = currentCase.files.find((item) => item.file_id === unit.file_id);
                  const checked = selectedEvidenceIds.includes(unit.quote_id);
                  return (
                    <label className={`quote-unit-option ${checked ? "selected" : ""}`} key={unit.quote_id}>
                      <input type="checkbox" checked={checked} onChange={() => toggleEvidence(unit.quote_id)} />
                      <span>
                        <small>{file?.filename ?? unit.file_id} · {file?.source_kind ?? "unknown"} · {unit.start}–{unit.end} · {unit.role}</small>
                        <strong>{unit.text}</strong>
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          </div>

          {editorError ? <p className="info-unit-editor-error" role="alert">{editorError}</p> : null}
          <footer className="info-unit-editor-actions">
            {infoUnitEditor.mode === "edit" ? (
              <button type="button" className="editor-delete" onClick={() => void removeEditedInfoUnit()} disabled={editorBusy}>删除</button>
            ) : <span />}
            <div>
              <button type="button" className="editor-secondary" onClick={closeInfoUnitEditor} disabled={editorBusy}>取消</button>
              <button type="button" onClick={() => void saveInfoUnit()} disabled={editorBusy || quotesLoading}>{editorBusy ? "保存中…" : "保存"}</button>
            </div>
          </footer>
        </section>
      </div>
    );
  }

  function renderRelationEditor() {
    if (!relationEditor || !currentCase) return null;
    const options = currentCase.info_units;
    return (
      <div className="info-unit-editor-backdrop" role="presentation" onMouseDown={(event) => event.stopPropagation()}>
        <section className="info-unit-editor relation-editor" role="dialog" aria-modal="true" aria-labelledby="relation-editor-title">
          <header className="info-unit-editor-header">
            <div>
              <p className="info-unit-editor-kicker">Relation</p>
              <h2 id="relation-editor-title">{relationEditor.mode === "create" ? "新建关系" : "关系详情与编辑"}</h2>
              {editedRelation ? <p className="info-unit-editor-id">{editedRelation.id}</p> : null}
            </div>
            <button type="button" className="editor-close" onClick={closeRelationEditor} disabled={relationEditorBusy} aria-label="关闭关系编辑器">×</button>
          </header>
          <div className="info-unit-editor-body">
            <div className="info-unit-form-grid">
              <label className="editor-field">
                <span>起点</span>
                <select value={relationDraftState.sourceId} onChange={(event) => setRelationDraftState((current) => ({ ...current, sourceId: event.target.value }))}>
                  <option value="">请选择</option>
                  {options.map((unit) => <option key={unit.id} value={unit.id}>{unit.title} · {unit.id}</option>)}
                </select>
              </label>
              <label className="editor-field">
                <span>终点</span>
                <select value={relationDraftState.targetId} onChange={(event) => setRelationDraftState((current) => ({ ...current, targetId: event.target.value }))}>
                  <option value="">请选择</option>
                  {options.map((unit) => <option key={unit.id} value={unit.id}>{unit.title} · {unit.id}</option>)}
                </select>
              </label>
              <label className="editor-field">
                <span>关系类型</span>
                <select value={relationDraftState.relationType} onChange={(event) => setRelationDraftState((current) => ({ ...current, relationType: event.target.value as Relation["relation_type"] }))}>
                  <option value="about">about</option>
                  <option value="support">support</option>
                  <option value="contradict">contradict</option>
                </select>
              </label>
              <label className="editor-field">
                <span>确定性</span>
                <select value={relationDraftState.certainty} onChange={(event) => setRelationDraftState((current) => ({ ...current, certainty: event.target.value as Relation["certainty"] }))}>
                  <option value="explicit">explicit</option>
                  <option value="inferred">inferred</option>
                </select>
              </label>
              <label className="editor-field editor-field-wide">
                <span>理由</span>
                <textarea rows={3} value={relationDraftState.rationale} onChange={(event) => setRelationDraftState((current) => ({ ...current, rationale: event.target.value }))} />
              </label>
            </div>
            <section className="source-editor-section">
              <div className="source-editor-heading">
                <div>
                  <h3>依据 InfoUnits</h3>
                  <p>依据节点通过既有 SourceRefs 追溯原文，不使用 Quote ID。</p>
                </div>
                <span>{relationDraftState.evidenceUnitIds.length}</span>
              </div>
              <div className="quote-unit-list relation-evidence-list">
                {options.map((unit) => {
                  const checked = relationDraftState.evidenceUnitIds.includes(unit.id);
                  return (
                    <label className={`quote-unit-option ${checked ? "selected" : ""}`} key={unit.id}>
                      <input type="checkbox" checked={checked} onChange={() => toggleRelationEvidence(unit.id)} />
                      <span>
                        <small>{unit.id} · {unit.type}{unit.subtype ? `/${unit.subtype}` : ""}</small>
                        <strong>{unit.title} — {unit.content}</strong>
                        <em>{unit.source_refs.map((ref) => ref.quote).join("；")}</em>
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          </div>
          {relationEditorError ? <p className="info-unit-editor-error" role="alert">{relationEditorError}</p> : null}
          <footer className="info-unit-editor-actions">
            {relationEditor.mode === "edit" ? (
              <button type="button" className="editor-delete" onClick={() => void removeEditedRelation()} disabled={relationEditorBusy}>删除</button>
            ) : <span />}
            <div>
              <button type="button" className="editor-secondary" onClick={closeRelationEditor} disabled={relationEditorBusy}>取消</button>
              <button type="button" onClick={() => void saveRelation()} disabled={relationEditorBusy}>{relationEditorBusy ? "保存中…" : "保存"}</button>
            </div>
          </footer>
        </section>
      </div>
    );
  }

  return (
<main className="page">
      <header className="lw-global-header"><div className="lw-brand"><img src={designAssets.brand} alt="" /><strong>LogicWeaver</strong></div>
            <div className="issue-tabs-bar" onMouseDown={event => event.stopPropagation()}
              onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
              <div className="issue-tabs" role="tablist" aria-label="Issue 工作区">
                {issues.length ? issues.map(issue => <button type="button" role="tab" key={issue}
                  title={issue} aria-label={issue} aria-selected={activeIssue === issue} disabled={!issueData}
                  className={`issue-tab${activeIssue === issue ? " active" : ""}`} onClick={() => switchIssue(issue)}
                  onKeyDown={event => {
                    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                    if (!direction) return;
                    event.preventDefault();
                    const tabs = [...event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>("[role=tab]")];
                    const next = tabs[(issues.indexOf(issue) + direction + issues.length) % issues.length];
                    next?.click(); next?.focus(); next?.scrollIntoView({ block: "nearest", inline: "nearest" });
                  }}>
                  {issue === currentCase?.core_issue ? <span className="issue-core-marker">核心</span> : null}
                  <span className="issue-tab-title">{issue}</span>
                </button>) : <span className="issue-tabs-empty">暂无 Issue · 提取材料后开始调查</span>}
              </div>
              {activeIssue && issueData ? <select aria-label="当前 Issue 状态" className="issue-status"
                value={issueData.workspaces[activeIssue].status} onChange={event => changeIssueStatus(event.target.value as IssueStatus)}>
                <option value="pending">待调查</option><option value="investigating">调查中</option><option value="closed">已结束</option>
              </select> : null}
              <span className="workspace-save-state" role="status">{workspaceError || (workspaceSaving ? "保存中…" : "")}
                {workspaceError ? issueData?.active_issue && currentCase
                  ? <button type="button" onClick={() => queueIssueSave(currentCase.case_id, { issue: activeIssue })}>重试保存</button>
                  : <button type="button" onClick={() => window.location.reload()}>重新加载工作区</button> : null}</span>
            </div>
      </header>
      <div className={`studio-layout${panelOpen ? " has-inspector" : ""}${materialsSidebarOpen ? " show-materials" : ""}`}>
        <aside className="studio-sidebar figma-sidebar">

          <div className="profile-row">
            <div className="case-selector" ref={caseSelectorRef}>
              {caseNameEditing ? (
                <div className="case-selector-trigger editing">
                  <input
                    ref={caseNameInputRef}
                    value={caseNameDraft}
                    aria-label="案件名称"
                    disabled={caseActionBusy}
                    onChange={(event) => setCaseNameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void saveCurrentCaseName();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelCaseRename();
                      }
                    }}
                  />
                  <button
                    className="case-name-save"
                    type="button"
                    aria-label="保存案件名称"
                    title="保存案件名称"
                    disabled={caseActionBusy}
                    onClick={() => void saveCurrentCaseName()}
                  >
                    ✓
                  </button>
                  <img src={chevronsUpIcon} alt="" className={`case-selector-chevron ${caseMenuOpen ? "open" : ""}`} />
                </div>
              ) : (
                <button
                  className="case-selector-trigger"
                  type="button"
                  title={selectedCaseId ? "单击重命名并展开案件列表" : "展开案件列表"}
                  onClick={beginCaseRename}
                  aria-expanded={caseMenuOpen}
                >
                  <span>{selectedCaseLabel}</span>
                  <img src={chevronsUpIcon} alt="" className={`case-selector-chevron ${caseMenuOpen ? "open" : ""}`} />
                </button>
              )}
              {caseMenuOpen ? (
                <div className="case-selector-list">
                  <div className="case-selector-list-inner">
                    {caseOptions.length === 0 ? <p className="case-selector-empty">暂无案件</p> : null}
                    {caseOptions.map((item) => {
                      const selected = item.case_id === selectedCaseId;
                      return (
                        <button
                          key={item.case_id}
                          className={`case-selector-item ${selected ? "selected" : ""}`}
                          type="button"
                          disabled={caseActionBusy}
                          onClick={() => {
                            void (async () => {
                              try {
                                const selectedCaseEnvelope = await selectCase(item.case_id);
                                setCurrentCase(selectedCaseEnvelope.case);
                                setSelectedNodeIds(pickSelectedNodeIds(selectedCaseEnvelope.case));
                                setFocusedNodeId(pickFocusedNodeId(selectedCaseEnvelope.case));
                                if (selectedCaseEnvelope.case?.workspace_state?.viewport) {
                                  const viewport = selectedCaseEnvelope.case.workspace_state.viewport;
                                  setTransform(clampViewportToWrapper({
                                    x: viewport.offset_x,
                                    y: viewport.offset_y,
                                    zoom: clampZoom(viewport.zoom),
                                  }, wrapperRef.current));
                                } else {
                                  setTransform(clampViewportToWrapper({ x: 0, y: 0, zoom: 1 }, wrapperRef.current));
                                }
                                setSelectedCaseId(item.case_id);
                                setEvidences([]);
                                closeInfoUnitEditor();
                                closeRelationEditor();
                                cancelCaseRename();
                                setCaseMenuOpen(false);
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Case switch failed");
                              }
                            })();
                          }}
                        >
                          <span>{item.title || "Untitled"}</span>
                          {selected ? <span className="case-selected-mark">✓</span> : null}
                        </button>
                      );
                    })}
                    <div className="case-selector-divider" />
                    <button
                      className="case-selector-create"
                      type="button"
                      disabled={caseActionBusy}
                      onClick={() => void createBlankCase()}
                    >
                      <span className="case-create-mark">＋</span>
                      <span>{caseActionBusy ? "处理中…" : "新建案件"}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <button type="button" className="case-materials-entry" disabled={!currentCase || workspaceSaving > 0}
            onClick={() => currentCase && setMaterialsCaseId(currentCase.case_id)}>
            <Icon name="file" size={22} />案件材料 <span>查看全部 ↗</span>
          </button>

          <div className="search-row">
            <div className="search-box">
              <Icon name="search" size={18} /><input aria-label="搜索案件材料" value={searchKeyword} onChange={(event) => setSearchKeyword(event.target.value)} placeholder="搜索案件材料…" />
            </div>
            <IconButton icon="filter" label="筛选材料" aria-expanded={fileFilterOpen} onClick={() => setFileFilterOpen(value => !value)} />
          </div>
          {fileFilterOpen ? <label className="lw-file-filter">文件状态<select aria-label="文件状态" value={fileFilter} onChange={event => setFileFilter(event.target.value)}><option value="all">全部</option><option value="success">已解析</option><option value="unsupported">解析失败或不支持</option><option value="unknown">待处理</option></select></label> : null}

          <section className="folders-block">
            <div className="folder-header expanded">
              <span>全部文件</span><span className="lw-file-count">{allFiles.length}</span>
            </div>

            <div className="file-card-list">
              {allFiles.length === 0 ? <p className="tree-empty">暂无案件材料</p> : null}
              {allFiles.filter(item => fileFilter === "all" || item.status === fileFilter).map((item) => (
                <article className={`figma-file-card ${selectedFileId === item.id ? "is-selected" : ""}`} key={item.id} onClick={() => setSelectedFileId(item.id)}>
                  <div className="card-file-icon">
                    <img src={pickFileIcon(item.type, item.name)} alt={item.type} />
                  </div>
                  <div className="card-info">
                    <p className="card-title" title={item.name}>
                      {item.name}
                    </p>
                    <p className="card-sub">{item.subText}</p>
                  </div>
                  <div className="card-actions">
                    <span className={`status-badge status-${item.status === "submitted" ? "partial" : item.status}`}>{item.status}</span>
                    <IconButton icon="more" label={`查看材料 ${item.name}`} disabled={item.source !== "parsed"} title={item.source === "parsed" ? `查看案件材料：${item.name}` : "文件上传后可查看材料"} onClick={event => { event.stopPropagation(); setSelectedFileId(item.id); if (currentCase) setMaterialsCaseId(currentCase.case_id); }} />
                    {item.source === "queued" ? (
                      <button className="danger tiny-btn" type="button" onClick={() => removeEvidence(item.id)}>
                        x
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <form className="upload-form-block">
            <div
              className={dropzoneClass}
              onDragEnter={(event) => {
                event.preventDefault();
                setIsDropActive(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setIsDropActive(true);
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                setIsDropActive(false);
              }}
              onDrop={onDropUpload}
              onClick={() => {
                if (uploadStage === "idle") {
                  setIsDropSelected(true);
                  hiddenFileInputRef.current?.click();
                }
              }}
            >
              {uploadStage !== "idle" ? (
                <>
                  <div className="uploading-progress" style={{ background: `conic-gradient(#aea6ff ${uploadProgress * 3.6}deg, #303030 0deg)` }}>
                    <div className="uploading-progress-inner">{Math.round(uploadProgress)}%</div>
                  </div>
                  <div className="uploading-text-wrap">
                    <p title={uploadDisplayText}>{uploadDisplayText || "Uploaded files"}</p>
                    <button
                      className="uploading-cancel"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onCancelUpload();
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Icon name="upload" size={28} />
                  <p>
                    拖拽文件至此，或<span>点击上传</span>
                  </p>
                  <p className="drop-hint">上传原始案件材料</p>
                </>
              )}
            </div>

            <input
              ref={hiddenFileInputRef}
              type="file"
              multiple
              className="hidden-input"
              onChange={(event) => {
                if (event.target.files?.length) {
                  addDroppedFiles(event.target.files);
                }
                event.currentTarget.value = "";
              }}
            />
            {error ? <p className="error">request failed: {error}</p> : null}
          </form>
        </aside>

        <section className={`panel studio-view${activeView === "workspace" ? " is-canvas-view" : ""}`}>
          <div className={`lw-view-nav-region${viewNavOpen ? " is-open" : ""}`} onMouseEnter={() => setViewNavOpen(true)} onMouseLeave={() => setViewNavOpen(false)}
            onPointerDown={event => { if (event.pointerType === "touch") setViewNavOpen(true); }}
            onFocus={() => setViewNavOpen(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setViewNavOpen(false); }}>
          <nav className="lw-view-controls" aria-label="推理视图" onKeyDown={event => { if (event.key === "Escape") { setViewNavOpen(false); wrapperRef.current?.focus(); } }}>
            <IconButton className="lw-mobile-materials" icon="file" label="案件材料侧栏" aria-expanded={materialsSidebarOpen} onClick={() => { setMaterialsSidebarOpen(value => !value); setPanelOpen(false); }} />
            <SlidingTabs className="lw-view-switcher" label="推理视图切换" items={[["workspace", "实体-关系图"], ["timeline", "时间—事件"], ["conflict", "冲突对比"], ["hypothesis", "假设—证据"]].map(([value, label]) => ({ value, label }))} value={activeView} onChange={view => { setContextMenu(null); setViewSelection({ scope: viewScope, view }); }} />
            <IconButton icon="panel" label={panelOpen ? "收起右侧面板" : "展开右侧面板"} aria-expanded={panelOpen} onClick={() => setPanelOpen(value => !value)} />
          </nav>
          </div>
          {activeView !== "workspace" ? <div className="lw-topic-view">
            {activeView === "timeline" ? <TimelineReasoning key={viewScope} units={workspaceUnits} filenames={filenames} onOpen={showObject} /> : null}
            {activeView === "conflict" ? <ConflictCompare units={workspaceUnits} relations={currentCase?.relations ?? []} issue={activeIssue} onOpen={showObject} onEditRelation={openRelationEditor} /> : null}
            {activeView === "hypothesis" && currentCase ? <><RelationFilters value={relationVisibility} onChange={setRelationVisibility} /><HypothesisBoard units={workspaceUnits} state={reasoning} caseData={currentCase} visibility={relationVisibility} onOpen={showObject} onEdit={openReasoningEditor} />
              <div className="lw-topic-actions"><ActionButton disabled={!issueCanvas || reasoningBusy} onClick={() => openReasoningEditor({ kind: "hypothesis" })}>新建假设</ActionButton><ActionButton disabled={!issueCanvas || !reasoning.hypotheses.length || reasoningBusy} onClick={() => openReasoningEditor({ kind: "gap" })}>新建证据缺口</ActionButton></div></> : null}
            {activeView === "hypothesis" && !currentCase ? <p className="lw-empty">请先创建案件或上传材料。</p> : null}
          </div> : null}
          <div
            ref={wrapperRef}
            className="canvas-wrapper"
            hidden={activeView !== "workspace"}
            onMouseDown={onCanvasMouseDown}
            onContextMenu={onCanvasContextMenu}
            tabIndex={-1}
            onKeyDown={(event) => { if (event.key === "Escape") { setContextMenu(null); setNodePickerOpen(false);
              wrapperRef.current?.focus(); } }}
            style={{
              backgroundPosition: `${transform.x}px ${transform.y}px`,
              backgroundSize: `${42 * transform.zoom}px ${42 * transform.zoom}px`,
            }}
          >
            <div className="lw-canvas-filters" onMouseDown={event => event.stopPropagation()}><RelationFilters value={relationVisibility} onChange={setRelationVisibility} /></div>
            <button type="button" className="canvas-agent-shortcut" disabled={!currentCase}
              onMouseDown={(event) => event.stopPropagation()} onClick={() => { if (agentResult) { setPanelOpen(true); setPanelTab("agent"); } else openAgentAt(20, 70); }}>
              <img className="lw-mascot" src={designAssets.mascot} alt="" /><Icon name="sparkle" />{agentBusy ? "调查中…" : agentResult ? "查看调查结果" : "Agent 调查"}
            </button>
            {contextMenu ? <div ref={contextMenuRef} className="canvas-context-menu" role="menu" tabIndex={-1} aria-label="画布操作"
              style={{ left: contextMenu.x, top: contextMenu.y }} onMouseDown={(event) => event.stopPropagation()}
              onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
              onClick={() => setContextMenu(null)} onKeyDown={(event) => {
                if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
                event.preventDefault();
                const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
                const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
              }}>
              <button role="menuitem" type="button" disabled={!currentCase} onClick={() => openAgentAt(contextMenu.x + ISLAND_PADDING, contextMenu.y + ISLAND_PADDING)}>向 Agent 提问</button>
              <button role="menuitem" type="button" disabled={!canvasData.nodes.length} onClick={fitAllNodes}>适应全部节点</button>
              <button role="menuitem" type="button" disabled={!currentCase?.files.some(file => file.parse_status === "parsed") || extractionRunning || caseLoading} onClick={() => void onRunExtraction()}>{extractionRunning ? "提取中…" : "开始提取"}</button>
              <button role="menuitem" type="button" disabled={!issueCanvas} onClick={() => { setNodePickerSearch(""); setNodePickerOpen(true); }}>添加已有节点</button>
              <button role="menuitem" type="button" disabled={!issueCanvas || reasoningBusy} onClick={() => openReasoningEditor({ kind: "hypothesis" })}>新建假设</button>
              <button role="menuitem" type="button" disabled={!issueCanvas || !reasoning.hypotheses.length || reasoningBusy} onClick={() => openReasoningEditor({ kind: "gap", hypothesisId: selectedReasoningIds.find(id => reasoning.hypotheses.some(h => h.id === id)) })}>新建证据缺口</button>
              {reasoning.hypotheses.some(h => h.id === contextMenu.nodeId) ? <>
                <button role="menuitem" type="button" onClick={() => openReasoningEditor({ kind: "hypothesis", id: contextMenu.nodeId! })}>编辑假设</button>
                <button role="menuitem" type="button" onClick={() => openReasoningEditor({ kind: "link", hypothesisId: contextMenu.nodeId!, infoUnitId: selectedInfoUnitIds[0] })}>关联已有证据</button>
              </> : null}
              {reasoning.gaps.some(g => g.id === contextMenu.nodeId) ? <button role="menuitem" type="button" onClick={() => openReasoningEditor({ kind: "gap", id: contextMenu.nodeId! })}>编辑证据缺口</button> : null}
              {contextMenu.reasoningLinkId ? <button role="menuitem" type="button" onClick={() => openReasoningEditor({ kind: "link", id: contextMenu.reasoningLinkId! })}>编辑证据关联</button> : null}
              {issueCanvas && selectedInfoUnitIds.length ? <button role="menuitem" type="button" onClick={hideSelectedNodes}>从当前画布移除</button> : null}
              {issueCanvas && activeIssue === currentCase?.core_issue ? <button role="menuitem" type="button" onClick={restoreLegacyNodes}>恢复旧画布节点</button> : null}
              <button role="menuitem" type="button" disabled={!currentCase} onClick={() => void openInfoUnitEditor()}>新建 InfoUnit</button>
              <button role="menuitem" type="button" disabled={!currentCase || currentCase.info_units.length < 2} onClick={() => openRelationEditor()}>新建关系</button>
              {!contextMenu.relationId && selectedInfoUnit ? <button role="menuitem" type="button" onClick={() => void openInfoUnitEditor(selectedInfoUnit)}>编辑选中节点</button> : null}
              {contextMenu.relationId ? <button role="menuitem" type="button" onClick={() => {
                const relation = currentCase?.relations.find(relation => relation.id === contextMenu.relationId);
                if (relation) openRelationEditor(relation);
              }}>编辑关系</button> : null}
            </div> : null}
            <div className="lw-zoom-toolbar" onMouseDown={event => event.stopPropagation()}><IconButton icon="minus" label="缩小画布" disabled={transform.zoom <= MIN_CANVAS_ZOOM} onClick={() => zoomFromToolbar(-1)} /><span aria-live="polite">{Math.round(transform.zoom * 100)}%</span><IconButton icon="plus" label="放大画布" disabled={transform.zoom >= MAX_CANVAS_ZOOM} onClick={() => zoomFromToolbar(1)} /><IconButton icon="fit" label="适应全部节点" disabled={!canvasData.nodes.length} onClick={fitAllNodes} /></div>
            <div
              className="canvas-content"
              style={canvasContentStyle}
            >
              <svg className="canvas-links" width={CANVAS_WIDTH} height={CANVAS_HEIGHT}>
                {canvasData.edges.filter(edge => relationVisibility[edgeMeaning(edge)] || edge.reasoningMeaning === "gap").map((edge) => {
                  const source = nodePositions[edge.sourceId];
                  const target = nodePositions[edge.targetId];
                  if (!source || !target) return null;

                  const sourceSize = getNodeSize(edge.sourceId);
                  const targetSize = getNodeSize(edge.targetId);

                  const sx = source.x + sourceSize.width / 2;
                  const sy = source.y + sourceSize.height / 2;
                  const tx = target.x + targetSize.width / 2;
                  const ty = target.y + targetSize.height / 2;
                  const mx = (sx + tx) / 2;
                  const my = (sy + ty) / 2;
                  const relationType = edge.relationType;
                  const labelWidth = Math.max(64, relationType.length * 9 + 20);
                  const labelHeight = 26;
                  let labelY = my;

                  return (
                    <g key={edge.id} className={edge.businessRelationType ? "business-relation-edge" : "derived-relation-edge"} data-reasoning-link-id={edge.reasoningLinkId} data-relation-id={edge.businessRelationType ? edge.id : undefined}>
                      <line
                        x1={sx} y1={sy} x2={tx} y2={ty}
                        className={`canvas-link${edge.businessRelationType ? ` relation-${edge.businessRelationType}` : edge.reasoningMeaning ? ` reasoning-${edge.reasoningMeaning}` : " relation-derived"}`}
                        strokeWidth={edge.strength}
                      />
                      {edge.businessRelationType || edge.reasoningLinkId ? (
                        <line
                          x1={sx} y1={sy} x2={tx} y2={ty}
                          className="relation-edge-hit"
                          strokeWidth={14}
                          onMouseDown={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            if (edge.reasoningLinkId) { openReasoningEditor({ kind: "link", id: edge.reasoningLinkId }); return; }
                            const relation = currentCase?.relations.find((item) => item.id === edge.id);
                            if (relation) openRelationEditor(relation);
                          }}
                        />
                      ) : null}
                      {edgeMeaning(edge) === "related" ? <><rect
                        x={mx - labelWidth / 2}
                        y={labelY - labelHeight / 2}
                        width={labelWidth}
                        height={labelHeight}
                        rx={8}
                        ry={8}
                        className="edge-label-box"
                      />
                      <text x={mx} y={labelY} textAnchor="middle" dominantBaseline="central" className="edge-label-text">
                        {relationType}
                      </text></> : <image href={edgeMeaning(edge) === "support" ? designAssets.supportTag : designAssets.opposeTag} x={mx - 38} y={labelY - 15} width={76} height={30}
                        role={edge.businessRelationType || edge.reasoningLinkId ? "button" : undefined} tabIndex={edge.businessRelationType || edge.reasoningLinkId ? 0 : undefined} aria-label={`编辑${relationType}关联`}
                        onMouseDown={event => event.stopPropagation()} onDoubleClick={event => { event.stopPropagation(); if (edge.reasoningLinkId) openReasoningEditor({ kind: "link", id: edge.reasoningLinkId }); else { const relation = currentCase?.relations.find(item => item.id === edge.id); if (relation) openRelationEditor(relation); } }}
                        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (edge.reasoningLinkId) openReasoningEditor({ kind: "link", id: edge.reasoningLinkId }); else { const relation = currentCase?.relations.find(item => item.id === edge.id); if (relation) openRelationEditor(relation); } } }} />}
                      <title>{relationType}</title>
                    </g>
                  );
                })}
              </svg>

              {canvasData.nodes.map((node) => {
                const point = nodePositions[node.id] ?? { x: node.x, y: node.y };
                const isMeta = node.source === "meta";
                const isInference = node.source === "inference";
                const isLaw = node.source === "law";
                const isPlaceholder = node.source === "placeholder";
                const displayLevel = getNodeVisualLevel(node);
                const visualLevel = Math.max(1, displayLevel) as 1 | 2 | 3;
                const nodeTitle = (node.source === "hypothesis" || node.source === "gap") && currentCase
                  ? reasoningText(node.meta, currentCase, reasoning).split(/[。\n]/)[0] : node.label;
                const levelClass = isMeta || isPlaceholder
                  ? `meta-level-${visualLevel}`
                  : isInference
                    ? `infer-level-${visualLevel}`
                    : isLaw
                      ? "law-level-2"
                      : "";
                const nodeClass = [
                  "canvas-node",
                  displayLevel === 0 ? "node-overview" : "",
                  node.source === "hypothesis" || node.source === "gap" ? "node-reasoning" : "",
                  reasoning.hypotheses.some(h => h.id === node.id && h.work_status === "deprecated") ? "reasoning-deprecated" : "",
                  `node-${node.kind}`,
                  levelClass,
                  node.semanticRole === "conflict" ? "node-conflict" : "",
                  node.conflictDetail ? `conflict-state-${node.conflictDetail.state}` : "",
                  node.state === "missing" ? "node-missing" : "",
                  selectedNodeIds.includes(node.id) ? "node-selected" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const headerKind = getNodeHeaderKind(node);
                return (
                  <div
                    key={node.id}
                    className={nodeClass}
                    data-node-id={node.id}
                    data-visual-level={displayLevel}
                    tabIndex={0}
                    aria-label={nodeTitle}
                    ref={(element) => {
                      nodeElementRefs.current[node.id] = element;
                    }}
                    style={{ left: point.x, top: point.y }}
                    onDoubleClick={() => {
                      const unit = currentCase?.info_units.find(item => item.id === node.id);
                      if (unit) void openInfoUnitEditor(unit);
                      else if (node.source === "hypothesis" || node.source === "gap") openReasoningEditor({ kind: node.source, id: node.id });
                    }}
                    onMouseDown={(event) => {
                      if (event.button === 2) {
                        event.stopPropagation();
                        return;
                      }
                      if (event.button !== 0) return;
                      const isMultiSelect = event.metaKey || event.ctrlKey;
                      const nextSelectedNodeIds = isMultiSelect
                        ? selectedNodeIds.includes(node.id) ? selectedNodeIds.filter(id => id !== node.id) : [...selectedNodeIds, node.id]
                        : [node.id];
                      setSelectedNodeIds(nextSelectedNodeIds);

                      const nextFocusedNodeId = nextSelectedNodeIds.includes(node.id)
                        ? node.id
                        : (nextSelectedNodeIds[nextSelectedNodeIds.length - 1] ?? null);

                      setFocusedNodeId(nextFocusedNodeId);
                      scheduleSelectionSync(nextSelectedNodeIds, nextFocusedNodeId);
                      onNodeMouseDown(event, node.id);
                    }}
                  >
                    {displayLevel === 0 ? <span className="lw-node-tooltip" role="tooltip" style={{ transform: `translateX(-50%) scale(${1 / transform.zoom})`, transformOrigin: "bottom center" }}>{nodeTitle}</span> : null}
                    {node.source === "hypothesis" ? <HypothesisCard level={visualLevel} hypothesis={reasoning.hypotheses.find(item => item.id === node.id)!} selected={selectedNodeIds.includes(node.id)} text={currentCase ? reasoningText(node.meta, currentCase, reasoning) : node.meta} onOpen={() => openReasoningEditor({ kind: "hypothesis", id: node.id })} />
                      : node.source === "gap" ? <EvidenceGapCard level={visualLevel} gap={reasoning.gaps.find(item => item.id === node.id)!} text={currentCase ? reasoningText(node.meta, currentCase, reasoning) : node.meta} onOpen={() => openReasoningEditor({ kind: "gap", id: node.id })} />
                      : renderNodeContent(node, visualLevel, headerKind, isMeta, isPlaceholder, isInference, isLaw)}
                  </div>
                );
              })}

            </div>

            {island.visible ? (
              <div
                ref={islandContainerRef}
                className={`dynamic-island${agentResult ? " has-preview" : ""}`}
                style={{ left: island.x, top: island.y }}
                onMouseDown={onIslandMouseDown}
                onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
              >
                <p className="island-context">{selectedReasoningIds.length ? `已选 ${selectedReasoningIds.length} 个推理对象` : selectedInfoUnitIds.length ? `已选 ${selectedInfoUnitIds.length} 个信息节点` : activeIssue ? `当前议题：${activeIssue}` : "当前案件"}</p>
                <div className="island-compose-row">
                  <img src={writeIcon} alt="write" className="island-icon" />
                  <textarea
                    ref={islandInputRef}
                    value={island.text}
                    onChange={(event) => setIsland((current) => ({ ...current, text: event.target.value }))}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void onRunAgent();
                      }
                    }}
                    placeholder="提出调查问题，或检查假设与证据缺口…"
                    maxLength={2000}
                    disabled={agentBusy}
                    rows={1}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void onRunAgent()}
                    disabled={agentBusy}
                    aria-label="发送调查问题"
                  >
                    <img src={sendIcon} alt="send" className="island-icon" />
                  </button>
                </div>
                {selectedInfoUnitIds.length >= 2 ? (
                  <button
                    type="button"
                    className="relation-generate-action"
                    onClick={() => void generateSelectedRelations()}
                    disabled={relationRunning || agentBusy}
                  >
                    {relationRunning ? "关系生成中…" : `生成选中节点之间的关系（${selectedInfoUnitIds.length}）`}
                  </button>
                ) : null}
                {relationStatus ? <p className="relation-run-status" role="status">{relationStatus}</p> : null}
                {agentError ? <p className="agent-proposal-error" role="alert">{agentError}</p> : null}
                {agentBusy ? <p role="status">调查中…正在按需检索和核对依据。</p> : null}
                {agentResult ? <ActionButton onClick={() => { setPanelOpen(true); setPanelTab("agent"); }}>查看调查结果</ActionButton> : null}
              </div>
            ) : null}

            {nodePickerOpen && issueCanvas ? <div className="workspace-node-picker" role="dialog" aria-label="添加已有节点"
              onMouseDown={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
              <div className="workspace-picker-header"><strong>添加案件信息</strong><button type="button" onClick={() => setNodePickerOpen(false)}>关闭</button></div>
              <p>所有 Issue 共享同一份信息。添加节点不会复制材料。</p>
              <input autoFocus aria-label="搜索案件节点" placeholder="按标题或内容搜索" value={nodePickerSearch} onChange={event => setNodePickerSearch(event.target.value)} />
              <div className="workspace-picker-list">
                {(currentCase?.info_units ?? []).filter(unit => !issueCanvas.visible_node_ids.includes(unit.id)
                  && `${unit.title} ${unit.content}`.toLowerCase().includes(nodePickerSearch.trim().toLowerCase())).map(unit =>
                    <button type="button" key={unit.id} onClick={() => addVisibleNodes([unit.id])}>{unit.title}<span>添加</span></button>)}
              </div>
            </div> : null}
            {currentCase?.info_units.length && !canvasData.nodes.length ? <div className="canvas-empty canvas-initial-action">
              <p>{!issueData ? workspaceError ? "工作区未能加载，请重试" : "正在加载 Issue 工作区…" : "此 Issue 尚无画布节点"}</p>
              {issueCanvas ? <button type="button" onClick={() => { setNodePickerSearch(""); setNodePickerOpen(true); }}>添加已有节点</button> : null}
            </div> : null}
            {!currentCase || !currentCase.info_units.length ? <div className="canvas-empty canvas-initial-action" onMouseDown={(event) => event.stopPropagation()}>
              <p>{currentCase?.files.length ? "材料已就绪，开始提取案件信息" : "先上传案件材料，再开始提取"}</p>
              <button type="button" disabled={!currentCase?.files.some(file => file.parse_status === "parsed") || extractionRunning}
                onClick={() => void onRunExtraction()}>{extractionRunning ? "提取中…" : "开始提取"}</button>
            </div> : null}
          </div>
          {renderInfoUnitEditor()}
          {renderRelationEditor()}
          {reasoningEditor && currentCase ? <ReasoningEditor key={`${activeIssue}:${reasoningEditor.kind}:${reasoningEditor.id ?? "new"}:${reasoningEditor.hypothesisId ?? ""}`}
            target={reasoningEditor} state={reasoning} caseData={currentCase} issue={activeIssue} busy={reasoningBusy} error={reasoningError}
            onSave={edit => void mutateReasoning(edit)} onClose={() => setReasoningEditor(null)} onEdit={openReasoningEditor}
            onLocate={id => { setReasoningEditor(null); locateAgentNode(id); }} onInvestigate={investigateReasoning} /> : null}
        </section>
        {panelOpen ? <aside className="lw-inspector" aria-label="对象详情与 Agent 调查">
          <header className="lw-panel-tabs"><SlidingTabs label="右侧面板" items={[{ value: "object", label: "对象详情" }, { value: "agent", label: "Agent 调查" }]} value={panelTab} onChange={tab => setPanelTab(tab as "object" | "agent")} /><IconButton icon="close" label="关闭右侧面板" onClick={() => setPanelOpen(false)} /></header>
          <div className="lw-inspector-scroll" role="tabpanel" aria-label={panelTab === "agent" ? "Agent 调查" : "对象详情"}>
            {panelTab === "object" ? selectedInfoUnit ? <><InfoNode unit={selectedInfoUnit} level={3} filenames={filenames} /><ActionButton onClick={() => void openInfoUnitEditor(selectedInfoUnit)}>编辑信息节点</ActionButton><p className="lw-muted">来源可定位不等于陈述已经核实。</p></>
              : <p className="lw-empty">选择信息节点查看详情，或点击假设与缺口打开编辑器。</p>
              : <><InvestigationStatus status={panelStatus} detail={agentBusy ? "正在按需检索案件信息并核对来源依据。" : agentError || (agentResult ? "本轮分析已结束，可在下方查看结果与变更记录。" : "围绕当前争点提出问题，调查结果将在此显示。")} />
                {agentResult ? <InvestigationResultPanel docked key={agentResult.run_id} result={agentResult} infoUnits={currentCase?.info_units ?? []} relations={currentCase?.relations ?? []} onLocate={id => { setViewSelection({ scope: viewScope, view: "workspace" }); locateAgentNode(id); }} onClose={() => updateAgentRun(currentCase?.case_id ?? "", activeIssue, { result: null })} /> : null}
                {currentCase ? <ReasoningSuggestions result={agentResult} state={reasoning} caseData={currentCase} busy={reasoningBusy} error={reasoningError} onReverse={(runId, restore) => void reverseAgentRun(runId, restore)} onRetry={runId => void retryAgentRun(runId)}
                  onEdit={change => openReasoningEditor({ kind: change.collection === "hypotheses" ? "hypothesis" : change.collection === "gaps" ? "gap" : "link", id: change.object_id })} onLocate={id => { setViewSelection({ scope: viewScope, view: "workspace" }); locateAgentNode(id); }} /> : null}
                <details className="lw-tool-history"><summary><Icon name="wrench" size={18} />调查过程与工具调用</summary><p className="lw-muted">当前接口未提供逐次工具调用日志；可在调查依据与变更记录中查看已返回的数据。</p></details>
              </>}
          </div>
          {panelTab === "agent" ? <form className="lw-agent-compose" onSubmit={event => { event.preventDefault(); void onRunAgent(); }}><label htmlFor="agent-panel-question">{activeIssue || "当前案件"}</label><textarea id="agent-panel-question" value={island.text} onChange={event => setIsland(current => ({ ...current, text: event.target.value }))} placeholder="提出调查问题，核对假设与证据…" maxLength={2000} rows={3} disabled={!currentCase || agentBusy} /><div><span>{selectedInfoUnitIds.length + selectedReasoningIds.length ? `已选 ${selectedInfoUnitIds.length + selectedReasoningIds.length} 个对象` : "使用当前争点上下文"}</span><ActionButton type="submit" disabled={!currentCase || !island.text.trim() || agentBusy}><Icon name="sparkle" size={16} />{agentBusy ? "调查中…" : "开始调查"}</ActionButton></div></form> : null}
        </aside> : null}
      </div>
      {materialsCaseId && currentCase?.case_id === materialsCaseId ? <CaseMaterialsPage
        key={materialsCaseId} caseId={materialsCaseId} caseTitle={currentCase.case_title}
        onClose={() => setMaterialsCaseId(null)} /> : null}
    </main>
  );
}
