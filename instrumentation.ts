const STARTUP_KEY = "__resagent_startup_recovered__";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const g = globalThis as Record<string, unknown>;
  if (g[STARTUP_KEY]) return;
  g[STARTUP_KEY] = true;

  try {
    const [{ recoverStaleJobsOnStartup }, { getApiKeysFromEnv }] = await Promise.all([
      import("@/lib/engine/run/worker"),
      import("@/lib/engine/api/validation"),
    ]);
    recoverStaleJobsOnStartup(getApiKeysFromEnv());
  } catch {
    // Startup recovery must not crash server boot if DB is uninitialized
  }
}
