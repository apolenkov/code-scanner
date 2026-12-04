# Laya Stream Implementation Plan

> **Статус: архивный план. Поток `laya` позднее удалён — спека
> `detector-laya` снята, см. [ADR 0009](../../adr/0009-remove-laya-and-triage.md).**
> Поток `laya` был реализован;
> документ сохранён как историческое свидетельство, его чекбоксы и таймлайн
> отражают момент написания. Задача была четвёртым opt-in потоком
> детекции `laya`: локальная языковая модель за HTTP-сайдкаром
> `laya-serve`, классифицирующая файл как содержащий чувствительные данные.
> Поток не входит в корпоративный дефолт `agw,pi` и включается только
> явным `--streams laya`.
>
> Ключевые решения, утверждённые владельцем: сайдкар по настраиваемому
> URL (не встроенный Python); находка уровня файла со спаном самого
> «горячего» чанка; один настраиваемый порог вероятности; поток
> независим от agw/pi/oss; недоступность или неопределённый ответ
> сервиса — ошибка потока, а не «чистый» результат. Hosted Jev как
> классификатор не восстанавливается — laya его локальная замена;
> задача TASK-075 (промпт исправления) не связана и не блокируется.
>
> Данные: по умолчанию весь трафик остаётся на машине
> (`http://127.0.0.1:8000`); токен — только из переменной окружения;
> содержимое файлов не попадает в логи, диагностику и сообщения ошибок;
> нелокальный адрес сайдкара вызывает предупреждение о границе данных.
>
> Итог синтетической оценки (реальный `laya-serve` 0.3.20, корпус
> в локальном каталоге проверки): один общий вопрос `sensitive` пропускал персональные
> данные (p ≈ 0.29); набор из трёх целевых вопросов `credentials`,
> `personal`, `marker` разделяет позитивные (≥ 0.78) и негативные (≤ 0.26)
> короткие файлы — поэтому адаптер шлёт три вопроса на чанк, а вероятность
> чанка — максимум ответов. Порог по умолчанию 0.6. Известное ограничение:
> длинная русская деловая проза даёт «горячие» чанки 0.93–0.99 — ложные
> срабатывания на таких файлах не отделяются порогом и задокументированы
> как свойство opt-in потока; у чекпоинта невалидные температуры —
> вероятности считаются некалиброванными.
>
> Структура плана ниже — на английском (рабочий инженерный документ):
> интерфейсы, контракты и цепочка задач TDD. Требования на русском —
> `openspec/changes/archive/2026-09-25-init-code-scanner/specs/detector-laya/spec.md`.
> 2026-09-26: изменение заархивировано — ссылки на его материалы
> перенаправлены в `openspec/changes/archive/2026-09-25-init-code-scanner/`,
> актуальные требования — `openspec/specs/`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fourth opt-in detector stream `laya` — local file classifier via HTTP `laya-serve` (`POST /v1/systemone`, Jev-shaped `noul` probability), producing file-level `classifier-sensitive` findings.

**Architecture:** New `detectors/src/laya/` module (chunker + HTTP adapter + detector factory) wired like other streams: `DETECTOR_IDS` gains `"laya"`, `wire-detectors.ts` builds it, `preflight.ts` probes `${url}/health`, config gains a `laya` object. Tests are offline via the `fetchImpl` seam (custom-detector pattern).

**Tech Stack:** TypeScript ESM, Vitest, `laya-serve` HTTP sidecar (Python, not a repo dependency — real service only for the AC2 synthetic measurement outside CI).

**Spec:** `openspec/changes/archive/2026-09-25-init-code-scanner/specs/detector-laya/spec.md` (+ deltas in `finding-model`, `cli-contract`, `config.yaml`).

## Global Constraints

- Code English, specs/docs Russian; kebab-case filenames; `import type`; no `any`/non-null assertions; `exactOptionalPropertyTypes`.
- `let` forbidden in `packages/*/src`, `apps/*/src`.
- No file content, request/response bodies, or token values in logs or findings metadata beyond the masked `excerpt`.
- Token only from env `CODE_SCANNER_LAYA_TOKEN` → `Authorization: Bearer`; never in config file.
- Defaults: `url=http://127.0.0.1:8000`, `model="auto"`, `chunkChars=2400`, `timeoutMs=30_000`, `threshold` tuned by AC2 (start 0.5).
- `laya-serve` serves `POST /v1/systemone` `{state, questions:{<name>:{type:"noul",instructions}}, model}` → `{answers:{<name>:{noul:<0..1>}}, model, usage, routing}` — shipped stream sends three questions (`credentials`,`personal`,`marker`) and takes the max `noul`; `GET /health` → `{status,loaded,device}` (no auth). Serve uses the checkpoint default `max_len` (1024 tokens multilingual) — chunkChars must stay conservative.
- Cache key: `streamConfigHash` must include canonical laya settings.
- `pnpm <gate>` commands run from repo root.

## Review Focus

1. Server silently truncates a chunk past the checkpoint `max_len` — `chunkChars` default 2400 chars must stay under 1024 tokens for Cyrillic; test pins that a 2400-char chunk is sent verbatim and longer files split.
2. `p` present but `threshold` exactly equal → boundary is `p >= threshold` (finding), test pins `p == threshold` produces a finding.
3. Response without a `noul` probability for a requested question (wrong shape/missing key) → `error` result, never a silent clean; test pins malformed body → `status:"error"`.
4. File text containing secrets may not appear in diagnostics, logs, or error messages — test asserts the diagnostic message contains no file text.
5. `AbortSignal` fired mid-request → `laya-timeout`/aborted result, no hang; test pins signal abort maps to typed error.

---

### Task 1: Domain — `classifier-sensitive` kind + `laya` detector id

**Files:**

- Modify: `packages/core/src/domain/finding-kind.ts` (FINDING_KINDS, DETECTOR_IDS)
- Modify: `packages/core/src/application/fusion.service.ts` (BASE_SEVERITY)
- Modify: `packages/report/src/remediation.ts` (KIND_LABELS, KIND_STEPS)
- Test: `packages/core/src/domain/finding-kind.test.ts`, `packages/report/src/remediation.test.ts` (if kind enumeration asserted)

**Interfaces:**

- Produces: `FindingKind` now includes `"classifier-sensitive"`; `DetectorId` includes `"laya"`; `KIND_STEPS["classifier-sensitive"]` exists (Record<FindingKind> forces it).

- [ ] **Step 1: Failing tests**

`finding-kind.test.ts` — extend the "lists the four groups plus agw-entity" test to six kinds in spec order including `"classifier-sensitive"`; add: `severityFor("classifier-sensitive","low") === "medium"`, `severityFor("classifier-sensitive","high") === "high"`.

- [ ] **Step 2: Run — expect FAIL** (`pnpm --filter @codescan/core exec vitest run src/domain/finding-kind.test.ts`)

- [ ] **Step 3: Implement**

`finding-kind.ts`: append `"classifier-sensitive"` to `FINDING_KINDS` (after `AGW_ENTITY_KIND`); `"laya"` to `DETECTOR_IDS`.
`fusion.service.ts`: `BASE_SEVERITY` + `"classifier-sensitive": "medium"` (model verdict — mid base; high confidence reaches high).
`remediation.ts`: `KIND_LABELS` + `"classifier-sensitive": "Classifier verdict (laya)"`; `KIND_STEPS` + entry: review the flagged file, confirm whether it contains sensitive data, remove/move real secrets, document false positives.

- [ ] **Step 4: Run — expect PASS** (same vitest filter + `pnpm --filter @codescan/report exec vitest run`)

- [ ] **Step 5: Typecheck ripple** — `pnpm typecheck` to find every `Record<FindingKind>`/switch site needing the new kind; fix compile errors (kind label maps in viewer/dashboard if any).

- [ ] **Step 6: Commit** `feat(domain): add classifier-sensitive kind and laya detector id`

---

### Task 2: Chunker — `laya-chunk.ts`

**Files:**

- Create: `packages/detectors/src/laya/laya-chunk.ts`
- Test: `packages/detectors/src/laya/laya-chunk.test.ts`

**Interfaces:**

- Produces:

```ts
export interface LayaChunk {
  readonly start: number;      // char offset
  readonly end: number;
  readonly startLine: number;  // 1-based, inclusive
  readonly endLine: number;
}
export const chunkText = (
  text: string,
  chunkChars: number,
  overlapRatio: number, // e.g. 0.1
) => readonly LayaChunk[];
```

- [ ] **Step 1: Failing tests** — empty → `[]`; whitespace-only → `[]`; short text → one chunk `{start:0,end:len,startLine:1,endLine:last}`; 30_000 chars @2400 → ≥13 chunks, every char position inside ≥1 chunk, consecutive chunks overlap ≥10% of chunkChars; CRLF file — line numbers count logical lines; text exactly chunkChars → one chunk.

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement** — pure function; stride = `floor(chunkChars * (1 - overlapRatio))`, clamp ≥1; compute line ranges from `\n` offsets (count newlines before start/end, CRLF counts once via `\n` position).

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat(detectors): add laya text chunker`

---

### Task 3: HTTP adapter — `laya.adapter.ts`

**Files:**

- Create: `packages/detectors/src/laya/laya.adapter.ts`, `packages/detectors/src/laya/laya.errors.ts`
- Test: `packages/detectors/src/laya/laya.adapter.test.ts`

**Interfaces:**

- Produces:

```ts
export const LAYA_ERR = {
  timeout: "laya-timeout",
  httpFailed: "laya-http-failed",
  auth: "laya-auth",
  responseMalformed: "laya-response-malformed",
  unexpected: "laya-unexpected",
} as const;
export type LayaFetch = typeof fetch;
export const predictSensitive = (
  input: {
    url: string;
    token?: string;
    model: string;
    state: string;
    timeoutMs: number;
    signal: AbortSignal;
  },
  fetchImpl?: LayaFetch,
) => Promise<number>; // p in [0,1] or throws LayaError
```

Request body: `{state, questions:{credentials|personal|marker:{type:"noul",instructions}}, model}` — `model` omitted when `"auto"`. Parse `max(answers.*.noul)` as finite numbers in [0,1] else `responseMalformed`. HTTP 401/403 → `laya-auth`; other non-2xx → `laya-http-failed`; abort/deadline → `laya-timeout`. `QUESTIONS` = constant instruction strings per key (credentials/secrets, personal identifiers, confidentiality markings).

- [ ] **Step 1: Failing tests** — scripted `fetchImpl`: 200 + `{answers:{credentials:{noul:0.12},personal:{noul:0.87},marker:{noul:0.05}}}` → `0.87` (max over answers); request asserts URL `${url}/v1/systemone`, POST JSON with all three questions, Bearer header only when token; `model:"auto"` → body has no `model` field; `noul` missing/string/>1 or missing question key → `responseMalformed`; 401 → `laya-auth`; 500 → `laya-http-failed`; pre-aborted signal → `laya-timeout`. (Preflight health uses the existing `deps.probeUrl` GET seam — `/health` needs no auth, no dedicated probe here.)

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement** — mirror `custom/http.adapter.ts`: `abortable` deadline pattern, `isRecord` guard, `CustomError`-style `LayaError(code,message)`; no response/request bodies in error messages.

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat(detectors): add laya http adapter`

---

### Task 4: Detector — `laya.detector.ts`

**Files:**

- Create: `packages/detectors/src/laya/laya.detector.ts`, `packages/detectors/src/laya/index.ts`
- Modify: `packages/detectors/src/index.ts` (export)
- Test: `packages/detectors/src/laya/laya.detector.test.ts`

**Interfaces:**

- Consumes: `chunkText` (Task 2), `predictSensitive`/`LayaError` (Task 3), `Detector`/`DetectorInput`/`DetectorResult`/`RawFindingInput` (port).
- Produces:

```ts
export interface LayaDetectorConfig {
  readonly url: string;
  readonly token?: string;
  readonly model: string; // "auto" | checkpoint alias
  readonly threshold: number; // 0..1
  readonly chunkChars: number;
  readonly timeoutMs: number;
}
export const createLayaDetector = (
  config: LayaDetectorConfig,
  deps?: { fetchImpl?: LayaFetch },
) => Detector; // id "laya", version `laya@<model>`
```

scan(): `item.text` empty/whitespace → `{status:"ok",findings:[]}`; else chunk → `predictSensitive` per chunk (sequential — serve serializes anyway) → `maxP`, hot chunk. `maxP >= threshold` → one finding: `kind:"classifier-sensitive"`, `span` = hot chunk line range (omit span if whole file is one chunk? — no: still emit chunk lines; a single-chunk file gets its full line range — keep simple, always emit hot-chunk span), `excerpt` = first ≤200 chars of hot chunk (masked by normalization), `confidence` = `maxP >= 0.9 ? "high" : maxP >= 0.7 ? "medium" : "low"`, `detectorVersion` = `laya@<model>`; plus `diagnostics:[{code:"laya-verdict", message:"p=<maxP toFixed 3>"}]`. `maxP < threshold` → `{status:"ok", findings:[], diagnostics:[laya-verdict p=...]}`. Any `LayaError` → `{status:"error", code}` — never a silent clean.

- [ ] **Step 1: Failing tests** — scripted fetch returning `noul` sequence; assert: finding shape/kind/span/confidence band; `p == threshold` → finding; below → `[]` + diagnostic present; whitespace file → zero fetch calls; multi-chunk max aggregation picks hot chunk span; adapter throw → `{status:"error",code:"laya-*"}`; excerpt ≤200 chars; diagnostic message contains no file text (assert `!message.includes(secretMarker)`).

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement** — `CustomDetector`-style factory returning `{id:"laya",version,scan}`; concurrency unset (defaults apply).

- [ ] **Step 4: Run — expect PASS** (+ `pnpm --filter @codescan/detectors exec vitest run`)

- [ ] **Step 5: Commit** `feat(detectors): add laya classifier stream`

---

### Task 5: Config, wiring, preflight

**Files:**

- Modify: `packages/core/src/application/scan-config.ts` (`ScanFileConfig.laya`, `ResolvedScanConfig.laya`, `LAYA_DEFAULTS`, `StreamHashInput`+canonical hash)
- Modify: `packages/core/src/infrastructure/config-file.adapter.ts` (parse/validate `laya` object)
- Modify: `apps/cli/src/args.ts` (help text `--streams` list)
- Modify: `apps/cli/src/wire-detectors.ts` (`case "laya"`)
- Modify: `apps/cli/src/preflight.ts` (`layaCheck`, `PreflightInput.layaUrl`)
- Modify: `apps/cli/src/scan-command.ts` + `apps/cli/src/ui-streams.ts` (pass `layaUrl`, dashboard stream option if listed statically)
- Tests: `scan-config.test.ts`, `config-file.adapter.test.ts`, `preflight.test.ts`, `wire-detectors.test.ts`

**Interfaces:**

- Produces:

```ts
export interface LayaConfig {
  readonly url: string;
  readonly threshold: number;
  readonly model: string;
  readonly chunkChars: number;
  readonly timeoutMs: number;
}
export const LAYA_DEFAULTS: LayaConfig; // url http://127.0.0.1:8000, threshold 0.5,
// model "auto", chunkChars 2400, timeoutMs 30000
// ScanFileConfig.laya?: Partial<LayaConfig>; ResolvedScanConfig.laya: LayaConfig
```

- [ ] **Step 1: Failing tests** — `resolveScanConfig({},{laya:{threshold:0.8}})` merges over defaults; `streamConfigHash` changes when `laya.threshold` differs; adapter: `laya.threshold:2` / `url:"ftp://x"` / `chunkChars:0` → exit-2 validation naming key; `wire-detectors` `streams:["laya"]` builds `id:"laya"` detector reading `CODE_SCANNER_LAYA_TOKEN` from env only; preflight: `streams:["laya"]` + probe fail → issue naming `laya`.

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement** — mirror `fioTaskTimeoutMs`/custom patterns; canonical laya in hash as `{url,threshold,model,chunkChars,timeoutMs}` fixed order; validation mirrors existing key-range errors.

- [ ] **Step 4: Run — expect PASS** + `pnpm typecheck && pnpm lint`

- [ ] **Step 5: Commit** `feat(cli): wire laya stream through config, preflight, detectors`

---

### Task 6: E2E offline coverage

**Files:**

- Modify: `packages/e2e/src/scan.e2e.test.ts` (or sibling) — add a `laya` scripted-fetch scenario to the corpus run
- Modify: `packages/e2e` corpus helper if detector wiring is centralized

- [ ] **Step 1: Check the e2e seam** — read how e2e injects detectors (`packages/e2e/src/`); if it builds real detectors, add a `fetchImpl` scripted `laya` stream returning a fixed `noul` above threshold on one fixture file.

- [ ] **Step 2: Failing test** — scan with `streams:["oss","laya"]` (offline streams only): findings include `classifier-sensitive` on the seeded file, absent when scripted `noul` below threshold.

- [ ] **Step 3: Implement + PASS** — `pnpm --filter @codescan/e2e exec vitest run`

- [ ] **Step 4: Commit** `test(e2e): cover laya stream with scripted verdict`

---

### Task 7: Docs + gates

**Files:**

- Modify: `docs/architecture.md` (streams section — fourth stream, sidecar contract, data boundary)
- Modify: `ONBOARDING.md` (deployment: `pip install laya[serve]` or docker compose; env vars; config example)
- Modify: `AGENTS.md` (streams mention)

- [ ] **Step 1: Write docs** — deployment snippet: `pip install "laya[serve]" && laya-serve` (needs Python ≥3.10, ~8 GB RAM, checkpoints download once); `code-scanner.config.json` `laya` block example; corporate URL note (explicit config + `CODE_SCANNER_LAYA_TOKEN`).

- [ ] **Step 2: Full gates** — `pnpm lint && pnpm typecheck && pnpm test && pnpm spec:check && pnpm repo:lint && pnpm build && pnpm format:check`

- [ ] **Step 3: Commit** `docs: document laya stream deployment and contract`

---

### Task 8 (out-of-CI, AC2): Synthetic comparison

- Install `laya[serve]` locally; corpus = e2e generator output + long Russian files; measure FN/FP/latency across threshold sweep; pick `threshold` default; record in backlog TASK-102 notes + ONBOARDING tuning note. Run before PR merge — may adjust `LAYA_DEFAULTS.threshold` and confidence bands.
