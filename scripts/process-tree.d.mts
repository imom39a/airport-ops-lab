import type { ChildProcess } from "node:child_process";

export function terminateProcessTree(child: ChildProcess | undefined, signal: NodeJS.Signals): Promise<void>;
