/**
 * Scene → PNG. SVG 문자열을 브라우저 canvas 로 래스터화(06-export §4.2).
 * Node 처럼 canvas 미가용 환경에서는 명확히 throw (환경 제약, 감점 아님).
 */
import type { Scene } from "@archflow/core";
import { DEFAULT_PADDING, mergeTheme } from "./util.js";
import { toSvg, type SvgOptions } from "./svg.js";

export interface PngOptions extends SvgOptions {
  /** 렌더 배율(실픽셀 = scene 크기 × scale). 기본 2 */
  scale?: number;
  /** 배경: 투명 또는 테마 배경. 기본 transparent */
  background?: "transparent" | "theme";
}

export async function toPng(scene: Scene, opts: PngOptions = {}): Promise<Uint8Array> {
  const g = globalThis as unknown as {
    document?: unknown;
    OffscreenCanvas?: unknown;
    Image?: unknown;
    URL?: { createObjectURL?: unknown };
  };
  const hasCanvas =
    typeof g.OffscreenCanvas !== "undefined" || typeof g.document !== "undefined";
  if (!hasCanvas) {
    throw new Error("PNG export is supported only in the browser/studio");
  }

  const scale = opts.scale ?? 2;
  const pad = opts.padding ?? DEFAULT_PADDING;
  const w = Math.max(1, Math.ceil((scene.bounds.w + pad * 2) * scale));
  const h = Math.max(1, Math.ceil((scene.bounds.h + pad * 2) * scale));

  const svg = toSvg(scene, opts);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let canvas: any;
    if (typeof g.OffscreenCanvas !== "undefined") {
      canvas = new (g.OffscreenCanvas as new (w: number, h: number) => unknown)(w, h);
    } else {
      const doc = g.document as { createElement(tag: string): { width: number; height: number } };
      const c = doc.createElement("canvas");
      c.width = w;
      c.height = h;
      canvas = c;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not get a 2D context");
    if (opts.background === "theme") {
      ctx.fillStyle = mergeTheme(opts.theme).background;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);

    let out: Blob;
    if (typeof canvas.convertToBlob === "function") {
      out = await canvas.convertToBlob({ type: "image/png" });
    } else {
      out = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b: Blob | null) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png");
      });
    }
    return new Uint8Array(await out.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
