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
summary: 빈 시퀀스(`children: []`)에 항목을 추가할 때 키를 새로 쓰거나 값 뒤에 이어붙이지 않고, 값 자체를 블록 시퀀스로 치환한다. 빈 시퀀스를 "키 없음"으로 취급하던 것이 중복 키·컬럼 0 항목의 원인
---

# ADR 0003 — 빈 시퀀스에 항목 삽입

## 결정

`map[key]` 가 **빈 시퀀스이거나 null** 인 상태에 항목을 추가할 때는, 키를 새로 쓰거나 값 뒤에 이어붙이지 않고 **값 자체를 치환**한다. 판정은 `isEmptySeqPair(pair)`, 편집은 `fillEmptySeqEdit(src, map, pair, items, blockItem)` 단일 헬퍼가 담당한다.

**소유 맵의 스타일을 따른다** — 블록 맵이면 블록 시퀀스로, flow 맵이면 인라인으로:

```yaml
# 블록 부모
children: []                    →  children:
                                     - id: leaf
# flow 부모 (블록 시퀀스를 넣으면 BLOCK_IN_FLOW)
- {id: grp, children: []}       →  - {id: grp, children: [{id: leaf}]}
```

키 줄의 나머지(앵커 `&a`, 태그, 줄끝 주석)는 키 줄에 되돌려 붙이고, 줄 종결자는 CRLF 를 보존한다.

## 맥락

삽입 경로 4곳(`addNode` 최상위·부모 children, `addEdge`, `upsertView`)이 모두 `YAML.isSeq(seq) && seq.items.length > 0` 을 조건으로 삼고, 그 밖의 경우를 **"키가 없다"** 로 처리했다. 빈 시퀀스는 두 조건 사이에 끼어 있어서 재현으로 확인한 결과 전부 깨졌다:

| 입력 | op | 결과 |
|------|----|------|
| `children: []` | `node.add` | `children:` 키가 **두 번** → `DUPLICATE_KEY` |
| `children:` (값 없음) | `node.add` | 같음 |
| `nodes: []` | `node.add` | 항목이 **컬럼 0** 에 놓임 → `MULTILINE_IMPLICIT_KEY` |
| `edges: []` | `edge.add` | `edges:` 키가 두 번 → `DUPLICATE_KEY` |
| `views: []` | `view.upsert` | 항목이 컬럼 0 |

`DUPLICATE_KEY` 는 YAML 경고 수준이라 `toJS()` 가 조용히 한쪽을 골라 **진단 0건으로 데이터가 사라진다**.

근본 원인은 "들여쓰기를 어디서 얻는가" 다. `seqItemIndent` 는 첫 형제 항목의 열에서 들여쓰기를 유도하는데, 빈 시퀀스에는 형제가 없어 0 을 반환한다. 그래서 빈 시퀀스는 append 로 다룰 수 없고, 키 열에서 들여쓰기를 계산하는 별도 편집이 필요하다.

> [!note] 왜 지금 고쳤는가
> 노드 인스펙터가 `node.add`(팔레트에서 노드 추가)를 쓰기 시작하면 바로 밟는 자리다. 빈 컨테이너를 만들고 첫 자식을 넣는 흐름이 정확히 이 경로다.

## 대안과 거부 이유

| 대안 | 거부 이유 |
|------|-----------|
| `insertSeqItem` 안에서 빈 시퀀스를 처리 | 그 함수는 `seq` 만 받아 부모 pair 를 모른다. 키 열·콜론 위치를 알 수 없어 들여쓰기를 계산할 수 없다. 시그니처를 pair 로 바꾸면 호출부가 어차피 전부 바뀐다 |
| 빈 시퀀스를 만나면 먼저 `[]` 를 지우고 키를 새로 쓰는 2단 편집 | 편집 2개가 겹쳐 `applyEdits` 의 "겹치지 않는 편집" 전제를 깨고, 중간 상태가 유효하지 않다 |
| `key: [item]` 처럼 flow 로 채우기 | §10.1 이 노드·엣지 항목은 block 스타일 append 로 규정한다. 첫 항목만 flow 가 되면 두 번째 항목 추가 때 다시 블록으로 바꿔야 한다 |
| 빈 시퀀스를 `validate` 에서 금지 | 빈 `children: []` 은 스키마상 유효하고 사람이 쓸 수 있는 표현이다. 쓰기 쪽 결함을 읽기 쪽 제약으로 옮기는 것 |

> [!warning] 1차 수정은 flow 맵 부모를 놓쳤다 — 적대적 리뷰가 실제 픽스처로 잡아냈다
> 블록 부모만 처리하고 `fixtures/minimal.arch.yaml`(노드 **8개 전부** `- {id: web, label: Web App}` 형태의 flow 맵)을 확인하지 않았다. 그 픽스처에 `node.add` 하면 flow 맵 뒤에 블록 `children:` 키가 붙어 `MISSING_CHAR` + `E101` 로 깨졌고, `editorStore` 는 doc 을 `core.applyOps` 로 따로 갱신하므로 **UI 에 아무 신호도 없이** `save()` 가 무효 소스를 디스크에 썼다. 테스트도 블록 스타일 부모만 검증해 구멍을 초록으로 가렸다 — [[0001-yaml-source-patch-value-replacement]] 에서 겪은 것과 **같은 실패 양식**(리포에 실제로 존재하는 표기를 테스트가 대표하지 못함)이다.

## 결과

- 회귀 가드 12개 — 빈 시퀀스 4종 + 값 없는 키 + flow 맵 부모 3종(`children: []` / children 키 없음 / 실제 minimal 픽스처) + 줄끝 주석 + 앵커 + CRLF + 비-시퀀스 값 거부. 비어있지 않은 시퀀스 삽입은 바이트 동일성으로 고정.
- `addChildrenKey` 의 역할이 좁아졌다 — **블록 부모에 children 키가 아예 없을 때만** 호출된다.
- `children` 값이 시퀀스가 아니면 생 `TypeError` 대신 `SourcePatchError` 로 실패한다. 1차 수정에서 `as YAML.YAMLSeq` 캐스트로 기존 `isSeq` 가드를 잃었던 것을 되돌렸다.
- 앵커가 보존되면서 진단이 **정확해졌다**: `children: &c []` 에 자식을 넣고 다른 노드가 `*c` 로 별칭하면, 두 부모가 같은 리스트를 공유하는 게 그 문서의 실제 의미이므로 `E202`(id 중복)가 옳은 결과다. 1차 수정 전에는 앵커가 삭제되어 "Unresolved alias" 로 깨졌다.

## 남은 위험

- **제거 쪽은 대칭이 아니다**: 최상위 컬렉션의 마지막 항목을 지우면 `edges:`(null)만 남아 `E104`("기대: array")가 된다. `children` 만 `[]` 로 치환하는 특례가 있다. 삽입 쪽만 고쳤으므로 그 상태를 *만드는* 경로는 여전히 재로드 불가 파일을 쓴다.
- **비어 있지 않은 flow 시퀀스**(`nodes: [{id: a}, {id: b}]`)는 삽입·제거 모두 미지원이다 — 제거는 줄 전체를 지워 컬렉션을 통째로 날린다. 빈 flow 시퀀스만 이 ADR 이 다룬다.
- ~~빈 **맵**(`node: {}`, `kinds: {}`)에 키를 추가하는 경로는 검증하지 않았다.~~ → **검증 완료(2026-08-01, 결함 없음)**. 빈 시퀀스의 실패 양식(형제가 없어 `seqItemIndent` 가 0 을 반환)이 맵에는 성립하지 않는다 — 중첩 맵에 키를 삽입하는 op 자체가 없고(`NodeField`/`EdgeField` 가 평면이라 `node.set style` 은 맵 **값을 통째로** 치환한다), 빈 flow 맵 치환은 정상이다. `valuestyle.test.ts` 가 `style: {}`·`layout: {}`·값 없는 키·줄끝 주석·여러 줄 표기를 덮는다. 함께: `setMapField` 의 "빈 block 맵" 분기는 **도달 불가**여서(YAML 은 빈 block 맵을 표기할 수 없다 — `{}` 는 늘 flow 다) 지웠다.
- 블록 항목 본문의 내부 줄바꿈은 여전히 LF 고정이다(`serializeSeqItem`). 키 줄만 CRLF 를 보존한다.

## Related Documents

- [[0001-yaml-source-patch-value-replacement]] — 값 치환 경로의 대응 결정(같은 파일, 같은 성격의 함정)
- [[01-schema]] — §10.2 직렬화 세부 규칙
- [[IMPLEMENTATION_STATUS]] — io 남은 위험 목록
