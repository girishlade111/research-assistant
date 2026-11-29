const STARTUP_KEY = "__resagent_startup_recovered__";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const g = globalThis as Record<string, unknown>;
  if (g[STARTUP_KEY]) return;
  g[STARTUP_KEY] = true;

  try {
    const [
      {
        recoverStaleJobsOnStartup,
        registerGracefulShutdownHandlers,
        setStartupRecoveryStatus,
      },
      { getApiKeysFromEnv },
      { validateEngineEnv },
      { logError, logWarn },
    ] = await Promise.all([
      import("@/lib/engine/run/worker"),
      import("@/lib/engine/api/validation"),
      import("@/lib/engine/config-schema"),
      import("@/lib/engine/logger"),
    ]);

    registerGracefulShutdownHandlers();

    const envCheck = validateEngineEnv();
    for (const warning of envCheck.warnings) {
      logWarn("Startup configuration warning", { warning });
    }
    if (!envCheck.ok) {
      logError("Startup configuration validation errors", { errors: envCheck.errors });
    }

    try {
      const recovery = recoverStaleJobsOnStartup(getApiKeysFromEnv());
      if (!recovery.ok) {
        logError("Startup recovery reported failures", {
          error: recovery.error,
          failedCount: recovery.failed.length,
          stuckRuns: recovery.stuckRuns,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logError("Startup recovery threw an unexpected error", { error: msg });
      setStartupRecoveryStatus({
        ok: false,
        executed: true,
        attempted: 0,
        resumed: 0,
        cancelled: 0,
        deferred: 0,
        failed: [],
        stuckRuns: -1,
        error: msg,
        timestamp: new Date().toISOString(),
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "Startup instrumentation failed",
        meta: { error: msg },
      })
    );
  }
}
