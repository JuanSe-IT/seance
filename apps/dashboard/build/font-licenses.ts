import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/** A bundled font package and where its licence is written in the built output. */
export interface FontLicense {
  readonly packageName: string;
  readonly fileName: string;
}

/** Both fonts are licensed under the SIL Open Font License 1.1, which requires shipping the licence with the font. */
export const FONT_LICENSES: readonly FontLicense[] = [
  { packageName: '@fontsource/cardo', fileName: 'fonts-licenses/cardo-OFL.txt' },
  { packageName: '@fontsource-variable/inter', fileName: 'fonts-licenses/inter-OFL.txt' },
];

/** Reads a font package's LICENSE file; throws naming the package when it is missing or empty. */
export function readFontLicense(packageName: string): string {
  const require = createRequire(import.meta.url);
  let text: string;
  try {
    const dir = dirname(require.resolve(`${packageName}/package.json`));
    text = readFileSync(join(dir, 'LICENSE'), 'utf8');
  } catch {
    throw new Error(`Font license for ${packageName} could not be read`);
  }
  if (text.trim() === '') {
    throw new Error(`Font license for ${packageName} is empty`);
  }
  return text;
}

/** Build-only plugin that writes each bundled font's licence into the output folder. */
export function fontLicensesPlugin(): Plugin {
  return {
    name: 'seance-font-licenses',
    apply: 'build',
    generateBundle() {
      for (const license of FONT_LICENSES) {
        this.emitFile({ type: 'asset', fileName: license.fileName, source: readFontLicense(license.packageName) });
      }
    },
  };
}