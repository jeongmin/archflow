/**
 * archflow JSON Schema (draft 2020-12) — 브라우저 포함 전 환경에서 쓰이도록
 * core 안에 객체로 내장한다(core 는 fs 접근 불가 = 순수). 루트 schema/archflow.schema.json
 * 은 이 객체에서 `tooling/gen-schema.mjs` 로 재생성되는 파생물(에디터 $schema 용).
 *
 * 미지 키 검출·참조 무결성·did-you-mean 은 의미검증 계층(validate.ts) 소관(R8).
 * 따라서 본 스키마는 additionalProperties:false 를 전면 적용하지 않는다.
 */
export const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://archflow.dev/schema/archflow.schema.json",
  title: "archflow document (v1)",
  type: "object",
  required: ["version", "nodes"],
  properties: {
    version: { type: "integer", minimum: 1 },
    meta: { type: "object", additionalProperties: true },
    defaults: { $ref: "#/$defs/defaults" },
    kinds: { type: "object", additionalProperties: { $ref: "#/$defs/kindDef" } },
    variants: { type: "object", additionalProperties: { $ref: "#/$defs/variantDef" } },
    icons: { $ref: "#/$defs/iconConfig" },
    theme: { $ref: "#/$defs/themeDef" },
    nodes: { type: "array", items: { $ref: "#/$defs/node" } },
    edges: {
      type: "array",
      items: { anyOf: [{ type: "string" }, { $ref: "#/$defs/edge" }] },
    },
    views: { type: "array", items: { $ref: "#/$defs/view" } },
  },
  patternProperties: { "^x-": {} },
  $defs: {
    id: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,63}$" },
    vec2: {
      oneOf: [
        { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" } } },
        { type: "array", prefixItems: [{ type: "number" }, { type: "number" }], minItems: 2, maxItems: 2 },
      ],
    },
    size: {
      oneOf: [
        { const: "auto" },
        { type: "object", required: ["w", "h"], properties: { w: { type: "number" }, h: { type: "number" } } },
        { type: "array", prefixItems: [{ type: "number" }, { type: "number" }], minItems: 2, maxItems: 2 },
      ],
    },
    color: { type: "string" },
    dash: { type: "string" },
    padding: {
      oneOf: [
        { type: "number" },
        {
          type: "object",
          properties: {
            top: { type: "number" }, right: { type: "number" },
            bottom: { type: "number" }, left: { type: "number" },
          },
        },
      ],
    },
    tags: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
    arrowMarker: { enum: ["none", "arrow", "triangle", "diamond", "circle"] },
    routing: { enum: ["orthogonal", "straight", "bezier"] },
    styleOverride: {
      type: "object",
      properties: {
        extends: { type: "string" },
        fill: { $ref: "#/$defs/color" },
        stroke: { $ref: "#/$defs/color" },
        strokeWidth: { type: "number" },
        strokeDash: { $ref: "#/$defs/dash" },
        radius: { type: "number" },
        textColor: { $ref: "#/$defs/color" },
        subColor: { $ref: "#/$defs/color" },
        headerFill: { $ref: "#/$defs/color" },
        opacity: { type: "number", minimum: 0, maximum: 1 },
        shadow: { type: "boolean" },
        icon: { type: "string" },
        defaultSize: {
          type: "object", required: ["w", "h"],
          properties: { w: { type: "number" }, h: { type: "number" } },
        },
      },
    },
    variantDef: { $ref: "#/$defs/styleOverride" },
    badge: {
      oneOf: [
        { type: "string" },
        { type: "object", required: ["text"], properties: { text: { type: "string" }, color: { $ref: "#/$defs/color" } } },
      ],
    },
    headerDef: {
      type: "object",
      properties: {
        show: { type: "boolean" },
        place: { enum: ["inside", "outside"] },
        align: { enum: ["start", "center", "end"] },
      },
    },
    layoutDef: {
      type: "object",
      properties: {
        mode: { enum: ["free", "row", "column", "grid"] },
        gap: {
          oneOf: [{ type: "number" }, { type: "object", properties: { x: { type: "number" }, y: { type: "number" } } }],
        },
        padding: { $ref: "#/$defs/padding" },
        align: { enum: ["start", "center", "end", "stretch"] },
        justify: { enum: ["start", "center", "end", "space-between"] },
        cols: { type: "integer", minimum: 1 },
      },
      if: { properties: { mode: { const: "grid" } }, required: ["mode"] },
      then: { required: ["cols"] },
    },
    node: {
      type: "object",
      required: ["id"],
      properties: {
        id: { $ref: "#/$defs/id" },
        label: { type: "string" },
        sublabel: { type: "string" },
        variant: { type: "string" },
        icon: { type: "string" },
        badges: { type: "array", items: { $ref: "#/$defs/badge" } },
        endpoint: { type: "string" },
        tags: { $ref: "#/$defs/tags" },
        href: { type: "string" },
        notes: { type: "string" },
        position: { $ref: "#/$defs/vec2" },
        size: { $ref: "#/$defs/size" },
        z: { type: "integer" },
        header: { $ref: "#/$defs/headerDef" },
        layout: { $ref: "#/$defs/layoutDef" },
        children: { type: "array", items: { $ref: "#/$defs/node" } },
        collapsed: { type: "boolean" },
        style: { $ref: "#/$defs/styleOverride" },
        meta: { type: "object", additionalProperties: true },
      },
    },
    edge: {
      type: "object",
      required: ["from", "to"],
      properties: {
        id: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        kind: { type: "string" },
        tags: { $ref: "#/$defs/tags" },
        label: { type: "string" },
        fromSide: { enum: ["auto", "top", "right", "bottom", "left"] },
        toSide: { enum: ["auto", "top", "right", "bottom", "left"] },
        waypoints: { type: "array", items: { $ref: "#/$defs/vec2" } },
        routing: { $ref: "#/$defs/routing" },
        style: {
          type: "object",
          properties: {
            color: { $ref: "#/$defs/color" },
            dash: { $ref: "#/$defs/dash" },
            width: { type: "number" },
            arrowStart: { $ref: "#/$defs/arrowMarker" },
            arrowEnd: { $ref: "#/$defs/arrowMarker" },
          },
        },
        meta: { type: "object", additionalProperties: true },
      },
    },
    kindDef: {
      type: "object",
      properties: {
        label: { type: "string" },
        color: { $ref: "#/$defs/color" },
        dash: { $ref: "#/$defs/dash" },
        width: { type: "number" },
        arrowStart: { $ref: "#/$defs/arrowMarker" },
        arrowEnd: { $ref: "#/$defs/arrowMarker" },
        routing: { $ref: "#/$defs/routing" },
        animated: { type: "boolean" },
      },
    },
    defaults: {
      type: "object",
      properties: {
        node: { type: "object", properties: { variant: { type: "string" } } },
        edge: {
          type: "object",
          properties: { kind: { type: "string" }, routing: { $ref: "#/$defs/routing" }, bundle: { type: "boolean" } },
        },
        layout: {
          type: "object",
          properties: {
            direction: { enum: ["RIGHT", "DOWN", "LEFT", "UP"] },
            nodeSpacing: { type: "number" },
            layerSpacing: { type: "number" },
            gap: { type: "number" },
            padding: { $ref: "#/$defs/padding" },
          },
        },
      },
    },
    iconConfig: {
      type: "object",
      properties: {
        aliases: { type: "object", additionalProperties: { type: "string" } },
        inline: { type: "object", additionalProperties: { type: "string" } },
        autoById: { type: "boolean" },
      },
    },
    themeDef: {
      type: "object",
      properties: {
        background: { $ref: "#/$defs/color" },
        font: { type: "string" },
        fontSize: { type: "number" },
        edgeColor: { $ref: "#/$defs/color" },
        dimOpacity: { type: "number", minimum: 0, maximum: 1 },
        selectionColor: { $ref: "#/$defs/color" },
      },
    },
    matcher: {
      type: "object",
      properties: {
        kinds: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        nodes: { type: "array", items: { type: "string" } },
        variants: { type: "array", items: { type: "string" } },
        mode: { enum: ["any", "all"] },
      },
    },
    view: {
      type: "object",
      required: ["id"],
      properties: {
        id: { $ref: "#/$defs/id" },
        label: { type: "string" },
        default: { type: "boolean" },
        match: { $ref: "#/$defs/matcher" },
        others: { enum: ["dim", "hide"] },
        focus: {
          enum: ["normal", "highlight"],
          description: "Whether to emphasize the elements selected by match. Replaces highlight [R19].",
        },
        highlight: {
          type: "boolean",
          deprecated: true,
          description: 'Deprecated: use focus: "highlight". Still read, but reports W305.',
        },
        dimOpacity: { type: "number", minimum: 0, maximum: 1 },
        collapse: { type: "array", items: { type: "string" } },
        expand: { type: "array", items: { type: "string" } },
        notes: { type: "string" },
      },
    },
  },
} as const;

/** validate.ts 의 미지-키 did-you-mean 을 위한, 객체별 허용 키 목록. */
export const KNOWN_KEYS = {
  root: ["version", "meta", "defaults", "kinds", "variants", "icons", "theme", "nodes", "edges", "views"],
  node: ["id", "label", "sublabel", "variant", "icon", "badges", "endpoint", "tags", "href", "notes",
    "position", "size", "z", "header", "layout", "children", "collapsed", "style", "meta"],
  edge: ["id", "from", "to", "kind", "tags", "label", "fromSide", "toSide", "waypoints", "routing", "style", "meta"],
  view: ["id", "label", "default", "match", "others", "focus", "highlight", "dimOpacity", "collapse", "expand", "notes"],
  header: ["show", "place", "align"],
  layout: ["mode", "gap", "padding", "align", "justify", "cols"],
  matcher: ["kinds", "tags", "nodes", "variants", "mode"],
  kindDef: ["label", "color", "dash", "width", "arrowStart", "arrowEnd", "routing", "animated"],
  styleOverride: ["extends", "fill", "stroke", "strokeWidth", "strokeDash", "radius", "textColor",
    "subColor", "headerFill", "opacity", "shadow", "icon", "defaultSize"],
} as const;
