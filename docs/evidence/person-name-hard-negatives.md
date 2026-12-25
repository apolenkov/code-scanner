# False `person-name` on synthetic hard-negative cases

**Measurement date:** 2026-10-11. **Detector:** `@codescan/detectors` 0.1.0, person-name (FIO) code at SHA `cdfbf0a6e25f17275818cb85a68437b9d0c03729`. **Tools:** gitleaks 8.30.1, Vitest 5.0.3. **Model:** none — the local offline OSS stream was used.

The check runs the real OSS scanner over the synthetic `recall-v1` corpus; it
includes gitleaks and in-process person-name checks. Command:
`GOMAXPROCS=6 CODESCAN_REQUIRE_GITLEAKS=1 pnpm --filter @codescan/e2e exec vitest run src/recall/recall-oss.test.ts --maxWorkers=2`. The test
compares the contract recall, the found positives and false positives against
the baseline; `RECALL_UPDATE` was not set. Raw logs are kept outside the
repository.

## Six `person-name` hits

These are exactly the six synthetic hard-negative values from the corpus, not
results of scanning working files. Values are transliterated here; the corpus
fixtures keep them in Cyrillic.

| Labeled object type | Synthetic value (transliterated) | Rule           |
| ------------------- | -------------------------------- | -------------- |
| Place               | `Krasnaya Ploshchad`             | `NAME_SURNAME` |
| Place               | `Tverskaya Zastava`              | `NAME_SURNAME` |
| Company/vendor      | `Yandex Market`                  | `NAME_SURNAME` |
| Company/vendor      | `Gazprom Neft`                   | `NAME_SURNAME` |
| Street              | `Novy Arbat`                     | `NAME_SURNAME` |
| Street              | `Sadovaya Kudrinskaya`           | `NAME_SURNAME` |

`NAME_SURNAME` looks for two consecutive words starting with an uppercase
Cyrillic letter and containing lowercase letters; the result also passes the
existing stoplist. The match itself carries nothing that tells a person name
apart from a place, company or street name. So these six pairs have the same
surface form as the acceptable two-word person-name variants in the synthetic
positives. For instance, the corpus includes positive "surname and given name"
variants, some spelled with the Cyrillic letter "yo".

The seventh false positive in the aggregated baseline is a
`confidentiality-marker`. That is another rule and another finding kind; it
does not belong to the six `person-name` cases.

## Decision and limits

We keep the general `NAME_SURNAME` rule. It deliberately has low confidence
without a given roster: two words cannot reliably establish that a person is
involved. Dropping all pairs of this shape would also delete the positive
two-word person names from the same corpus. Adding the words from these six
examples to the stoplist would tune the detector to a small set of places,
companies and streets, while the current corpus does not prove such a block
would not catch names. Without a roster or more labeled counterexamples there
is no safe general condition to exclude these values.

The measurement changes no code and no baseline. Fresh runs of one OSS harness
on one source SHA were done before and after documenting. Metrics and case
sets matched; no new FPs and no lost positive cases.

| Fresh OSS run      | Corpus positive labels | OSS TP / FN / FP | OSS recall | Contract recall | `person-name` TP / FN / FP | `person-name` recall / precision | Hard-negative hits | Clean-file FP |
| ------------------ | ---------------------: | ---------------: | ---------: | --------------: | -------------------------: | -------------------------------: | -----------------: | ------------: |
| Before documenting |                   117¹ |      78 / 39 / 7 |     0.6667 |               1 |                 20 / 4 / 6 |                  0.8333 / 0.7692 |             7 / 30 |             0 |
| After documenting  |                   117¹ |      78 / 39 / 7 |     0.6667 |               1 |                 20 / 4 / 6 |                  0.8333 / 0.7692 |             7 / 30 |             0 |

¹ 117 is the whole corpus's positive labels for all streams, not the OSS true
positive count. Both fresh runs passed with gitleaks 8.30.1 required; in each
report OSS gave 78 TP, 39 FN and 7 FP. Contract recall is 1. Each run: 1 test
file and 5 checks passed.

Limitations: the corpus is fully synthetic and does not rate accuracy on real
documents. For these cases the result shows the price of a general regex with
the roster off; it does not prove that any mention of a place or company name
will be found. The positive checks concern the `recall-v1` contract, not
production recall.
