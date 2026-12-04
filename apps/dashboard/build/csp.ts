import type { HtmlTagDescriptor, Plugin } from 'vite';

/**
 * Content-Security-Policy of the built page. Everything loads from the page's
 * own files; the page makes no network requests and embeds no objects.
 */
export const CSP_POLICY =
  "default-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; " +
  "img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'";

/** The meta tag placed first in <head> of dist/index.html. */
export const CSP_META_TAG: HtmlTagDescriptor = {
  tag: 'meta',
  attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_POLICY },
  injectTo: 'head-prepend',
};

/**
 * Build-only: the dev server page keeps no CSP because the React plugin's
 * refresh preamble is an inline script that this policy would block.
 */
export function cspMetaPlugin(): Plugin {
  return {
    name: 'seance-csp-meta',
    apply: 'build',
    transformIndexHtml() {
      return [CSP_META_TAG];
    },
  };
}