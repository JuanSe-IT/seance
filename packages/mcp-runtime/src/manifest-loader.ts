/**
 * Reads and validates the manifest file once, at startup. The file is read up to
 * one byte past the manifest size limit, so an oversized file is never loaded in
 * full and `parseManifest` still reports it as too large.
 */
import { open } from 'node:fs/promises';
import { LIMITS, ManifestError, parseManifest, type SpiritManifest } from '@seance/core';
import { StartupError } from './errors.js';

async function readCapped(path: string, maxBytes: number): Promise<string> {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    await file.close();
  }
}

/** Returns the validated manifest. Throws `StartupError` or `ManifestError`. */
export async function loadManifest(path: string): Promise<SpiritManifest> {
  let text: string;
  try {
    text = await readCapped(path, LIMITS.maxJsonBytes);
  } catch {
    throw new StartupError('MANIFEST_UNREADABLE', 'The manifest file cannot be read.');
  }
  return parseManifest(text);
}

/** Lines for standard error describing a startup failure: code, then one line per manifest issue. */
export function describeStartupFailure(error: unknown): string[] {
  if (error instanceof ManifestError) {
    return [`${error.code}: ${error.message}`, ...error.issues.map((issue) => `  ${issue.path} ${issue.code}: ${issue.message}`)];
  }
  if (error instanceof StartupError) return [`${error.code}: ${error.message}`];
  return ['STARTUP_FAILED: The runtime could not start.'];
}
