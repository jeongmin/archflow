/** 헤드리스 SVG → PNG (resvg). 브라우저 없이 AI 가 렌더 결과를 눈으로 확인하는 경로. */
import { existsSync } from "node:fs";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";
import { DEFAULT_THEME } from "@archflow/core";

/** export PNG(`packages/export/src/png.ts`) 기본값과 같다. */
const PNG_SCALE = 2;

/**
 * 한글 글리프가 있고 **가벼운** 단일 폰트 파일. resvg 는 `new Resvg` 마다 폰트를 새로 읽는데,
 * `loadSystemFonts` 는 macOS 에서 약 3초, 55MB 짜리 `AppleSDGothicNeo.ttc` 하나만 줘도 1.5초가 걸린다.
 * AppleGothic(15MB, 단일 face)은 0.3초다. AI 가 편집-렌더를 여러 번 도는 루프라 이 차이가 크다.
 * 굵은 face 가 없어 600 라벨도 보통 굵기로 나오지만, 결함 확인용 PNG 에는 지장이 없다.
 */
const FAST_FONT = { file: "/System/Library/Fonts/Supplemental/AppleGothic.ttf", family: "AppleGothic" };

/**
 * 폰트 설정은 프로세스당 한 번만 고른다(MCP 서버는 오래 떠 있다). 이 resvg-js 는 버퍼를 받지 않아
 * 폰트 파일 읽기 자체는 렌더마다 일어난다. 빠른 폰트가 없으면 시스템 폰트 전체로 떨어진다
 * (느리지만 한글이 두부(□)로 나오지 않는다).
 */
let fontChoice: ResvgRenderOptions["font"] | undefined;
function fontOptions(): ResvgRenderOptions["font"] {
  fontChoice ??= existsSync(FAST_FONT.file)
    ? { loadSystemFonts: false, fontFiles: [FAST_FONT.file], defaultFontFamily: FAST_FONT.family }
    : {
        loadSystemFonts: true,
        defaultFontFamily: process.platform === "darwin" ? "Apple SD Gothic Neo" : "Noto Sans CJK KR",
      };
  return fontChoice;
}

/** 투명 PNG 는 AI 가 읽기 어려워 배경을 테마 배경으로 채운다. */
export async function svgToPng(
  svg: string,
  opts: { scale?: number; background?: string } = {},
): Promise<Uint8Array> {
  const resvg = new Resvg(svg, {
    background: opts.background ?? DEFAULT_THEME.background,
    fitTo: { mode: "zoom", value: opts.scale ?? PNG_SCALE },
    font: fontOptions(),
  });
  return resvg.render().asPng();
}
