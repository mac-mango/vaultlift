/// <reference lib="webworker" />

import { runMigration } from '../engine/pipeline';
import type { MigrationOptions, MigrationResult, ProgressUpdate } from '../engine/types';

export interface MigrationWorkerRequest {
  type: 'migrate';
  requestId?: number;
  zipBytes: Uint8Array;
  sourceName: string;
  options: MigrationOptions;
}

export type MigrationWorkerResponse =
  | { type: 'ready' }
  | { type: 'progress'; requestId?: number; update: ProgressUpdate }
  | { type: 'result'; requestId?: number; result: MigrationResult }
  | { type: 'error'; requestId?: number; message: string };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

// Signal that the ES module graph loaded and evaluated successfully.
ctx.postMessage({ type: 'ready' } satisfies MigrationWorkerResponse);

ctx.onmessage = async (event: MessageEvent<MigrationWorkerRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'migrate') return;

  const { requestId, zipBytes, sourceName, options } = data;

  try {
    const result = await runMigration(zipBytes, sourceName, options, (update) => {
      const msg: MigrationWorkerResponse = { type: 'progress', requestId, update };
      ctx.postMessage(msg);
    });

    // Only transfer outputZipBytes.buffer when it exclusively backs the ZIP output.
    const transferList: Transferable[] = [];
    const zipBuf = result.outputZipBytes.buffer;
    const isFullBufferView =
      result.outputZipBytes.byteOffset === 0 &&
      result.outputZipBytes.byteLength === zipBuf.byteLength;
    const isSharedWithFile = result.files.some(
      (file) => file.bytes && file.bytes.buffer === zipBuf,
    );

    if (zipBuf instanceof ArrayBuffer && isFullBufferView && !isSharedWithFile) {
      transferList.push(zipBuf);
    }

    const msg: MigrationWorkerResponse = { type: 'result', requestId, result };
    if (transferList.length > 0) {
      try {
        ctx.postMessage(msg, transferList);
      } catch {
        ctx.postMessage(msg);
      }
    } else {
      ctx.postMessage(msg);
    }
  } catch (err) {
    const msg: MigrationWorkerResponse = {
      type: 'error',
      requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(msg);
  }
};
