/**
 * HOSxP runs elevated, so the agent must too (see watcher.ts). The installer's logon task "bkh_assist agent" starts it
 * elevated without a UAC prompt, but a start from the Start menu or the restart after an update is not elevated.
 * Such a start asks the task to run this exe instead and then quits.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const TASK = "bkh_assist agent"; // same name as installer/setup.ps1
/** A second unelevated start this soon after asking means the task cannot elevate: stay instead of looping. */
export const AGAIN_MS = 60_000;

const runTask = () => execFileSync("schtasks.exe", ["/Run", "/TN", TASK], { windowsHide: true, timeout: 10_000, stdio: "ignore" });

/** True when the task was started and this process should quit; false = keep running unelevated. */
export function relaunchElevated(marker: string, run: () => unknown = runTask, now = Date.now()): boolean {
  try {
    if (existsSync(marker) && now - statSync(marker).mtimeMs < AGAIN_MS) return false;
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, "");
    run();
    return true;
  } catch {
    return false; // no task (dev or old install), or schtasks failed
  }
}
