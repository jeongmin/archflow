/**
 * MCP 도구 네 개의 핸들러 — 파일 I/O 는 이 모듈에서만 한다(spec ai-feedback-loop §6).
 *
 * - `diagram_read`   구조 읽기(outline · yaml · normalized)
 * - `diagram_render` 검증 + 배치 + W4xx 진단 + PNG 이미지(`runCheck` + `svgToPng`)
 * - `diagram_write`  YAML 전문 쓰기(트랜잭션)
 * - `diagram_patch`  DocPatchOp 열 적용(트랜잭션, cascade 전개)
 *
 * **쓰기는 트랜잭션이다.** 적용 결과가 검증 에러를 내거나 좌표 가드에 걸리면 파일을 한 바이트도
 * 바꾸지 않고 진단만 돌려준다.
 *
 * **EOL 은 디스크 경계에서만 다룬다**(#43 을 소비자 경계에서 닫는 결정). 원본 EOL 을 `readEolInfo` 로
 * 읽고 내부는 전부 LF 로 처리한 뒤 `restoreEol` 로 되돌려 쓴다. 스튜디오 `editorStore` 가 디스크
 * 경계에서 LF 로 접는 것(#32 "앱 내부는 LF 만")과 같은 구조라 io 는 계속 LF 만 받는다.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { parse } from "yaml";
import { validate } from "@archflow/core";
import type { Diagnostic, DocPatchOp } from "@archflow/core";
import { applyOpsToSourceReported, checkSource, readEolInfo, restoreEol, toLf } from "@archflow/io";
import type { EolInfo, SourceIssue } from "@archflow/io";
import { runCheck, svgToPng } from "@archflow/cli";
import { guardCoordinates } from "./guard.js";
import type { GuardViolation } from "./guard.js";
import { expandOps } from "./expand.js";
import { buildOutline } from "./outline.js";

// ══════════════════════════════════════════════════════════════════
// 결과 타입 (SDK 의 CallToolResult 와 구조적으로 호환)
// ══════════════════════════════════════════════════════════════════

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  [key: string]: unknown;
  content: ToolContent[];
  isError?: boolean;
}

const text = (t: string): ToolContent => ({ type: "text", text: t });
// 들여쓰기 없는 JSON — 토큰을 아낀다(진단이 수십 건일 수 있다).
const json = (v: unknown): ToolContent => text(JSON.stringify(v));
const fail = (message: string): ToolResult => ({ content: [text(message)], isError: true });

// ══════════════════════════════════════════════════════════════════
// 입력 스키마
// ══════════════════════════════════════════════════════════════════

const fileArg = z
  .string()
  .describe("다이어그램 파일의 **절대 경로**. `.arch.yaml` 로 끝나야 한다(상대 경로·다른 확장자는 거부)");

const nodeId = z.string().describe("노드 id (소문자로 시작, 소문자·숫자·_·-)");
const parentId = z.string().nullable().describe("부모 컨테이너 id. 최상위면 null");
const index = z.number().int().min(0).optional().describe("형제 배열 안 위치(0부터). 생략하면 끝");
const nodeDef = z
  .looseObject({ id: nodeId })
  .describe("NodeDef — id·label·sublabel·variant·icon·tags·children 등. **position·size 는 쓰지 않는다**");

/** 좌표 필드(`position`·`size`)는 일부러 뺐다 — 쓰면 거부된다(AGENTS.md §1). */
const NODE_SET_FIELDS = [
  "label", "sublabel", "variant", "icon", "endpoint", "tags", "z", "header", "layout", "collapsed", "style", "badges",
] as const;
const EDGE_SET_FIELDS = ["kind", "tags", "label", "fromSide", "toSide", "routing", "style", "waypoints"] as const;
const edgeId = z.string().describe("엣지 id — 명시 id, 없으면 `from->to~n`(같은 from·to 쌍의 n번째, 0부터)");

export const patchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("node.add"), parentId, index, node: nodeDef }),
  z
    .object({ op: z.literal("node.remove"), id: nodeId })
    .describe("노드와 자손 전부 삭제. 참조 엣지·뷰 참조는 서버가 자동으로 함께 지운다(cascade)"),
  z
    .object({ op: z.literal("node.move"), id: nodeId, parentId, index })
    .describe("다른 부모로 옮기거나 순서 변경. 부모가 바뀌면 서버가 position 을 자동으로 지운다"),
  z.object({
    op: z.literal("node.set"),
    id: nodeId,
    field: z.enum(NODE_SET_FIELDS),
    value: z.unknown().describe("새 값. 생략하면 그 필드를 지운다"),
  }),
  z
    .object({ op: z.literal("node.rename"), id: nodeId, newId: nodeId })
    .describe("id 변경. 엣지·뷰 참조도 함께 바뀐다"),
  z
    .object({ op: z.literal("node.wrap"), ids: z.array(nodeId).min(1), container: nodeDef })
    .describe("형제 노드들을 새 컨테이너로 묶는다"),
  z.object({ op: z.literal("node.unwrap"), id: nodeId }).describe("컨테이너를 풀어 자식을 한 단계 위로 올린다"),
  z.object({
    op: z.literal("edge.add"),
    edge: z.looseObject({ from: nodeId, to: nodeId }).describe("EdgeDef — from·to·kind·tags·label 등"),
    index,
  }),
  z.object({ op: z.literal("edge.remove"), id: edgeId }),
  z.object({
    op: z.literal("edge.set"),
    id: edgeId,
    field: z.enum(EDGE_SET_FIELDS),
    value: z.unknown().describe("새 값. 생략하면 그 필드를 지운다"),
  }),
  z.object({ op: z.literal("edge.reverse"), id: edgeId }).describe("방향 반전"),
  z
    .object({ op: z.literal("view.upsert"), view: z.looseObject({ id: z.string() }) })
    .describe("뷰 전체를 이 값으로 만든다(없으면 추가)"),
  z.object({ op: z.literal("view.remove"), id: z.string() }),
]);

export const readInput = {
  file: fileArg,
  format: z
    .enum(["outline", "yaml", "normalized"])
    .optional()
    .describe("outline(기본): 노드 트리·엣지·이름 목록만, 토큰 최소 · yaml: 원문 전체 · normalized: 검증·정규화된 문서 JSON"),
};

export const renderInput = {
  file: fileArg,
  view: z.string().optional().describe("렌더할 뷰 id. 생략하면 default 뷰(없으면 전체)"),
  image: z.boolean().optional().describe("PNG 이미지를 함께 돌려줄지. 기본 true"),
};

export const writeInput = {
  file: fileArg,
  yaml: z.string().describe("파일에 쓸 YAML 전문. 기존 position·size·주석을 그대로 옮겨 적어야 한다"),
  create: z
    .boolean()
    .optional()
    .describe("true 면 새 파일을 만든다(이미 있으면 거부). false/생략이면 기존 파일만 덮어쓴다(없으면 거부)"),
};

export const patchInput = {
  file: fileArg,
  ops: z.array(patchOpSchema).min(1).describe("순서대로 적용할 DocPatchOp 열. 하나라도 실패하면 전부 취소"),
};

type Infer<T extends z.ZodRawShape> = z.infer<z.ZodObject<T>>;
export type ReadArgs = Infer<typeof readInput>;
export type RenderArgs = Infer<typeof renderInput>;
export type WriteArgs = Infer<typeof writeInput>;
/** `ops` 는 스키마를 거치지 않은 직접 호출(테스트)도 받도록 `DocPatchOp[]` 로 둔다. */
export type PatchArgs = { file: string; ops: DocPatchOp[] };

// ══════════════════════════════════════════════════════════════════
// 공통
// ══════════════════════════════════════════════════════════════════

/** 경로 규칙 위반 사유. 통과면 null. */
export function checkFilePath(file: unknown): string | null {
  if (typeof file !== "string" || file === "") return "file 이 비었습니다";
  if (!path.isAbsolute(file)) return `file 은 절대 경로여야 합니다: ${file}`;
  if (!file.endsWith(".arch.yaml")) return `file 은 .arch.yaml 로 끝나야 합니다: ${file}`;
  return null;
}

function readRaw(file: string): string {
  // utf8 로 읽어도 Node 는 선두 BOM 을 떼지 않는다 — 다시 쓸 때 바이트가 보존된다.
  return fs.readFileSync(file, "utf8");
}

/** 진단을 AI 가 읽기 좋은 모양으로 — 소스 범위가 있으면 1부터 세는 줄 번호를 붙인다. */
function issueToJson(issue: SourceIssue, lfSource: string): Diagnostic {
  const d = { ...issue.diagnostic };
  if (issue.span !== null && d.line === undefined) {
    d.line = lfSource.slice(0, issue.span.start).split("\n").length;
  }
  return d;
}

function eolNotes(info: EolInfo): string[] {
  if (!info.mixed) return [];
  const name = info.eol === "\r\n" ? "CRLF" : info.eol === "\r" ? "CR" : "LF";
  return [`원본 파일의 줄바꿈이 섞여 있어 지배 EOL(${name})로 통일해 썼습니다`];
}

interface WriteOutcome {
  applied: boolean;
  file: string;
  diagnostics: Diagnostic[];
  violations: GuardViolation[];
  warnings: string[];
  notes: string[];
  [extra: string]: unknown;
}

/**
 * 트랜잭션의 마지막 단계 — 가드·검증을 통과했을 때만 쓴다. 읽은 뒤 그 사이 파일이 바뀌었으면
 * (사람이 에디터에서 저장한 경우) 덮어쓰지 않는다.
 */
function commit(args: {
  file: string;
  /** 읽은 원문(새 파일이면 `null`) — 비교 기준·EOL·BOM 을 모두 여기서 구한다. */
  raw: string | null;
  /** 적용할 새 원문(LF). */
  after: string;
  renames?: ReadonlyMap<string, string>;
  extra?: Record<string, unknown>;
  extraWarnings?: string[];
}): ToolResult {
  const { file, raw, after } = args;
  const before = raw === null ? null : toLf(raw);
  const eol: EolInfo = raw === null ? { eol: "\n", mixed: false } : readEolInfo(raw);
  const guard = guardCoordinates(before, after, args.renames ? { renames: args.renames } : {});
  const check = checkSource(after, before ?? undefined);
  const diagnostics = check.issues.map((i) => issueToJson(i, after));
  const outcome: WriteOutcome = {
    applied: false,
    file,
    diagnostics,
    violations: guard.violations,
    warnings: [...(args.extraWarnings ?? []), ...guard.warnings],
    notes: [],
    ...args.extra,
  };
  if (guard.violations.length > 0 || !check.ok) {
    outcome.notes.push(
      guard.violations.length > 0
        ? "좌표 가드에 걸려 파일을 바꾸지 않았습니다. position·size 는 원문 그대로 두세요"
        : "검증 에러가 있어 파일을 바꾸지 않았습니다. diagnostics 의 error 를 고쳐 다시 시도하세요",
    );
    return { content: [json(outcome)], isError: true };
  }

  // BOM 은 원본의 바이트 성질이다 — 새 YAML 에 없더라도 원본에 있었으면 되살린다.
  let body = after;
  if (raw?.startsWith("﻿") && !body.startsWith("﻿")) body = `﻿${body}`;
  const out = restoreEol(body, eol.eol);
  if (raw !== null && fs.existsSync(file) && readRaw(file) !== raw) {
    outcome.notes.push("읽은 뒤 파일이 바뀌었습니다(사람이 편집 중일 수 있습니다). diagram_read 로 다시 읽고 시도하세요");
    return { content: [json(outcome)], isError: true };
  }
  if (out === raw) {
    outcome.applied = true;
    outcome.notes.push("변경 없음 — 결과가 원본과 바이트 단위로 같습니다");
    return { content: [json(outcome)] };
  }
  if (raw === null) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 새 파일은 "없을 때만" 만든다(wx) — 확인한 뒤 그 사이 생긴 파일을 덮어쓰지 않는다.
    try {
      fs.writeFileSync(file, out, { encoding: "utf8", flag: "wx" });
    } catch {
      outcome.notes.push("그 사이 같은 경로에 파일이 생겼습니다. diagram_read 로 읽은 뒤 create 없이 다시 시도하세요");
      return { content: [json(outcome)], isError: true };
    }
  } else {
    fs.writeFileSync(file, out, "utf8");
  }
  outcome.applied = true;
  outcome.notes.push(...eolNotes(eol), "적용했습니다. diagram_render 로 그림과 W4xx 진단을 확인하세요");
  return { content: [json(outcome)] };
}

// ══════════════════════════════════════════════════════════════════
// 핸들러
// ══════════════════════════════════════════════════════════════════

/** 이미 있는 파일을 읽는다. 경로가 잘못됐거나 파일이 없으면 오류 결과. */
function readExisting(file: string): { raw: string } | { error: ToolResult } {
  const bad = checkFilePath(file);
  if (bad) return { error: fail(bad) };
  if (!fs.existsSync(file)) return { error: fail(`파일이 없습니다: ${file}`) };
  return { raw: readRaw(file) };
}

export async function diagramRead(args: ReadArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  const source = toLf(r.raw);
  switch (args.format ?? "outline") {
    case "yaml":
      return { content: [text(source)] };
    case "normalized": {
      let data: unknown;
      try {
        data = parse(source);
      } catch (e) {
        return fail(`YAML 파스 실패: ${(e as Error).message}`);
      }
      const { doc, diagnostics } = validate(data);
      return { content: [json(doc === undefined ? { doc: null, diagnostics } : { doc, diagnostics })] };
    }
    case "outline":
      return { content: [text(buildOutline(source, path.basename(args.file)))] };
  }
}

/** PNG 한 변의 목표 상한(px). 이보다 크면 배율을 줄인다 — 클라이언트가 어차피 축소하고 응답만 커진다. */
const PNG_MAX_EDGE = 2400;
const PNG_MAX_SCALE = 2;

export async function diagramRender(args: RenderArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  const source = toLf(r.raw);
  const result = await runCheck(source, { view: args.view ?? null });
  const errors = result.diagnostics.filter((d) => d.severity === "error").length;
  const summary = {
    file: args.file,
    exitCode: result.exitCode,
    errors,
    warnings: result.diagnostics.length - errors,
    stats: result.stats ?? null,
    diagnostics: result.diagnostics,
    ...(result.svg === undefined ? { note: "검증 에러로 렌더하지 못했습니다 — error 를 먼저 고치세요" } : {}),
  };
  const content: ToolContent[] = [json(summary)];
  if (result.svg !== undefined && args.image !== false) {
    const b = result.stats?.bounds;
    const longest = b === undefined ? 0 : Math.max(b.w, b.h);
    const scale = longest > 0 ? Math.min(PNG_MAX_SCALE, PNG_MAX_EDGE / longest) : PNG_MAX_SCALE;
    const png = await svgToPng(result.svg, { scale });
    content.push({ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" });
  }
  return { content };
}

export async function diagramWrite(args: WriteArgs): Promise<ToolResult> {
  const bad = checkFilePath(args.file);
  if (bad) return fail(bad);
  const exists = fs.existsSync(args.file);
  if (args.create === true && exists) return fail(`이미 있는 파일입니다(create: true 는 새 파일 전용): ${args.file}`);
  if (args.create !== true && !exists) return fail(`파일이 없습니다. 새로 만들려면 create: true: ${args.file}`);

  return commit({ file: args.file, raw: exists ? readRaw(args.file) : null, after: toLf(args.yaml) });
}

export async function diagramPatch(args: PatchArgs): Promise<ToolResult> {
  const r = readExisting(args.file);
  if ("error" in r) return r.error;
  if (!Array.isArray(args.ops) || args.ops.length === 0) return fail("ops 가 비었습니다");

  const raw = r.raw;
  const before = toLf(raw);
  const expanded = expandOps(before, args.ops);
  if (!expanded.ok) {
    return {
      content: [json({ applied: false, file: args.file, errors: expanded.errors, notes: ["파일을 바꾸지 않았습니다"] })],
      isError: true,
    };
  }
  let after: string;
  let expandedAliases = 0;
  try {
    const r = applyOpsToSourceReported(before, expanded.ops);
    after = r.source;
    expandedAliases = r.report.expandedAliases;
  } catch (e) {
    return {
      content: [json({ applied: false, file: args.file, errors: [(e as Error).message], notes: ["파일을 바꾸지 않았습니다"] })],
      isError: true,
    };
  }
  return commit({
    file: args.file,
    raw,
    after,
    renames: expanded.renames,
    extra: { appliedOps: expanded.ops },
    extraWarnings:
      expandedAliases > 0
        ? [`YAML 별칭 ${expandedAliases}곳을 리터럴로 풀었습니다 — 앵커 공유가 끊겼습니다`]
        : [],
  });
}
