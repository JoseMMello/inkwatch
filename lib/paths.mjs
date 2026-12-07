// Environment and data folder. INKWATCH_* variables win; the old AGENT_WATCH_* names still work.
// Data folder: $INKWATCH_HOME, else ~/.inkwatch, falling back to an existing ~/.agent-watch
// (installs made before the rename keep working without moving anything).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Read INKWATCH_<name>, falling back to AGENT_WATCH_<name>. */
export const envv = (name) => process.env[`INKWATCH_${name}`] || process.env[`AGENT_WATCH_${name}`] || undefined;

export function dataDir() {
  const set = envv('HOME');
  if (set) return set;
  const fresh = path.join(os.homedir(), '.inkwatch');
  const legacy = path.join(os.homedir(), '.agent-watch');
  if (!fs.existsSync(fresh) && fs.existsSync(legacy)) return legacy;
  return fresh;
}
