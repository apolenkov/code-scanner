# dashboard-history-mask Specification

## Purpose

This spec covers showing the value in the "Found" line through the excerpt mask:
the width of the visible mask edges and refusing to search for the value when the
mask has no edges. Split out of `dashboard-history-context`; the shared rules for
this area live there.

## Requirements

### Requirement: Derive the mask edge width from the excerpt

The client-side search for the value window (the "States of the Found line and the context window" requirement) MUST derive the visible edge width from the excerpt itself, not from a constant: the mask `x…y [N]` carries one character per edge, `xy…zw [N]` carries two, counted in code points. The other rules stay as before: exactly one match in the span lines, and values of up to 8 characters stay fully hidden.

#### Scenario: One-character edge

- GIVEN a finding with the mask `a…i [9]` and a loaded window where the finding line
  contains exactly one run of 9 code points starting with `a` and ending with `i`
- WHEN the window is loaded
- THEN the "Found" line shows the value itself, as it does with two-character edges.

### Requirement: A mask without edges does not search for the value

A mask without edges (`… [N]`, width 0 under `--mask-edge`) MUST NOT yield a value match: empty edges would match any run of the same length in the line. For such a mask the "Found" line MUST keep the mask and MUST NOT show the value.

#### Scenario: A mask without edges does not search for the value

- GIVEN a finding with the mask `… [24]` and a loaded window where the finding line
  contains 24 code points
- WHEN the window is loaded
- THEN the "Found" line keeps the mask and the value does not appear in it.
