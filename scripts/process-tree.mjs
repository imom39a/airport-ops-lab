import { spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

function snapshot() {
  const result = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat='], { encoding: 'utf8', timeout: 1000 });
  if (result.error || result.status !== 0) return undefined;
  return result.stdout.trim().split('\n').map((line) => {
    const [pid, ppid, pgid, status] = line.trim().split(/\s+/);
    return { pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), status };
  }).filter((row) => Number.isInteger(row.pid) && row.pid > 0);
}
function signalPid(pid, signal) {
  try { process.kill(pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}
async function waitForExit(pids, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    const rows = snapshot();
    if (!rows) return [];
    const alive = rows.filter((row) => pids.has(row.pid) && !row.status.startsWith('Z'));
    if (!alive.length) return [];
    await setTimeout(50);
  }
  return (snapshot() ?? []).filter((row) => pids.has(row.pid) && !row.status.startsWith('Z'));
}

// Snapshot before signaling: detached grandchildren may become reparented as soon
// as their parent exits. Never signal the caller's own process group.
export async function terminateProcessTree(child, signal) {
  if (!child?.pid) return;
  const rows = process.platform === 'win32' ? undefined : snapshot();
  if (!rows) { child.kill(signal); return; }
  const pids = new Set([child.pid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (pids.has(row.ppid) && !pids.has(row.pid)) { pids.add(row.pid); changed = true; }
    }
  }
  const ownGroup = rows.find((row) => row.pid === process.pid)?.pgid;
  const descendants = rows.filter((row) => pids.has(row.pid));
  const groups = new Set(descendants.filter((row) => row.pgid > 1 && row.pgid !== ownGroup).map((row) => row.pgid));
  for (const group of groups) signalPid(-group, signal);
  // Individual signals also cover children sharing our group and a child that
  // exited between ps and signal delivery.
  for (const pid of pids) signalPid(pid, signal);
  const remaining = await waitForExit(pids, 1000);
  for (const row of remaining) signalPid(row.pid, 'SIGKILL');
  if (remaining.length) await waitForExit(pids, 1000);
}
