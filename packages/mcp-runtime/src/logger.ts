/**
 * Structured log, one JSON line per event, written to standard error only
 * (standard output carries the MCP protocol in stdio mode).
 * Only the tool name, duration, outcome and error code are logged: never arguments
 * or page content.
 */
export interface CallLogEntry {
  tool: string;
  durationMs: number;
  outcome: 'ok' | 'error';
  code?: string;
}

export interface Logger {
  call(entry: CallLogEntry): void;
  info(event: string): void;
  /** A failure outside a call, with a fixed one-line cause that carries no inputs or page text. */
  failure(event: string, cause: string): void;
}

export function createLogger(write: (line: string) => void = (line) => process.stderr.write(line)): Logger {
  return {
    call(entry) {
      const { tool, durationMs, outcome, code } = entry;
      write(`${JSON.stringify({ event: 'call', tool, durationMs, outcome, code })}\n`);
    },
    info(event) {
      write(`${JSON.stringify({ event })}\n`);
    },
    failure(event, cause) {
      write(`${JSON.stringify({ event, cause })}\n`);
    }
  };
}

export const silentLogger: Logger = { call() {}, info() {}, failure() {} };