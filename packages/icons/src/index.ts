/**
 * @archflow/icons — 팩 레지스트리(R7). 공식 AWS 아키텍처 아이콘 + simple-icons 를 인라인 번들.
 * 키 예: "aws/rds", "aws/lambda", "docker", "nginx", "user". 아이콘은 registry.generated.ts 에
 * 인라인되어 외부요청 0(R30). 아이콘 키 해석(alias/autoById)은 core.resolve 가 담당한다.
 */
export { ICON_SVGS, ICON_DATA_URIS } from "./registry.generated.js";
import { ICON_SVGS, ICON_DATA_URIS } from "./registry.generated.js";

/** 키에 해당하는 원본 SVG 문자열. 없는 키와 PNG 로 배포되는 아이콘(aws/*)은 undefined. */
export function getIconSvg(key: string | undefined): string | undefined {
  return key ? ICON_SVGS[key] : undefined;
}

/** 키에 해당하는 data URI(없으면 undefined). <img src>/<image href> 에 바로 사용 가능. */
export function getIconDataUri(key: string | undefined): string | undefined {
  return key ? ICON_DATA_URIS[key] : undefined;
}

/** 등록된 아이콘 키 목록. */
export function iconKeys(): string[] {
  return Object.keys(ICON_DATA_URIS);
}
