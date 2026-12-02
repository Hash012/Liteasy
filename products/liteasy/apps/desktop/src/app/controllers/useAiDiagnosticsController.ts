import { useEffect } from "react";
import { aiDiagnosticReady, flushAiDiagnostics } from "../features/ai-diagnostics/aiDiagnostics";

export function useAiDiagnosticsController(endpoint: string, sessionId: string | undefined, online: boolean) {
  useEffect(() => {
    if (!sessionId || !online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let scheduledAt = 0;
    let running = false;
    let nextAttempt = 0;
    const schedule = (delay: number) => {
      if (controller.signal.aborted || running) return;
      const now = Date.now();
      const startAt = Math.max(now + delay, nextAttempt);
      if (scheduledAt && scheduledAt <= startAt) return;
      clearTimeout(timer);
      scheduledAt = startAt;
      timer = setTimeout(async () => {
        scheduledAt = 0;
        running = true;
        const more = await flushAiDiagnostics(endpoint, controller.signal);
        running = false;
        nextAttempt = Date.now() + (more ? 250 : 5000);
        schedule(more ? 250 : 60_000);
      }, startAt - now);
    };
    const onEvent = () => schedule(1000);
    schedule(0);
    window.addEventListener(aiDiagnosticReady, onEvent);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener(aiDiagnosticReady, onEvent);
    };
  }, [endpoint, online, sessionId]);
}
