// Tinypool worker entry: share the pure FIO engine with in-process scans.
// Explicit .ts specifier supports Node type-stripping in source mode and is
// rewritten to .js for the built CLI. The pool supplies the rule data once.
import Tinypool from "tinypool";

import type { FioPoolData } from "./fio-pool.ts";
import { type FioMatch, scanNamesWithRules } from "./fio-rules.ts";

interface Task {
  readonly text: string;
}

// Tinypool reserves workerData[0] for itself; user data comes via the getter.
const init = Tinypool.workerData as FioPoolData;
const rules = {
  patterns: init.patterns,
  stoplist: new Set(init.stoplist),
  rosterKeys: new Set(init.rosterKeys),
};

// Tinypool calls the named export once for each pool.run() task.
export const fioScan = (task: Task): readonly FioMatch[] => scanNamesWithRules(task.text, rules);
