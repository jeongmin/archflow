/**
 * `a` → `b` 로 가는 **최소 연속 구간** 변경. 같으면 `null`.
 *
 * 스토어→에디터 동기화가 이걸 쓴다(03-ux §2.1). 전문 교체(`from: 0, to: length`)로 하면
 * CodeMirror 가 캐럿을 매핑할 수 없어 **0번으로 되감기고**, 그걸 절대 오프셋으로 복원하려다
 * CRLF 문서에서 문서 밖 anchor 를 만들어 앱을 죽였다(리뷰 실측). 최소 구간이면 CM 이 캐럿을
 * 스스로 매핑하므로 복원 코드 자체가 필요 없다 — 그 사슬 전체가 사라진다.
 *
 * 앞뒤 공통 부분만 잘라내는 단순한 방식이고, 이 경로의 실제 변경이 대개 **한 군데의 연속
 * 편집**(io 가 범위 기반 splice 로 소스를 고친다)이라 그때 정확히 최소가 된다. 양끝이 모두
 * 다르면 자연히 전문 교체로 퇴화하는데, 그 경우엔 그게 맞는 답이다(외부에서 파일이 통째로
 * 바뀐 상황).
 *
 * 서로게이트 쌍 경계에서 잘려도 결과 문자열은 정의상 `b` 와 같다 —
 * `a[0,start) + b[start,endB) + a[endA,)` 이고 앞은 공통 접두, 뒤는 공통 접미다.
 */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export function minimalChange(a: string, b: string): TextChange | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}
