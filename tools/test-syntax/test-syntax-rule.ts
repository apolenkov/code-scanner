// Banned test patterns: the shared list of standards/test-syntax.ts (only, todo, silent or
// unconditional skips, tests registered under if or a ternary) plus a walk over vitest chains of
// any depth, such as it.skipIf(condition).concurrent.each(cases), which the shared list misses.
// The walk also catches empty tests, constant skipIf/runIf conditions and imported aliases.
import type { Rule, Scope } from "eslint";

import { testSyntaxRules } from "../../standards/test-syntax.ts";

const testRoots = new Set(["test", "it", "describe", "suite"]);
const testModules = new Set(["vitest", "node:test", "@playwright/test"]);
const suiteNames = new Set(["describe", "suite"]);
const disabling = new Set(["only", "skip", "todo"]);
// Chain steps that still register a test; anything else, such as test.step or test.info, does not.
const registrars = new Set(
  "concurrent sequential shuffle each for skipIf runIf fails only skip todo describe serial parallel".split(
    " ",
  ),
);
// Steps whose call only returns the function that registers the test.
const factories = new Set(["each", "for", "skipIf", "runIf"]);
const conditionals = new Set(["IfStatement", "ConditionalExpression", "LogicalExpression"]);
const wrappers = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);
const truthyNodes = new Set([
  "ObjectExpression",
  "ArrayExpression",
  "ArrowFunctionExpression",
  "FunctionExpression",
]);
const modifierMessage =
  "Do not use only, skip or todo on tests; keep the test running or remove it.";
const optionMessage =
  "Do not pass only, skip or todo options to tests; keep the test running or remove it.";
const conditionalMessage =
  "Do not register tests under if, a ternary or a logical operator; use a loop or skipIf.";
const emptyMessage = "Do not leave a test empty; write its assertions or remove it.";
const constantMessage =
  "Do not switch tests off with a constant skipIf or runIf condition; keep the test running or remove it.";

interface ChainNode {
  readonly type: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly operator?: string;
  readonly kind?: string;
  readonly key?: ChainNode;
  readonly object?: ChainNode;
  readonly property?: ChainNode;
  readonly callee?: ChainNode;
  readonly tag?: ChainNode;
  readonly body?: ChainNode | readonly ChainNode[];
  readonly argument?: ChainNode | null;
  readonly expression?: ChainNode | boolean;
  readonly expressions?: readonly ChainNode[];
  readonly left?: ChainNode;
  readonly right?: ChainNode;
  readonly imported?: ChainNode;
  readonly parent?: ChainNode;
  readonly source?: ChainNode;
  readonly id?: ChainNode;
  readonly init?: ChainNode | null;
  readonly arguments?: readonly ChainNode[];
  readonly properties?: readonly ChainNode[];
  readonly range?: readonly [number, number];
}

// Finds the variable an identifier refers to from the place where the rule stands.
type Lookup = (identifier: ChainNode) => Scope.Variable | undefined;

const nameOf = (node: ChainNode | undefined): string => node?.name ?? String(node?.value);

const exportedName = (specifier: ChainNode, module: string): string | undefined => {
  if (specifier.type === "ImportDefaultSpecifier") {
    return module === "node:test" ? "test" : undefined;
  }
  return specifier.imported && nameOf(specifier.imported);
};

// The name a test framework exports under this identifier; the default export of node:test is test.
const importedName = (identifier: ChainNode, lookup: Lookup): string | undefined => {
  const definition = lookup(identifier)?.defs.at(0);
  if (definition?.type !== "ImportBinding") return undefined;
  const specifier = definition.node as ChainNode;
  const module = String((definition.parent as ChainNode).source?.value);
  return testModules.has(module) ? exportedName(specifier, module) : undefined;
};

// The framework name behind an identifier: `check` is "test" after
// import { test as check } from "vitest".
const rootOf = (identifier: ChainNode, lookup: Lookup): string | undefined => {
  const name = importedName(identifier, lookup) ?? nameOf(identifier);
  return testRoots.has(name) ? name : undefined;
};

const startOf = (node: ChainNode, lookup: Lookup): readonly string[] => {
  const root = node.type === "Identifier" ? rootOf(node, lookup) : undefined;
  return root === undefined ? [] : [root];
};

// The names along a chain that starts at a test root: it.concurrent.each(cases) gives
// ["it", "concurrent", "each"]. Any other chain gives an empty list.
const chainOf = (node: ChainNode, lookup: Lookup): readonly string[] => {
  const next = node.object ?? node.callee ?? node.tag;
  if (next === undefined) return startOf(node, lookup);
  const chain = chainOf(next, lookup);
  if (chain.length === 0 || node.property === undefined) return chain;
  return [...chain, nameOf(node.property)];
};

// { skip: false } keeps the test running; any other value may switch it off.
const isDisablingProperty = (property: ChainNode): boolean =>
  disabling.has(nameOf(property.key)) && (property.value as ChainNode).value !== false;

const hasDisablingOption = (call: ChainNode): boolean =>
  (call.arguments ?? []).some((argument) => argument.properties?.some(isDisablingProperty));

const constantInit = (identifier: ChainNode, lookup: Lookup): ChainNode | undefined => {
  const definition = lookup(identifier)?.defs.at(0);
  if (definition?.type !== "Variable") return undefined;
  const declarator = definition.node as ChainNode;
  const isConstant = (definition.parent as ChainNode | null)?.kind === "const";
  if (!isConstant || declarator.id?.type !== "Identifier") return undefined;
  return declarator.init ?? undefined;
};

const identifierTruth = (node: ChainNode, lookup: Lookup): boolean | undefined => {
  if (node.name === "undefined" || node.name === "NaN") return false;
  if (node.name === "Infinity") return true;
  const init = constantInit(node, lookup);
  return init === undefined ? undefined : truthOf(init, lookup);
};

const logicalTruth = (node: ChainNode, lookup: Lookup): boolean | undefined => {
  if (node.operator === "??") return undefined;
  const sides = [node.left, node.right].map((side) => side && truthOf(side, lookup));
  // One truthy side settles ||, one falsy side settles &&.
  const settles = node.operator === "||";
  if (sides.includes(settles)) return settles;
  return sides.every((side) => side === !settles) ? !settles : undefined;
};

const comparisonTruth = ({ operator, left, right }: ChainNode): boolean | undefined => {
  if (left?.type !== "Literal" || right?.type !== "Literal") return undefined;
  if (operator === "===") return left.value === right.value;
  return operator === "!==" ? left.value !== right.value : undefined;
};

const negationTruth = (argument: ChainNode, lookup: Lookup): boolean | undefined => {
  const truth = truthOf(argument, lookup);
  return truth === undefined ? undefined : !truth;
};

const unaryTruth = (node: ChainNode, lookup: Lookup): boolean | undefined => {
  if (node.operator === "void") return false;
  const argument = node.argument ?? undefined;
  if (argument === undefined) return undefined;
  if (node.operator === "!") return negationTruth(argument, lookup);
  const isSign = node.operator === "-" || node.operator === "+";
  return isSign && argument.type === "Literal" ? Boolean(Number(argument.value)) : undefined;
};

// Whether an expression is always truthy or always falsy; undefined when it depends on the run.
function truthOf(node: ChainNode, lookup: Lookup): boolean | undefined {
  if (wrappers.has(node.type)) return truthOf(node.expression as ChainNode, lookup);
  if (truthyNodes.has(node.type)) return true;
  switch (node.type) {
    case "Literal": {
      // A regular expression literal is an object, even where its value is unavailable.
      return "regex" in node || Boolean(node.value);
    }
    case "TemplateLiteral": {
      if (node.expressions?.length !== 0 || node.range === undefined) return undefined;
      // An empty template is its two backticks and nothing between them.
      return node.range[1] - node.range[0] > "``".length;
    }
    case "Identifier": {
      return identifierTruth(node, lookup);
    }
    case "UnaryExpression": {
      return unaryTruth(node, lookup);
    }
    case "LogicalExpression": {
      return logicalTruth(node, lookup);
    }
    case "BinaryExpression": {
      return comparisonTruth(node);
    }
    default: {
      return undefined;
    }
  }
}

// skipIf(true) and runIf(false) switch the test off on every run; runIf() reads as runIf(false).
const isConstantlyOff = (call: ChainNode, lookup: Lookup): boolean => {
  if (call.callee?.type !== "MemberExpression") return false;
  const step = nameOf(call.callee.property);
  if (step !== "skipIf" && step !== "runIf") return false;
  const [condition] = call.arguments ?? [];
  if (condition === undefined) return step === "runIf";
  return truthOf(condition, lookup) === (step === "skipIf");
};

const isEmptyStatement = (statement: ChainNode): boolean =>
  statement.type === "EmptyStatement" ||
  (statement.type === "ReturnStatement" && !statement.argument);

const isEmptyBody = (body: ChainNode): boolean => {
  if (body.type === "BlockStatement") {
    return (body.body as readonly ChainNode[]).every(isEmptyStatement);
  }
  return body.type === "Identifier" && body.name === "undefined";
};

// A test with a name only, or with a callback that does nothing. Comments are not statements.
const isEmptyTest = (call: ChainNode, chain: readonly string[]): boolean => {
  if (chain.some((step) => suiteNames.has(step))) return false;
  const { callee } = call;
  if (callee?.type === "MemberExpression" && factories.has(nameOf(callee.property))) return false;
  const [title, ...rest] = call.arguments ?? [];
  if (rest.length === 0) {
    return title?.type === "TemplateLiteral" || typeof title?.value === "string";
  }
  const callback = rest.find((argument) => argument.type.endsWith("FunctionExpression"));
  return callback !== undefined && isEmptyBody(callback.body as ChainNode);
};

// The scope lookup of one visited node: the nearest variable with the identifier's name.
const lookupFrom =
  (context: Rule.RuleContext, node: Rule.Node): Lookup =>
  (identifier) => {
    let scope: Scope.Scope | null = context.sourceCode.getScope(node);
    while (scope !== null) {
      const variable = scope.set.get(nameOf(identifier));
      if (variable !== undefined) return variable;
      scope = scope.upper;
    }
    return undefined;
  };

// The bans one test registration call breaks.
const callMessages = (context: Rule.RuleContext, node: Rule.Node): readonly string[] => {
  const call = node as ChainNode;
  const lookup = lookupFrom(context, node);
  const chain = chainOf(call, lookup);
  const [root, ...steps] = chain;
  if (root === undefined || !steps.every((step) => registrars.has(step))) return [];
  const ancestors = context.sourceCode.getAncestors(node);
  const found: readonly (readonly [boolean, string])[] = [
    [hasDisablingOption(call), optionMessage],
    [isConstantlyOff(call, lookup), constantMessage],
    [isEmptyTest(call, chain), emptyMessage],
    [ancestors.some(({ type }) => conditionals.has(type)), conditionalMessage],
  ];
  return found.filter(([broken]) => broken).map(([, message]) => message);
};

// A rule of its own: flat config replaces the options of no-restricted-syntax in every layer,
// so sharing that name would drop either the layer lists or these bans.
export const bannedTestSyntax: Rule.RuleModule = {
  meta: { type: "problem", schema: [] },
  create: (context) => {
    const report = (node: Rule.Node, message: string): void => {
      context.report({ node, message });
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
      CallExpression: (node) => {
        for (const message of callMessages(context, node)) report(node, message);
      },
      MemberExpression: (node) => {
        const chain = chainOf(node as ChainNode, lookupFrom(context, node));
        if (disabling.has(chain.at(-1) ?? "")) report(node, modifierMessage);
      },
    };
  },
};
