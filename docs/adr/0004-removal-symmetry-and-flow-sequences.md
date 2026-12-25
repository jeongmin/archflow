---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-07-25
updated: 2026-08-01
status: accepted
type: adr
summary: 시퀀스의 유일 항목을 제거하면 값을 `[]`로 치환해 빈 컬렉션을 유지하고, flow 시퀀스는 라인 대신 항목+구분자 단위로 편집한다. 삽입 쪽만 고쳐두면 그 상태를 만드는 제거 경로가 여전히 무효 파일을 쓴다
---

# ADR 0004 — 제거 경로 대칭성과 flow 시퀀스

## 결정

1. **유일 항목 제거는 값을 `[]` 로 치환한다.** 라인만 지우면 `edges:` 처럼 키가 값 없이 남아 스키마가 기대하는 array 가 아니게 되고(`E104`), `core.applyOps`(빈 배열 유지)와 의미가 갈린다. 판정·편집은 `removeSeqItemEdit(src, seq, item, ownerPair)` 단일 헬퍼가 담당한다.
2. **flow 시퀀스는 항목 + 구분자 단위로 편집한다.** 라인 단위 제거는 컬렉션을 통째로 날리고, 블록 dash 항목 삽입은 대괄호 안에 블록을 끼워 넣는다. `removeFlowSeqItem` / `insertFlowSeqItem` 이 `seq.flow === true` 일 때 쓰인다.
   - append 는 닫는 `]` 앞이 아니라 **마지막 항목의 끝**에 붙인다(아래 warning).
   - 후행 쉼표(`[a,]`)는 YAML 이 허용하므로 이미 있으면 구분자를 또 넣지 않는다.
   - **시퀀스 자신의 표기가 이긴다**: `key: []` 로 쓴 빈 시퀀스는 부모가 블록 맵이어도 인라인으로 채운다. 사람이 고른 표기를 편집이 바꾸지 않는다.
3. **`NodeLoc.ownerPair` 의 의미를 확장한다** — "children pair 또는 루트면 null" → "`parentSeq` 를 값으로 갖는 pair". 루트면 최상위 `nodes:` pair 다. 새 `locateNode(doc, id)` 가 그 pair 를 넘긴다.

## 맥락

[[0003-empty-sequence-insertion]] 는 빈 컬렉션에 **삽입**하는 쪽만 고쳤다. 그런데 그 빈 상태를 *만드는* 제거 경로가 무효 파일을 쓰고 있었다 — 즉 "빈 컬렉션" 결함의 절반만 닫혀 있었다.

`children` 에는 이미 특례가 있었다(`parentSeq.items.length === 1 && ownerPair` → `: []` 치환). 하지만 `ownerPair` 가 루트에서 null 이었고 `removeEdge`/`removeView` 는 `removeSeqItem` 을 직접 호출했으므로, 그 특례가 세 컬렉션에 닿지 않았다:

| 입력 | op | 수정 전 |
|------|----|---------|
| `edges:\n  - "a -> b"` | `edge.remove` | `edges:` → `E104` |
| `views:` 마지막 뷰 | `view.remove` | `views:` → `E104` + 의미 DIVERGE |
| 최상위 `nodes:` 마지막 노드 | `node.remove` | `nodes:` → `E104` |
| `nodes: [{id: a}, {id: b}]` | `node.remove` | `version: 1\n]` — **컬렉션 통째 소실** |
| `nodes: [{id: a}]` | `node.add` | 대괄호 안에 블록 dash → 파스 에러 |

특례가 `children` 에만 있었던 것은 `ownerPair` 의 정의가 "children pair" 로 좁았기 때문이다. 정의를 "parentSeq 의 소유 pair" 로 넓히면 루트도 자연히 포함되고, 세 제거 함수가 같은 헬퍼를 공유한다.

## 대안과 거부 이유

| 대안 | 거부 이유 |
|------|-----------|
| 유일 항목 제거 시 키까지 지운다 | `core.applyOps` 는 빈 배열을 유지하므로 doc↔source 의미가 갈린다. 또 `nodes` 는 스키마 required 라 지우면 `E101` |
| flow 시퀀스를 만나면 `SourcePatchError` 로 거부 | 손상보다는 낫지만 `minimal.arch.yaml` 계열(flow 표기)에서 제거·삽입이 아예 불가해진다. 편집기가 특정 표기의 문서를 못 다루는 것은 v1 목표("사람이 쓴 스타일 보존")와 어긋난다 |
| flow 시퀀스를 블록으로 승격시켜 처리 | 사람이 고른 표기를 편집이 바꿔버린다. `[[0003-empty-sequence-insertion]]` 이 flow 부모에서 인라인을 유지한 것과 일관되게, 스타일을 따르는 편이 맞다 |
| `ownerPair` 를 그대로 두고 각 제거 함수가 자기 pair 를 찾는다 | 세 곳에 같은 `pairOf(rootMap(doc), …)` 가 흩어진다. `removeEdge`/`removeView` 는 실제로 그렇게 했지만(각자 root pair 조회), 노드 쪽은 `NodeLoc` 이 이미 트리를 걸어왔으므로 그 결과에 담는 것이 자연스럽다 |

> [!warning] 1차 수정은 **또** 한 줄 flow 만 테스트해 여러 줄 flow 를 놓쳤다
> `insertFlowSeqItem` 이 닫는 `]` **바로 앞**에 삽입했는데, `]` 이 자기 줄에 있고 그 열이 소유 키 열 이하이면(여러 줄 flow 표기 — `nodes: [\n  {id: a}\n]`) 새 항목이 그 열에 놓여 flow 연속행 들여쓰기 규칙을 위반한다. `BAD_INDENT` + **삽입한 항목이 조용히 소실**. 5개 리뷰 렌즈가 독립적으로 같은 버그를 재현했다.
>
> 이번 세션 세 번째 같은 실패 양식이다 — [[0001-yaml-source-patch-value-replacement]](같은 열 블록 시퀀스), [[0003-empty-sequence-insertion]](flow 맵 부모), 그리고 여기(여러 줄 flow). **교훈: "이 표기도 유효한 YAML 인가" 를 테스트 작성 시점에 따져야 한다.** 리포 픽스처가 한 가지 표기만 쓴다는 사실이 그 표기만 지원해도 된다는 뜻이 아니다. 삽입점을 마지막 항목 끝으로 옮기면 표기와 무관하게 항상 유효해진다.

## 결과

- 회귀 가드 21개 — 유일 항목 제거 3종 + flow 제거·삽입 + 여러 줄 flow(`]` 컬럼 0 / 키 열 정렬) + 후행 쉼표 + flow 표기 왕복 + 앵커 보존 + 키 줄 주석 보존 + 앵커 항목 제거 거부.
- `node.move`(제거 후 재삽입)가 flow 표기에서도 동작한다.
- 두 픽스처(minimal 8노드 전부 flow 맵 / platform 18노드 블록+flow 혼용)의 **모든 노드에 대한 remove·add 52개 op** 을 실행해 YAML 손상 0건, `core.applyOps` 대비 의미 전부 동일함을 확인했다.
- `[]` 치환이 키 줄의 앵커·태그·주석을 보존한다. 앵커를 잃으면 다른 곳의 별칭이 해소되지 않아 재파싱이 **Diagnostic 이 아니라 예외로** 실패한다(`ReferenceError: Unresolved alias`). 주석 보존은 platform 픽스처의 `children:  # free 모드(기본) …` 표기가 실제로 걸리는 경로다.
- 앵커·태그가 붙은 flow 항목 제거는 `SourcePatchError` 로 **거부**한다 — 앵커는 항목 range 밖이라 남아서 다음 항목에 재바인딩되고, 별칭 의미가 조용히 바뀐다. 보존도 삭제도 옳지 않아 미결(앵커 정책, schema §7.3)로 남긴다.

## 남은 위험

- `upsertView` 의 뷰 치환은 항목 노드를 통째로 다시 쓴다 — 그 항목 내부의 **주석·정렬·인라인 표기**가 보존되지 않는다. **블록 경로가 더 넓다**: flow 는 `yamlFlow` 로 한 줄을 유지하지만 블록은 `serializeSeqItem`(=`YAML.stringify`) 이라 한 줄로 적힌 항목이 여러 줄로 펼쳐지고 `collapse: [a, b]` 같은 인라인 시퀀스도 block 으로 바뀐다(실측: 픽스처 `overview` 뷰). 문장이 "flow 뷰 치환" 으로 축약돼 백로그·IMPLEMENTATION_STATUS 에도 좁게 옮겨졌던 것을 2026-08-01 에 바로잡았다. **닫으려면 결정이 먼저다** — 필드 단위 편집으로 바꾸면 앵커를 보존하게 되어 #9(별칭 사이트 의미 분기)에 들어가고, 주석 소실이 주석 낡음으로 바뀌어 #52 판단을 요구한다. 현행 동작은 `comments.test.ts` 가 바이트로 고정한다.
- ~~빈 **맵**(`node: {}`, `kinds: {}`)에 키를 추가하는 경로는 여전히 미검증이다.~~ → **검증 완료(2026-08-01, 결함 없음)**. 중첩 맵에 키를 삽입하는 op 자체가 없다(`NodeField`/`EdgeField` 는 평면이라 `node.set style` 은 맵 값을 통째로 치환한다). 빈 flow 맵 치환·`layout: {}`·값 없는 키·줄끝 주석 조합을 `valuestyle.test.ts` 가 덮는다. 함께: `setMapField` 의 "빈 block 맵" 분기는 **도달 불가**(YAML 은 빈 block 맵을 표기할 수 없다)여서 지웠다.
- ~~음수 `index` 가 `core.applyOps` 와 갈린다~~ → **해결(2026-08-01)**. `core.isValidInsertIndex` 를 두고 core·io 가 **같은 술어**로 0 이상의 정수만 받는다(clamp 가 아니라 거부 — clamp 는 음수를 중간 삽입 경로로 넣어 #9·#38·#39·#52 표면을 건드린다). 소수·NaN 이 io 에서 생 `TypeError` 로 터지던 것도 같이 닫혔다.
- ~~`removeFlowSeqItem` 이 `removePair` 의 flow 분기와 로직이 거의 같다~~ → **통합 완료(2026-08-01)**, 그리고 그 "거의" 안에 **정확성 결함 둘**이 있었다: 구분자 흡수 스캔이 `/\s/` 라 주석에 눈이 멀어 (i) 구분자 뒤 같은 줄 주석에서 보호 공백을 먹어 `[#` → `MISSING_CHAR`, (ii) 구분자가 주석 다음 줄에 있으면 쉼표를 못 먹어 `[ ,` → `UNEXPECTED_TOKEN`. (i) 은 시퀀스 전용, (ii) 는 시퀀스·맵 양쪽. 손상 가드가 잡아 파일은 안 망가지지만 studio 에서는 **그 노드를 지울 수도 옮길 수도 없었다**. `flowSeparatorSpan` 하나로 고친 뒤 두 호출자가 공유한다(순서가 중요하다 — 먼저 고치고 그 다음 추출. 반대로 하면 결함을 공통부로 승격한다). `addEdge` 가 `insertSeqItem` 의 block 분기를 복제하는 쪽은 그대로다 — R4(항상 인용) 때문에 `serializeSeqItem` 을 쓸 수 없다.
- **앵커 붙은 맵 pair 제거**는 seq 항목과 달리 거부하지 않는다(키 앵커가 스팬 밖, 값 앵커가 안이라 같은 규칙이 아니다). `{id: a, &k label: L}` 에서 `label` 을 지우면 `&k` 가 남아 없던 `""` 키가 생기고, `*k` 는 다음 pair 로 재바인딩된다 — **#9 의 측정된 사례**로 넘긴다.
- 손상 검출 방어가 없다는 근본 문제는 그대로다 — `applyOpsToSource` 가 결과를 재파싱해 신규 에러를 감지하는 가드가 후속 작업으로 남았다([[0001-yaml-source-patch-value-replacement]]). 이번 세션에 io 손상이 네 갈래 나온 것을 보면 그 그물의 값어치가 가장 크다.

## Related Documents

- [[0003-empty-sequence-insertion]] — 삽입 쪽 대응 결정(이 ADR 이 그 대칭을 완성한다)
- [[0001-yaml-source-patch-value-replacement]] — 값 치환 경로, 손상 검출 부재
- [[01-schema]] — §10.1 UI 조작 → 문서 변경 매핑, §10.2 직렬화 세부 규칙
