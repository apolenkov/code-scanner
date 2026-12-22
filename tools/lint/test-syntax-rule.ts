import type { Rule } from "eslint";

import { testSyntaxRules } from "../../standards/test-syntax.ts";

// Banned test patterns: the shared list of standards/test-syntax.ts (only, todo, silent or
// unconditional skips, tests registered under if or a ternary) plus a walk over vitest chains of
// any depth, such as it.skipIf(condition).concurrent.each(cases), which the shared list misses.
// An empty body and test(title, options) are rejected here too: ready rules accept them. Skips
// that the syntax does not show are caught by the run result check in tools/test-run.
const testRoots = new Set(["test", "it", "describe", "suite"]);
const disabling = new Set(["only", "skip", "todo"]);
// Chain steps that still register a test; anything else, such as test.step or test.info, does not.
const registrars = new Set(
  "concurrent sequential shuffle each for skipIf runIf fails only skip todo describe serial parallel".split(
    " ",
  ),
);
const conditionals = new Set(["IfStatement", "ConditionalExpression", "LogicalExpression"]);
const modifierMessage =
  "Do not use only, skip or todo on tests; keep the test running or remove it.";
const optionMessage =
  "Do not pass only, skip or todo options to tests; keep the test running or remove it.";
const conditionalMessage =
  "Do not register tests under if, a ternary or a logical operator; use a loop or skipIf.";
const emptyBodyMessage = "Give every test a body; a test without one checks nothing.";

interface ChainNode {
  readonly type: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly key?: ChainNode;
  readonly object?: ChainNode;
  readonly property?: ChainNode;
  readonly callee?: ChainNode;
  readonly tag?: ChainNode;
  readonly arguments?: readonly ChainNode[];
  readonly properties?: readonly ChainNode[];
  readonly body?: { readonly type: string; readonly body?: readonly unknown[] };
}

const nameOf = (node: ChainNode | undefined): string => node?.name ?? String(node?.value);

// The names along a chain that starts at a test root: it.concurrent.each(cases) gives
// ["it", "concurrent", "each"]. Any other chain gives an empty list.
const chainOf = (node: ChainNode): readonly string[] => {
  const next = node.object ?? node.callee ?? node.tag;
  if (next === undefined) {
    return node.type === "Identifier" && testRoots.has(nameOf(node)) ? [nameOf(node)] : [];
  }
  const chain = chainOf(next);
  if (chain.length === 0 || node.property === undefined) return chain;
  return [...chain, nameOf(node.property)];
};

// { skip: false } keeps the test running; any other value may switch it off.
const isDisablingProperty = (property: ChainNode): boolean =>
  disabling.has(nameOf(property.key)) && (property.value as ChainNode).value !== false;

const hasDisablingOption = (call: ChainNode): boolean =>
  (call.arguments ?? []).some((argument) => argument.properties?.some(isDisablingProperty));

// Only a function has a block as its body, so this finds () => {} and function () {}.
const hasEmptyBody = (call: ChainNode): boolean =>
  (call.arguments ?? []).some(
    ({ body }) => body?.type === "BlockStatement" && body.body?.length === 0,
  );

// test(name, options) without a function, which the ready rules accept.
const endsWithOptions = (call: ChainNode): boolean =>
  call.callee?.type === "Identifier" &&
  ["test", "it"].includes(nameOf(call.callee)) &&
  call.arguments?.at(-1)?.type === "ObjectExpression";

// A rule of its own: flat config replaces the options of no-restricted-syntax in every layer,
// so sharing that name would drop either the layer lists or these bans.
export const bannedTestSyntax: Rule.RuleModule = {
  meta: { type: "problem", schema: [] },
  create: (context) => {
    const report = (node: Rule.Node, message: string): void => {
      context.report({ node, message });
    };
    const checkCall = (node: Rule.Node): void => {
      const call = node as ChainNode;
      const [root, ...steps] = chainOf(call);
      if (root === undefined || !steps.every((step) => registrars.has(step))) return;
      if (hasDisablingOption(call)) report(node, optionMessage);
      if (hasEmptyBody(call) || endsWithOptions(call)) report(node, emptyBodyMessage);
      const ancestors = context.sourceCode.getAncestors(node);
      if (ancestors.some(({ type }) => conditionals.has(type))) report(node, conditionalMessage);
    };
    const shared = testSyntaxRules.map(
      ({ selector, message }): [string, (node: Rule.Node) => void] => [
        selector,
        (node) => {
          report(node, message);
        },
      ],
    );
    return {
      ...Object.fromEntries(shared),
      CallExpression: checkCall,
      MemberExpression: (node) => {
        if (disabling.has(chainOf(node as ChainNode).at(-1) ?? "")) report(node, modifierMessage);
      },
    };
  },
};
