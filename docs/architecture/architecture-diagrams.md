# code-scanner architecture diagrams

Part of the [architecture](architecture.md). The words "below" about layers
and extensions refer to [layers and extension](layers-and-extension.md).

## Architecture diagrams

Below: the system context, execution boundaries, core components, process
placement and the scan flow. Package names match the source code.

### Level 1 — system context

[Context diagram in PNG](../images/architecture.png).

```mermaid
flowchart LR
    operator["Operator"] --> scanner
    subgraph machine["Operator's computer"]
        repo[("Git repository")] --> scanner["code-scanner"]
        scanner -->|"oss"| oss["Gitleaks and person names"]
        scanner --> catalog[("Findings catalog")]
        scanner -->|"custom: command"| customCmd["User command"]
        scanner -->|"pi: text"| pi["Local pi process"]
        scanner -->|"agw"| agwClient["HTTP client"]
        scanner -->|"custom: HTTP"| customClient["custom: HTTP client"]
    end
    pi -->|"Text"| piModel["Configured Pi model"]
    agwClient -->|"Text"| agwApi["Anonymization gateway"]
    customClient -.->|"Text"| customHttp["User HTTP service"]
```

The `pi` stream runs only in `full` mode (the `detector-pi-agent` spec): it
runs after the first stage, where all groups are handled by the selected
streams except `pi`, including user detectors. The model reads each eligible
group within the limits, sees the raw text, and adds its own findings. The
first stage's findings stay in the scanner. Paths excluded at the read stage
(binary, larger than `maxFileBytes`, unrecognized encoding, symlinks and
other files cut off before the detectors) never enter selection: in the
report and history they get `technical-skip` with reason `file-excluded` and
do not count in the `pi` counters. There is no separate model re-check of
findings (no "judge").

### Level 2 — execution boundaries and storage

```mermaid
flowchart LR
    cli["CLI scan"] --> runScan["runScan"]
    runScan --> norm["normalizeAll"]
    norm --> fuse["fuseFindings"]
    fuse --> writer["report-writer"]
    writer --> fdb["findings.db"]
    writer --> html["index.html"]
    runScan --> hdb["history.db"]
    uicmd["CLI ui"] --> hdb
    uicmd -->|"API and SSE"| dash["Dashboard"]
    servecmd["CLI serve"] --> html
    hdb -->|"Export"| writer
```

`apps/cli` assembles the configuration, runs preflight checks and wires
`@codescan/core`, `@codescan/detectors`, `@codescan/history` and
`@codescan/report` as modules of one Node.js process. The `agw`, `oss`,
`pi` streams are `Detector` adapters; person-name checks usually run in worker
threads inside this process. `serve` and `ui` are CLI modes with an HTTP
server on `127.0.0.1`. The dashboard gets static files, the JSON API and
progress events from one local address. The report module embeds the data and
the built viewer into the single-file `index.html`. Child processes and
network services are shown at level 4.

`findings.db` inside the report directory and `~/.code-scanner/history.db` are
different databases with different lifetimes. The first travels with the
report; the second collects scans across runs and serves the dashboard. The
central database and its directory are created with `0600` and `0700`
permissions. Under `--reveal` the central DB keeps finding metadata without
the source excerpt; the report itself stays sensitive.

### Level 3 — scanning components in core/application

```mermaid
flowchart TD
    cli["apps/cli"] --> orchestrator
    subgraph application["core/application modules"]
        orchestrator["scan-orchestrator: runScan"] --> phases["scan-two-phase"]
        phases -->|"Stage 1: without pi"| dispatch["scan-dispatch"]
        phases -->|"After stage 1"| selection["scan-two-phase: Pi selection"]
        selection -->|"Stage 2: pi"| dispatch
        dispatch --> pack["scan-pack-plan / scan-pack"]
        dispatch --> pipeline["scan-pipeline: scanGroup"]
        pack -->|"Normalized AGW batch results"| pipeline
        masking["normalizeAll: masking"] --> cache["Cache of normalized findings"]
        masking --> aggregation["scan-aggregation: groups"]
        aggregation -->|"After both stages"| fusion["fuseFindings"]
        fusion --> verdicts["Verdicts and coverage"]
        progress["Progress and stop"] --> orchestrator
    end
    pipeline -->|"Detector port: unmasked findings"| masking
    pack -->|"scanBatch through the Detector port"| masking
    verdicts -->|"ScanOutcome"| cliResult["apps/cli: outcome"]
    cliResult --> report["report module"]
```

`scan-orchestrator` takes the file list, reads the files and groups them by
hash. `scan-two-phase` waits for the results of the selected streams except
`pi`, then calls Pi selection: all eligible groups are selected.
`scan-dispatch` bounds the number of admitted groups, writes results through
the group-completion handler and incrementally saves new cache entries every
100 completed groups. Results of successful post-pass retries are also
flushed before the run returns; a failed final write yields a safe
`cache-flush-failed`. `scan-pack-plan` and `scan-pack` pack small groups for
one AGW request: the batch itself calls `scanBatch` and normalizes the result,
and `scan-pipeline` takes the finished result without re-masking; for the
other streams `scan-pipeline` uses per-stream semaphores. Normalization
assigns the finding's ID, severity and provenance. By default it masks the
excerpt before writing to the cache and history and before merging.
`--reveal` keeps open excerpts in the report directory and disables the cache;
the central history receives metadata only.

### Level 4 — where processes run

```mermaid
flowchart TB
    subgraph scannerProcess["Local Node.js process"]
        cli["code-scanner"]
        agw["agw: HTTP client"]
        fio["oss: person-name threads"]
        customHttp["custom: HTTP client"]
        cli --> customHttp
        cli --> agw
        cli --> fio
    end
    children["Gitleaks, pi and user commands<br/>Local child processes"]
    subgraph network["Network"]
        agwApi["AGW: remote API"]
        piModel["Gateway: remote model"]
        customService["User HTTP service"]
    end
    cli --> children
    agw -->|"HTTPS"| agwApi
    children -->|"pi: HTTPS"| piModel
    customHttp -->|"HTTP / HTTPS: POST"| customService
```

The chosen checks receive the raw text of the groups that skips, limits or
result reuse did not intercept. Gitleaks runs once over a private copy of the
tracked files: decoded text is written in UTF-8, skipped files are copied as
original bytes. Findings are then attributed to specific files.

The local `pi` process calls the provider and model from the `pi` section of
the trusted `--config` (there are no defaults); the address is set in
`packages/detectors/pi-profile/models.json`. Version pinning comes from
operator pins in the trusted `--config` or from `pi.pinFromEndpoint` (two
endpoint probes at the start of the run and a confirming one at the end;
details — ADR 0023). A weight swap inside the same build is not caught by the
cache; the safety net is a full scan with `--no-cache`, and preflight warns if
it is older than 35 days. The date updates only after `completed`; a stopped
run keeps its old mark. Scans from `ui` with this key run without pins.
AGW and the Pi model receive raw text when their check runs. The Pi model
additionally receives the configured internal-domain list (seed,
`--domains-file`, `NO_PROXY`) as one line before the first file marker:
without it the model cannot recognize another installation's domains. The
list is normalized, values that are not domain-name shaped are dropped, the
cap is 50 domains. The list goes through the same gateway as the file
contents. By default the scanner masks raw-text excerpts in findings after
the check, before merging and saving. Network responses go back to local
clients; then the scanner process normalizes findings and merges matches.
Storage and the local web UI are shown at level 2. User commands and HTTP
detectors are a separate extension, described below.

### Scan flow

```mermaid
flowchart TD
    start["Launch"] --> discover["List of tracked files"]
    discover --> read["Read and group by hash"]
    read --> stage1["Stage 1: streams except pi"]
    stage1 --> agw["agw"]
    stage1 --> oss["oss"]
    stage1 -.-> custom["custom detectors"]
    agw --> mask1["Finding normalization"]
    oss --> mask1
    custom --> mask1
    mask1 --> ready["Stage 1 done"]
    stage1 -->|"No selected streams"| ready
    ready --> pisel{"pi selected"}
    pisel -->|"No"| results["Result collection"]
    pisel -->|"Yes"| piscan["Stage 2: pi"]
    piscan --> mask2["Normalization of pi findings"]
    mask2 --> results
    results --> fuse["Merge matches"]
    fuse --> verdict["Verdicts and coverage"]
    verdict --> save["History and report"]
    save --> done["Report ready"]
```

How the levels map to the implementation: the component boundaries mirror the
layer table below and the enforced ESLint boundaries; the `Detector` port is
the single inbound contract for every stream, including config-defined custom
ones. Caveat: the core also knows the built-in streams (`agw`, `pi`, `oss`)
(see "How to add a check").
