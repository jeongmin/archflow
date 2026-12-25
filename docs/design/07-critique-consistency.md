## Cross-review of the 6 archflow design sections: contradictions and interface mismatches between sections

### A. Source-of-truth format contract (most urgent: the common premise of every section)

1. **[schema vs arch vs ai] File extension mismatch**: schema and ux use `*.arch.yaml`, arch and export use `*.af.yaml`, ai mixes `arch.yaml` in the body, `*.arch.yaml` in the contract document and CLI examples. → Unify on `.arch.yaml` (schema is the source of truth) and fix the fixture names in arch §1 and export §9.5 together.

2. **[schema vs ai] The version key itself differs**: schema/arch use `version: 1`, ai uses the top-level key `archflow: 1`. Parsers will reject each other's documents with E101/AF002. → Unify on `version: 1` and fix ai §1.2.

3. **[schema vs boxmodel vs arch vs ai] 4 ID patterns**: schema `^[A-Za-z][A-Za-z0-9_-]{0,63}$` (uppercase allowed, kebab recommended), boxmodel `^[a-z0-9][a-z0-9_-]*$` (may start with a digit), arch `^[a-z][a-z0-9_-]*$`, ai `^[a-z][a-z0-9_]*$` (no hyphens, snake). The same document passes or is rejected depending on the validator, and schema's "kebab-case = icon file name" rule collides head on with ai's snake rule. → Settle on one pattern (recommended: arch's `^[a-z][a-z0-9_-]*$`) and sync the 4 documents.

4. **[schema vs ai] EdgeString grammar conflict + YAML parsing contradiction**: the arrow sets differ, schema `-> <-> --` vs ai `-> <- <->`, and bidirectional normalization also comes in 3 forms: schema `arrowStart=arrow` / boxmodel `dir: both` / ai `bidirectional: true`. More fundamentally, the unquoted `- a -> b : kind` in both examples is parsed by YAML as **a map, not a string**, so ai §7.1's premise of "type distinguished by string/map" breaks on its own example. → Unify arrows and normalization fields on schema §4.2, and spell out as a parser contract either "quotes required" or "a single-key map is also accepted as DSL" for the DSL notation.

5. **[schema vs ai] Whether a default kind exists**: schema/arch have a built-in `default` kind, so kind can be omitted (the basis of the 5-line minimum document principle), while ai makes omitting kind without a declared `defaults.edgeKind` an AF1003 error. Under the ai rule, the minimal example in schema §7.1 fails validation. → Adopt the built-in `default` and fix ai §7.1.

6. **[schema vs ai] sublabel vs sub, location of direction**: field name `sublabel` (schema/arch) vs `sub` (ai), ELK direction `defaults.layout.direction` (schema) vs `meta.direction` (ai). → Unify on schema.

7. **[schema vs arch vs export] Different icon resolution models**: schema is file-path based (`base`+`aliases`+`autoById` → `{base}/{id}.svg`), arch and export use a pack registry (`aws/rds`, pack.json, `allowRecolor`). The two models are incompatible in resolution order, validation (W301 vs placeholder) and license handling. → Unify on the pack registry and rewrite schema §6.3 (autoById can be redefined as a `generic/{id}` lookup).

### B. Coordinate system and box model

8. **[schema vs boxmodel] Conflicting child coordinate origin**: schema §2 says "relative to the parent's top left, padding does not move the origin" (border-box), while boxmodel §8/I3 says "child position is always relative to the content-box (excluding header+padding)" and presents this as the structural fix for header overlap. The same YAML renders in different places under the two specs. → Adopt boxmodel's content-box (the S8-A resolution is the basis) and reconcile schema §2 and the RF adapter F2 conversion rule.

9. **[schema vs boxmodel] Handling position on children of an auto container**: schema and ai say "ignore + W303/AF1201 warning", boxmodel says "forbidden at the JSON Schema level (error)". Validator implementations will diverge. → Settle on one. For tolerance of agent-generated documents, warning+ignore (the schema option) is recommended, relaxing boxmodel §6-1 and I2.

10. **[schema vs boxmodel] Ancestor↔descendant edges**: schema W306, arch AF015 and ai AF1202 are all warnings, but boxmodel I9 alone "forbids with a lint **error**", and the intersection computation in boxmodel §3 (Liang–Barsky) eliminates the containment case on the premise of this ban. Leaving it a warning creates an undefined case in boxmodel routing. → Unify on error, or if keeping the warning, add an intersection fallback for containing rects to the routing spec.

11. **[schema vs boxmodel] Document `z` field vs adapter owning zIndex entirely**: schema puts a `z` field on nodes, while boxmodel §5 says "zIndex is entirely owned by the adapter formula (depth×10…)". There is no path for `z` to affect rendering. → Delete the `z` field, or state its semantics as "used only as a tiebreak between siblings of the same depth".

### C. View, collapse and state models

12. **[schema vs arch vs boxmodel vs export] A four-way split in View schema field names**: selector: `match` (schema) / `include` (arch) / `filter` (boxmodel) / inline `kinds:`, `tags:` (ai example). Handling of non-focused elements: `others` (schema) / `mode` (arch) / `dimmedMode` (export). There are 4 contracts for one concept, so implementing them as written yields mutually incompatible documents. → Settle schema §5 as the single source of truth and realign arch `ViewDef` and export `ViewState` types.

13. **[schema vs arch/boxmodel vs ux] 3 semantics of `focus`**: schema has `focus: normal|highlight` (a highlight style flag), arch/boxmodel have `focus: NodeId[]` (a node list → dim the rest), the focus mode of ux §5.3 is a **session-only N-hop feature** (not saved in the doc), and export `ViewState.focus` is a single node string. → Separating the names is recommended: `highlight` for the highlight flag of doc views, `focus` for the session N-hop feature (not saved in the doc), and the export parameter passes the nodeIds computed by ux as `scope`.

14. **[boxmodel vs schema/arch/ux] Whether the `collapsed` field survives**: schema §3.1, arch NodeDef and the ux inspector ("collapse default toggle") keep the node's `collapsed` as a document property, boxmodel conclusion A says "remove it from the node, move it to view/session", and ai §9 says "open (session recommended)". → Make the ux §5.2 compromise (document = default, session = override, written to the doc only on explicit save) normative and update the corresponding conclusions in boxmodel and ai.

15. **[schema vs ai] Violating the `id: all` reservation**: schema reserves view `all` (implicitly exists, may not be defined), yet the ai §1.2 example explicitly defines `- {id: all, label: All}`. It is an error (E205 family) under the schema validator. → Remove it from the ai example.

16. **[schema vs ux] Ownership of dim/hide**: in schema, per-view `others: dim|hide`+`dimOpacity` are document properties, while in ux a **global toggle** in the top bar decides how inactive elements are handled ("matching the view's kinds/tags… the rest follow the global mode"). Who wins when the view says `others: hide` and the global is `Dim` is undefined. → Spell out the priority as "view field = default, global toggle = session override (non-dirty)".

### D. Edge editing and interaction

17. **[ux vs arch] Conflict over the v1 scope of waypoints**: ux §8.3 specifies a complete waypoint editing UX for v1, down to ghost handles, orthogonal constraints and automatic merging, and schema also defines `waypoints` as a first-class field, yet arch `EdgeDef.route.waypoints` is "**v1: stored and passed through only, computation not supported**" and the routing package has no waypoint path computation API. → Decide the v1 scope: add waypoint routing to routing, or move ux §8.3 and the inspector waypoints section to Phase 2. The field location, `waypoints` (schema) vs `route.waypoints` (arch), also needs unifying.

18. **[boxmodel vs ux] Conflicting double-click semantics**: boxmodel §5 says "double-click on the header = collapse toggle (the most frequent action)", ux §5.2 says "plain double-click is assigned to context entry and not used for collapse (chevron/Mod+./Alt+double-click)". → Adopt ux (context entry is the Figma convention) and fix boxmodel §5-3.

19. **[boxmodel vs ux] Triple conflict on the Alt key**: Alt during a drag is "suppress reparent" in boxmodel, "temporarily disable snap" in ux §4.1, and "Alt+drag = duplicate drag" in ux §9.1. Three actions are assigned to the same gesture. → Reassign the keymap (for example Alt=duplicate, Ctrl=disable snap, Shift, or highlighting the drop candidate+Esc = suppress reparent) and then sync the two documents.

20. **[schema vs arch] Edge field contract omissions**: schema's `fromSide/toSide`, `routing`, `style` override and explicit `id` rule (`{from}->{to}~{n}`) are missing from arch `EdgeDef`, and arch's automatic EdgeId rule differs: `${from}--${kind}--${to}#${n}`. undo and references for the same document go out of step. → Align arch types.ts with schema §4.1 and settle on one EdgeId derivation rule.

### E. Architecture and pipeline contracts

21. **[schema vs arch vs ai vs export] 4 lineages of intermediate representation (IR)**: `NormalizedModel` (schema §8.1) / `ResolvedModel`+`RenderFrame` (arch) / `NormalDoc`+`LayoutedDoc` (ai) / `Scene IR` (export). The roles overlap while shape, name and owning package all differ, and export's Scene (all styles and text wrapping fixed) is structured differently from arch's RenderFrame (a combination of model+rects+paths). → Recommended: settle on a single lineage, `ResolvedModel(core) → LayoutResult(layout) → Scene(scene/compile)`, absorb RenderFrame, NormalizedModel and LayoutedDoc into these 3 stages and replace the terms in each document.

22. **[arch vs ai vs export] 3 package breakdowns**: arch has an 8-package monorepo (io separate, react/export separate), ai has 5 packages (parse+layout merged in core, a single app), export has a single `src/core|render|export` tree. The parallel work boundaries of the WPs (arch §6), tracks (ai §9) and workstreams (export §2) assume different file ownership. → Settle arch §1 as the source of truth and map the module boundaries of ai and export onto arch packages (for example, export's `core/scene` → a new `@archflow/scene` or folded into layout).

23. **[export vs arch] `@xyflow/system` dependency violation**: export D2 is the key decision that core/route imports `getSmoothStepPath` from `@xyflow/system` to guarantee "a path identical to RF character for character", yet the arch §2 dependency table allows routing no external dependency other than core (a CI failure). → Add routing→`@xyflow/system` to the arch dependency table, or drop export D2 and guarantee it only with the parity test (§9.4). The former is recommended.

24. **[arch vs export] Conflicting contents of the standalone HTML embed**: arch §1.7/§8 embeds the **YAML source** + the viewer depends on `io (parse only)` (including the YAML parser), while export §4.3 embeds **Document JSON** + "no YAML parser" is the premise of the 120KB bundle budget. → Adopt JSON embedding (the export option) + also include the YAML source for re-extraction in a comment or `<script type=text/plain>`, and remove io from the arch viewer's dependencies.

25. **[arch vs ux] Conflicting autosave default**: the arch §3.2 commandBus autosaves with a 500ms debounce after every dispatch (`saveScheduler.requestSave()`), while ux §7.2 says "autosave off by default, explicit save with Mod+S". → Adopt ux (the P4 trust principle) and put arch's saveScheduler behind a setting gate.

26. **[arch vs ux/ai] 3 merge strategies for dirty conflicts**: arch §3.3 says "try an op rebase automatically", ux §2.3 says "no auto merge, choose one side as a whole (v1), chunk merge in Phase 2", ai §5.4 says "structure=disk/coordinates=UI, a 'Merge positions only' dialog". → v1 adopts choosing one side (ux) + ai's "Merge positions only" as the only semi-automatic option, and demotes arch's op rebase to Phase 2.

27. **[schema vs arch vs ai] Diagnostic codes, path and exit codes split three ways**: the code schemes E2xx/W3xx (schema) vs AF001~ (arch) vs AF1xxx (ai) give different codes to the same violation (missing reference: E201/AF012/AF1002), `Diagnostic.path` also comes in 3 forms (YAML path string / `(string|number)[]` / JSON Pointer), and the CLI exit codes of schema (1=warnings only, 2=error) and ai (1=error, 2=strict warning) are **the exact opposite**. The contract of the agent self-correction loop differs per document. → Settle on a single code catalog + path as a JSON Pointer array + exit codes per the ai option (error=1, conventional).

28. **[arch vs ai] The "fixed constant" ELK option sets differ**: both say they hard-code options as constants for determinism, yet arch specifies `forceNodeModelOrder=true` and `randomSeed=1`, while ai specifies `semiInteractive=true`, `BRANDES_KOEPF` and the INTERACTIVE family (partial pin mode). The handling of partial pinning also differs (schema "ELK interactive pinning" vs ai "semi-interactive + forced overwrite with originals"). → Settle 2 option sets, one for full placement and one for partial pinning, as a single constant table, written once in the layout package spec.

29. **[ux vs arch/ai] File watch polling interval**: ux 1.5s vs arch and ai 700ms. It looks minor but ties directly to the pass criterion of E2E 3 ("reflected on the canvas within 700ms"). → Unify on 700ms (configurable).

30. **[schema vs ux] Collapsed card size**: schema `defaultSize {140, 84}` vs ux "leaf card size (default 160×84)". Golden tests are pixel-level, so this blows up as a mismatch in measurements. → Settle on one value.
