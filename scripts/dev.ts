/**
 * Runs the collector API (Bun, :8787) and the Vite dev server (:PORT) together.
 * Vite proxies /api to the collector, so the page has one origin.
 */
const port = process.env.PORT ?? "3000";
const apiPort = process.env.API_PORT ?? "8787";

const children: ReturnType<typeof Bun.spawn>[] = [];
const startedAt = Date.now();

const start = (cmd: string[], env: Record<string, string>) => {
  const child = Bun.spawn(cmd, {
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, ...env },
  });
  children.push(child);
  return child;
};

/**
 * A killed preview can leave an orphaned Vite holding the port, which makes the
 * next launch slide to 3001, 3002… and look broken. Reclaim our own leftovers.
 */
async function reclaimPort(port: number) {
  const ps = Bun.spawnSync(["ps", "-eo", "pid=,args="]);
  const lines = ps.stdout.toString().split("\n");
  const self = process.pid;
  const stale: number[] = [];
  for (const line of lines) {
    const match = line.trim().match(/^(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const args = match[2];
    if (pid === self || !args.includes(`--port ${port}`)) continue;
    if (!/vite|vp dev/.test(args)) continue;
    stale.push(pid);
  }
  if (stale.length === 0) return;
  for (const pid of stale) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
  console.log(`[dev] reclaimed port ${port} from ${stale.length} stale process(es)`);
  await Bun.sleep(350);
}

const shutdown = (code = 0) => {
  for (const child of children) {
    try {
      child.kill(9);
    } catch {
      /* already gone */
    }
  }
  process.exit(code);
};

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

// If the launcher is killed hard, we get reparented; take our children with us.
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) shutdown(0);
}, 2000).unref?.();

await reclaimPort(Number(port));

start(["bun", "server/index.ts"], { API_PORT: apiPort, PORT: apiPort });

const dev = start(
  // strictPort: the launcher probes exactly :3000, so never slide to 3001.
  ["vp", "dev", "--port", port, "--host", "0.0.0.0", "--strictPort"],
  {
    PORT: port,
    API_PORT: apiPort,
    FREECODE_PREVIEW_STARTED_AT: String(startedAt),
  },
);

await dev.exited;
shutdown(0);
