---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-07-25
updated: 2026-07-25
status: accepted
type: adr
summary: 값 치환은 원래 줄 종결자를 되돌려 붙이는 단일 헬퍼(replaceValueEdit)를 통과해야 하고, plain 인용 여부는 예약어 denylist 대신 파서에 질의한다. yamlFlow 전면 위임은 출력 바이트가 바뀌어 거부
---

# ADR 0001 — YAML 소스 패치의 값 치환·인용 정책

## 결정

`packages/io/src/document.ts` 의 최소침습 소스 패치에서

1. **모든 값 치환은 두 개의 헬퍼 중 하나를 통과한다.**
   - `replaceValueEdit(src, node, text)` — 키가 없는 자리(시퀀스 항목). 노드 범위가 줄 종결자로 끝나면 그 종결자(`\n`/`\r\n`)를 되돌려 붙인다.
   - `replacePairValueEdit(src, pair, text)` — 매핑 pair 의 값. 값이 키와 같은 줄에 폭을 갖고 있으면 제자리 치환(바이트 보존), 그렇지 않으면 **콜론 직후부터** 값 끝까지를 갈아끼워 값이 항상 키 줄에 놓이게 한다.
2. **plain(비인용) 기록 가능 여부는 파서에 질의해 판정한다** — `PLAIN_RE.test(s) && typeof YAML.parse(s) === "string"`. 예약어 목록을 손으로 유지하지 않는다. 기준 버전은 **YAML 1.2 core**.

## 맥락

문서 포맷은 flow(`{x: 1, y: 2}`)와 블록 스타일을 모두 허용하고, 사람이 손으로 쓴 문서는 중첩 값을 블록으로 쓰는 게 자연스럽다:

```yaml
- id: grp
  layout:
    mode: row
    gap: 20
  variant: band
```

반면 UI 편집은 중첩 값을 항상 flow 한 줄로 기록한다(§10.2). 그런데 `yaml` AST 에서 **블록 스타일 값 노드의 `range[0..1)` 은 끝 줄 종결자를 포함**한다. 종결자 없는 flow 텍스트로 그 범위를 그대로 갈아끼우면 다음 형제 키가 값 줄에 붙는다:

```yaml
  layout:
    {mode: column, gap: 8}    variant: band     # YAML UNEXPECTED_TOKEN
```

이게 조용히 진행된다는 점이 더 나빴다. `parseDocument` 는 `doc.errors` 를 보지 않으므로 `applyOpsToSource` 가 예외 없이 깨진 문자열을 반환하고, studio 의 `dispatch` 는 그 결과를 그대로 소스로 채택한다.

같은 파일에 이 패턴(`{start: r[0], end: r[1], text}`)이 **5곳** 있었고, 재현으로 그중 4곳이 문서를 깨뜨림을 확인했다:

| 경로 | 트리거 | 결과 |
|------|--------|------|
| `setMapField` 치환 | 블록 `layout`/`tags`/`label` 갱신 | 형제 키가 값 줄에 붙음 |
| `setEdgeField` 강등 | 블록 맵 엣지에서 `waypoints` 제거 | **엣지 1개 소실** + 파싱 실패 |
| `setEdgeField` 승격 | 블록 스칼라 엣지 문자열에 `waypoints` 추가 | 다음 엣지 소실 |
| `renameNode` id 치환 | 블록 스칼라 `id` rename | `BLOCK_AS_IMPLICIT_KEY` |

인용 쪽은 별개 결함이었다. `PLAIN_RE`(`^[A-Za-z][A-Za-z0-9_-]*$`)를 통과하는 문자열은 그대로 기록되는데, `true`/`False`/`NULL` 은 재파싱 때 bool·null 로 태그되어 `label: "true"` 가 boolean 이 된다 → E104 → 캔버스 동결. 실측으로 노출 집합은 정확히 9개(`true|True|TRUE|false|False|FALSE|null|Null|NULL`)였다.

> [!warning] 판별식으로 `range[1] === range[2]` 를 쓰면 안 된다
> 처음 후보였으나 **flow 컬렉션도 `r1===r2` 가 true** 다. 이걸 판별식으로 쓰면 `{id: leaf, position: {x:1,y:2}` 뒤에 개행이 끼어 **새로운 손상**을 만든다. 실제 판별식은 "값 범위가 줄 종결자로 끝나는가" 여야 한다.

> [!warning] 줄 종결자 복원만으로는 부족했다 — 문제는 **치환 시작점** 이다
> 종결자만 되돌려 붙이는 1차 수정은 두 경우를 놓쳤고, 적대적 리뷰가 재현으로 찾아냈다.
> 1. **블록 시퀀스가 키와 같은 열**(js-yaml/pyyaml 기본 덤프, k8s 매니페스트에서 흔한 스타일). 블록 컬렉션 값의 범위는 키 *다음 줄* 에서 시작하는데, YAML 은 시퀀스가 키와 같은 열에 오는 것을 허용한다. 그 자리에 flow 텍스트를 두면 매핑 값으로 성립하지 못한다 — `tags:\n[x, y]` → `MISSING_CHAR`, tags 값 소실.
> 2. **값이 없는 키**(`layout:`). yaml 은 폭 0 값 노드를 만들고 그 객체는 truthy 라 치환 분기를 탄다. 제자리 치환은 콜론에 그대로 붙어 `layout:{mode: row}` → 파싱은 되지만 키가 뭉개져 **진단 0건으로 조용히** 데이터가 사라진다.
>
> 두 경우 모두 값을 키 줄로 끌어올리면 닫힌다. 1차 수정의 테스트는 값이 키보다 더 들여쓰기된 스타일만 써서 이 구멍을 초록으로 가리고 있었다 — 리포 픽스처 4개가 전부 그 스타일이었기 때문이다.

## 대안과 거부 이유

| 대안 | 거부 이유 |
|------|-----------|
| 각 치환 지점에서 개별적으로 종결자 처리 | 5곳 중 1곳만 고치는 게 원래 실수였다. 값 치환 경로가 추가될 때마다 같은 함정이 재발한다 — 헬퍼로 내려 한 번에 닫는다 |
| `applyEdits` 층에 규칙을 넣기 | `removePair`/`removeSeqItem` 은 `r[2]` 까지 지우며 개행을 **의도적으로** 흡수한다. 공통 층에 넣으면 이들이 오작동한다 |
| `yamlFlow` 를 `YAML.stringify(v, {collectionStyle:"flow"})` 로 전면 위임 | 라이브러리가 인용 판정까지 대신해줘 매력적이지만, `CRM (FastAPI)`·`외부 망` 처럼 공백·괄호가 있는 값의 인용이 **사라진다**. 이 변경의 범위(손상 2건 차단)를 넘어 무관한 출력 바이트를 바꾼다. 별도 결정으로 남긴다 |
| 예약어 denylist 유지 | 정확성은 같지만 `PLAIN_RE` 를 나중에 완화하면(예: 숫자 시작 허용) 목록이 조용히 부족해진다. 파서 오라클은 판정을 파서에 위임하므로 드리프트가 없다 |
| 오라클을 1.2·1.1 **양쪽**에 물어 `yes`/`no`/`y` 까지 인용 | `%YAML 1.1` 문서를 보호하려는 시도였으나 **거부**. (a) 우리 정본 출력 `position: {x: 1, y: 2}` 가 `{x: 1, "y": 2}` 로 바뀌어 §10.1 이 규정한 형식을 위반한다 — `y` 는 1.1 에서 bool 이다. (b) 그런데 1.1 에서는 **키인 `y` 도** `true` 가 되므로 값만 인용해도 `position` 이 여전히 깨진다. 절반의 안심을 주고 출력만 더럽힌다 |
| 리더를 `{version: "1.2"}` 로 고정 | 실측 결과 `%YAML 1.1` 지시자가 이 옵션보다 **우선**한다(`parseDocument(src, {version:"1.2"})` 도 `k: no` 를 `false` 로 읽고 에러도 없다). 고정이 불가능하다 |

## 결과

- 값 치환 경로 5곳이 두 헬퍼로 수렴(키 있음/없음) — 새 경로를 추가할 때 함정을 다시 만나지 않는다.
- 회귀 가드 20개. 수정을 되돌리면 정확히 이 20개가 실패한다(헛 테스트 아님을 확인).
- 값 치환 경로에서 CRLF 줄 종결자가 보존된다(이전에는 그 줄만 LF 로 바뀌어 EOL 이 섞였다). **삽입·삭제 경로는 여전히 `\n` 하드코딩** 이라 CRLF 문서에서 EOL 이 섞일 수 있다 — 이 ADR 의 범위 밖.
- 블록 컬렉션 값이 키 줄로 올라온다: `layout:\n  mode: row` → `layout: {mode: column, gap: 8}`. 들여쓰기 스타일과 무관하게 유효하고 §10.1 의 "flow 한 줄" 규정에 부합한다.
- plain 인용 기준은 YAML 1.2 core. `yes`/`no`/`on`/`off` 는 인용하지 않는다(과잉 인용 회피).

## 남은 위험

- **손상 검출 방어가 없다.** `parseDocument` 가 `doc.errors` 를 버리므로 앞으로 새로운 손상이 생기면 **또 조용히** 통과한다. `applyOpsToSource` 에 "입력 baseline 대비 신규 YAML 에러 → throw" 가드가 후속 작업으로 남았다. 이 ADR 은 알려진 경로를 닫은 것이고 미지의 경로를 검출하지 못한다.
- **`%YAML 1.1` 문서는 계약 밖.** 1.1 에서는 우리가 쓰는 `{x, y}` 키까지 bool 이 되어 인용으로 보호할 수 없고, 리더 버전 고정도 지시자에 밀린다. 검출해 거부하는 것이 옳은 대응이며 후속 작업으로 남는다.
- **빈 컬렉션에 항목 추가 경로**(`children: []`, `nodes: []`, `edges: []`)는 별개 결함으로 남아 있다 — 두 번째 동명 키를 만들거나 컬럼 0 항목을 붙인다. 값 치환이 아니라 삽입 경로라 이 ADR 범위 밖.
- **앵커/별칭**: 앵커(`&a`)는 값 범위 밖이라 치환 후에도 살아남아 별칭(`*a`) 사이트까지 값이 바뀐다. `core.applyOps` 는 확장된 객체에서 한 곳만 바꾸므로 doc↔source 의미가 갈린다. 1차 수정 이전에는 파싱 에러로 드러났으나 이제 조용히 통과한다.

## Related Documents

- [[01-schema]] — §10.2 직렬화 세부 규칙 (이 결정이 계약으로 반영된 곳)
- [[00-DESIGN]] — P6 UI 편집 = 최소 침습 쓰기
- [[IMPLEMENTATION_STATUS]] — WP2 io
