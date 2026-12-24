import { useCallback, useEffect, useRef, useState } from 'react';
import { runMigration } from '../engine/pipeline';
import type { MigrationOptions, MigrationResult, ProgressUpdate } from '../engine/types';
import type { MigrationWorkerRequest, MigrationWorkerResponse } from './migrationWorker';

export interface UseMigrationWorkerReturn {
  migrate: (
    zipBytes: Uint8Array,
    sourceName: string,
    options: MigrationOptions,
  ) => Promise<MigrationResult>;
  progress: ProgressUpdate | null;
  isRunning: boolean;
  error: string | null;
  clearError: () => void;
}

interface ActiveRun {
  requestId: number;
  zipBytes: Uint8Array;
  sourceName: string;
  options: MigrationOptions;
  receivedProgress: boolean;
  resolve: (result: MigrationResult) => void;
  reject: (reason: Error) => void;
}

function formatErrorEvent(event: ErrorEvent): string {
  const parts: string[] = [];
  if (event.message) parts.push(event.message);
  if (event.filename) {
    parts.push(`${event.filename}:${event.lineno}:${event.colno}`);
  }
  return parts.join(' ').trim();
}

export function useMigrationWorker(): UseMigrationWorkerReturn {
  const [progress, setProgress] = useState<ProgressUpdate | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef(false);
  const workerBootedRef = useRef(false);
  const workerDisabledRef = useRef(false);
  const activeRunRef = useRef<ActiveRun | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const terminateWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    workerBusyRef.current = false;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      terminateWorker();
      if (activeRunRef.current) {
        const pending = activeRunRef.current;
        activeRunRef.current = null;
        pending.reject(new Error('Migration cancelled'));
      }
    };
  }, [terminateWorker]);

  const runOnMainThread = useCallback(
    async (
      requestId: number,
      zipBytes: Uint8Array,
      sourceName: string,
      options: MigrationOptions,
    ): Promise<MigrationResult> => {
      const safeCopy = zipBytes.slice();
      try {
        const result = await runMigration(safeCopy, sourceName, options, (update) => {
          if (mountedRef.current && requestIdRef.current === requestId) {
            setProgress(update);
          }
        });
        if (mountedRef.current && requestIdRef.current === requestId) {
          setIsRunning(false);
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (mountedRef.current && requestIdRef.current === requestId) {
          setError(message);
          setIsRunning(false);
        }
        throw err instanceof Error ? err : new Error(message);
      }
    },
    [],
  );

  const fallbackActiveRunToMainThread = useCallback(
    (run: ActiveRun, reason: string) => {
      console.warn(
        `[VaultLift] Migration worker issue (${reason}); running migration on main thread.`,
      );
      if (!workerBootedRef.current) {
        workerDisabledRef.current = true;
      }
      terminateWorker();
      runOnMainThread(run.requestId, run.zipBytes, run.sourceName, run.options).then(
        (result) => {
          if (requestIdRef.current === run.requestId) {
            activeRunRef.current = null;
            run.resolve(result);
          }
        },
        (err: unknown) => {
          if (requestIdRef.current === run.requestId) {
            activeRunRef.current = null;
            run.reject(err instanceof Error ? err : new Error(String(err)));
          }
        },
      );
    },
    [runOnMainThread, terminateWorker],
  );

  const ensureWorker = useCallback((): Worker | null => {
    if (workerDisabledRef.current || typeof Worker === 'undefined') {
      return null;
    }

    if (workerRef.current && !workerBusyRef.current) {
      return workerRef.current;
    }

    if (workerRef.current) {
      terminateWorker();
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL('./migrationWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      console.warn('[VaultLift] Could not construct migration worker:', err);
      workerDisabledRef.current = true;
      return null;
    }

    workerBootedRef.current = false;

    worker.onmessage = (event: MessageEvent<MigrationWorkerResponse>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'ready') {
        workerBootedRef.current = true;
        return;
      }

      const run = activeRunRef.current;
      if (!run) return;
      if (msg.requestId !== undefined && msg.requestId !== run.requestId) {
        return;
      }
      if (requestIdRef.current !== run.requestId) return;

      workerBootedRef.current = true;

      if (msg.type === 'progress') {
        run.receivedProgress = true;
        if (mountedRef.current) {
          setProgress(msg.update);
        }
      } else if (msg.type === 'result') {
        workerBusyRef.current = false;
        activeRunRef.current = null;
        if (mountedRef.current) {
          setIsRunning(false);
        }
        run.resolve(msg.result);
      } else if (msg.type === 'error') {
        workerBusyRef.current = false;
        activeRunRef.current = null;
        if (mountedRef.current) {
          setError(msg.message);
          setIsRunning(false);
        }
        run.reject(new Error(msg.message));
      }
    };

    worker.onmessageerror = (event: MessageEvent) => {
      const run = activeRunRef.current;
      if (!run || requestIdRef.current !== run.requestId) {
        terminateWorker();
        return;
      }
      const detail = event.type || 'onmessageerror';
      fallbackActiveRunToMainThread(run, `deserialization failure: ${detail}`);
    };

    worker.onerror = (event: ErrorEvent) => {
      const run = activeRunRef.current;
      const detail = formatErrorEvent(event);

      if (!run || requestIdRef.current !== run.requestId) {
        if (detail) {
          console.warn('[VaultLift] Idle migration worker error:', detail);
        }
        terminateWorker();
        return;
      }

      // Chromium/Vite dev module-worker load & respawn glitches emit empty ErrorEvents
      // before any progress arrives; fall back cleanly instead of surfacing a cryptic failure.
      if (!event.message || !run.receivedProgress) {
        fallbackActiveRunToMainThread(
          run,
          detail || 'empty ErrorEvent during worker initialization',
        );
        return;
      }

      console.warn('[VaultLift] Migration worker runtime error:', detail);
      terminateWorker();
      activeRunRef.current = null;
      if (mountedRef.current) {
        setError(detail);
        setIsRunning(false);
      }
      run.reject(new Error(detail));
    };

    workerRef.current = worker;
    return worker;
  }, [fallbackActiveRunToMainThread, terminateWorker]);

  const migrate = useCallback(
    (
      zipBytes: Uint8Array,
      sourceName: string,
      options: MigrationOptions,
    ): Promise<MigrationResult> => {
      // Cancel and supersede any prior in-flight run (terminating the busy worker).
      if (activeRunRef.current) {
        const prev = activeRunRef.current;
        activeRunRef.current = null;
        terminateWorker();
        prev.reject(new Error('Migration superseded by a newer run'));
      }

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;

      if (mountedRef.current) {
        setError(null);
        setIsRunning(true);
        setProgress({
          stage: 'unpacking',
          percent: 5,
          message: 'Starting migration...',
        });
      }

      const worker = ensureWorker();
      if (!worker) {
        return runOnMainThread(requestId, zipBytes, sourceName, options);
      }

      return new Promise<MigrationResult>((resolve, reject) => {
        const run: ActiveRun = {
          requestId,
          zipBytes,
          sourceName,
          options,
          receivedProgress: false,
          resolve,
          reject,
        };
        activeRunRef.current = run;
        workerBusyRef.current = true;

        try {
          // ALWAYS clone zipBytes before transferring so caller's buffer is never detached.
          const copy = zipBytes.slice();
          const request: MigrationWorkerRequest = {
            type: 'migrate',
            requestId,
            zipBytes: copy,
            sourceName,
            options,
          };
          worker.postMessage(request, [copy.buffer]);
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          fallbackActiveRunToMainThread(run, `postMessage failed: ${detail}`);
        }
      });
    },
    [ensureWorker, fallbackActiveRunToMainThread, runOnMainThread, terminateWorker],
  );

  const clearError = useCallback(() => {
    if (mountedRef.current) {
      setError(null);
    }
  }, []);

  return { migrate, progress, isRunning, error, clearError };
}
