/** Raw file contents; `undefined` means the file was not present at build time. */
export interface DataTexts {
  manifestText: string | undefined;
  reportText: string | undefined;
}

const files = import.meta.glob('/data/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, unknown>;

function textOf(path: string): string | undefined {
  const value = files[path];
  return typeof value === 'string' ? value : undefined;
}

/** Reads the bundled data files as text. Parsing happens elsewhere. */
export function loadDataTexts(): DataTexts {
  return {
    manifestText: textOf('/data/manifest.json'),
    reportText: textOf('/data/exorcism-report.json'),
  };
}
