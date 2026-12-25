<!-- review-core:start -->

# Review rules

Take the review rules from the main branch. Mark earlier problems `Pre-existing`.
The label means the problem was already on the base, before the change.

An independent reviewer checks the change: they see the requirements, the diff and
the check results. The reviewer only lists remarks; the author fixes them. A re-review
covers the diff since the last checked version.
No more than three review rounds. After the third failed attempt to fix a remark,
stop and ask the owner.

For `blocker` and `major`, report only what happens in normal use or a normal edit.
Deliberately defeating your own tests (`if (false)` around a line, code broken on
purpose) is not a remark. You may mention it in one line for information.

In each remark state the level (`blocker`, `major`, `minor` or `nit`), the `file:line`,
what is wrong and what it leads to. Give proof marked "run" or "reasoning". End with a verdict.

<!-- project-checks -->

## Project checks

From the root run `pnpm install --frozen-lockfile`. For a changed package run its
tests. At acceptance check `pnpm format`, `pnpm lint`, `pnpm ls-lint`, `pnpm spell`,
`pnpm typecheck`, `pnpm spec:check`, `pnpm repo:lint`, `pnpm build` and `pnpm test`.
The full set before merging is `pnpm check:full`; the push set when a branch is
uploaded is defined in lefthook.yml and tools/checks/check-push.ts.
