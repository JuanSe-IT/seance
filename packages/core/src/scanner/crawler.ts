/**
 * The observe phase: visits pages breadth-first and submits discovered forms,
 * within fixed limits, and records everything as an Observation.
 */

import type { Browser } from 'playwright';
import { baseToolName, guessMutating } from './compile/naming.js';
import { isFillable } from './compile/tool.js';
import { ScanError } from './errors.js';
import type { ScanWarningCode } from './errors.js';
import { newScanContext, pathOf } from './browser.js';
import { followableLink } from './links.js';
import { formSignature, isConfirmationForm, isDestructiveForm, isFillableRaw, observeForm } from './observe.js';
import type { Observation, ObservedField, ObservedSubmission, PoolEntry } from './observation.js';
import { probeValue } from './probe-values.js';
import { readSnapshot } from './snapshot.js';
import { submitForm } from './submit.js';
import { redactPath } from './text.js';
import type { ScanEvent, ScanLimits } from './types.js';

export interface CrawlOptions {
  browser: Browser;
  origin: string;
  startPath: string;
  probeId: string;
  submitForms: boolean;
  limits: ScanLimits;
  /** Epoch milliseconds at which the scan stops visiting and submitting. */
  stopAt: number;
  signal?: AbortSignal;
  emit: (event: ScanEvent) => void;
  warn: (code: ScanWarningCode, message: string, path?: string) => void;
}

interface PendingForm {
  formIndex: number;
  depth: number;
  mutating: boolean;
  signature: string;
}

const isHtml = (contentType: string | undefined) => contentType === undefined || /html/i.test(contentType);

export interface CrawlResult {
  observation: Observation;
  pages: number;
}

export async function crawl(options: CrawlOptions): Promise<CrawlResult> {
  const { browser, origin, probeId, limits } = options;
  const redact = (path: string) => redactPath(path, probeId);
  const warnOnce = (() => {
    const seen = new Set<string>();
    return (code: ScanWarningCode, message: string, path?: string) => {
      if (seen.has(code)) return;
      seen.add(code);
      options.warn(code, message, path);
    };
  })();

  const observation: Observation = { origin, probeId, startTitle: '', forms: [], submissions: [], pool: [] };
  const visited = new Set<string>();
  const queue: { path: string; depth: number }[] = [{ path: options.startPath, depth: 0 }];
  const signatures = new Set<string>();
  const pending: PendingForm[] = [];
  const reuse = new Map<string, string>();
  let textIndex = 0;
  let submissions = 0;
  let started = false;
  let pages = 0;

  const checkpoint = (): boolean => {
    if (options.signal?.aborted) throw new ScanError('SCAN_ABORTED', 'the scan was aborted');
    if (Date.now() > options.stopAt) {
      warnOnce('TIME_LIMIT', 'the scan time limit was reached; the manifest uses what was observed');
      return false;
    }
    return true;
  };

  const visit = async (path: string, depth: number): Promise<void> => {
    if (visited.has(path)) return;
    if (visited.size >= limits.maxPages) {
      warnOnce('PAGE_LIMIT', `the page limit (${limits.maxPages}) was reached`);
      return;
    }
    visited.add(path);
    pages++;
    const isStart = !started;
    started = true;

    const context = await newScanContext(browser, origin, limits.actionTimeoutMs);
    try {
      const page = await context.newPage();
      let response;
      try {
        response = await page.goto(`${origin}${path}`, { waitUntil: 'load' });
      } catch {
        response = null;
      }
      const status = response?.status() ?? 0;
      const finalPath = response ? pathOf(page.url()) : path;
      visited.add(finalPath);
      const html = isHtml(response?.headers()['content-type']);
      const size = response ? (await page.content()).length : 0;
      options.emit({ type: 'page-visited', path: redact(finalPath), status, depth });

      if (!response || status >= 400 || !html || size > limits.maxPageBytes) {
        if (isStart) throw new ScanError('TARGET_UNREACHABLE', `the start page could not be loaded (status ${status})`);
        options.warn('PAGE_SKIPPED', `the page was skipped (status ${status}${html ? '' : ', not HTML'}${size > limits.maxPageBytes ? ', too large' : ''})`, redact(finalPath));
        return;
      }

      const snapshot = await readSnapshot(page);
      if (isStart) observation.startTitle = snapshot.title;

      for (const link of snapshot.links) {
        const next = followableLink(link.href, link.text, origin);
        if (next === null || visited.has(next)) continue;
        if (depth + 1 > limits.maxDepth) {
          warnOnce('DEPTH_LIMIT', `links deeper than ${limits.maxDepth} were not followed`);
          continue;
        }
        if (!queue.some((entry) => entry.path === next)) queue.push({ path: next, depth: depth + 1 });
      }

      for (const raw of snapshot.forms) {
        if (isConfirmationForm(raw) || !raw.fields.some(isFillableRaw) || (raw.method !== 'get' && raw.method !== 'post')) continue;
        const signature = formSignature(raw);
        if (signatures.has(signature)) {
          options.warn('DUPLICATE_FORM', 'a form already found on another page was ignored', redact(finalPath));
          continue;
        }
        signatures.add(signature);
        if (isDestructiveForm(raw)) {
          options.warn('DESTRUCTIVE_FORM_SKIPPED', 'a form that may delete data or end a session was not submitted', redact(finalPath));
          continue;
        }
        const form = await observeForm(page, raw, finalPath, snapshot);
        const formIndex = observation.forms.push(form) - 1;
        const mutating = guessMutating(baseToolName([form.submitText, form.heading], form.method, finalPath), form.method);
        pending.push({ formIndex, depth, mutating, signature });
        options.emit({ type: 'form-found', path: redact(finalPath), fields: form.fields.length });
      }
    } finally {
      await context.close();
    }
  };

  /** Values for one attempt; null when a field that must be filled cannot be. */
  const planValues = (fields: ObservedField[], fillAll: boolean): { values: Record<number, string>; newTokens: number[] } | null => {
    const values: Record<number, string> = {};
    const newTokens: number[] = [];
    const used = new Set<string>();
    for (const [index, field] of fields.entries()) {
      if (!isFillable(field) || field.target === null) continue;
      const reused = field.name !== '' ? reuse.get(field.name) : undefined;
      if (!field.required && !fillAll && reused === undefined) continue;
      if (reused !== undefined && field.kind !== 'select') {
        values[index] = reused;
      } else {
        const outcome = probeValue(field, probeId, textIndex, used);
        if (!outcome.ok) {
          if (field.required) return null;
          continue;
        }
        if (outcome.value.includes(probeId)) {
          textIndex++;
          newTokens.push(index);
        }
        values[index] = outcome.value;
      }
      used.add(values[index]);
    }
    return { values, newTokens };
  };

  const submit = async (entry: PendingForm): Promise<void> => {
    const form = observation.forms[entry.formIndex];
    const at = redact(form.pagePath);
    if (form.submitTarget === null) {
      options.warn('UNADDRESSABLE_ELEMENT', 'the submit button has no unique locator', at);
      return;
    }
    if (form.fields.some((field) => field.required && !isFillable(field))) {
      options.warn('UNSUPPORTED_FIELD', 'a required field cannot be filled (for example a checkbox or a file)', at);
      return;
    }
    if (form.fields.some((field) => isFillable(field) && field.target === null)) {
      options.warn('UNADDRESSABLE_ELEMENT', 'a field has no unique locator', at);
      return;
    }

    let last: ObservedSubmission | null = null;
    let lastNewTokens: number[] = [];
    const firstPlan = planValues(form.fields, false);
    if (firstPlan === null) {
      options.warn('UNFILLABLE_FIELD', 'a required field has constraints the scanner cannot satisfy', at);
      return;
    }
    const attempts = [firstPlan];
    for (let attempt = 0; attempt < attempts.length && attempt < 2; attempt++) {
      if (!checkpoint()) return;
      if (submissions >= limits.maxSubmissions) {
        warnOnce('SUBMISSION_LIMIT', `the submission limit (${limits.maxSubmissions}) was reached`);
        return;
      }
      submissions++;
      const plan = attempts[attempt];
      let outcome;
      try {
        outcome = await submitForm(browser, {
          origin, form, signature: entry.signature, values: plan.values,
          maxConfirmations: limits.maxConfirmations, actionTimeoutMs: limits.actionTimeoutMs
        });
      } catch {
        outcome = null;
      }
      const submission: ObservedSubmission = outcome
        ? { formIndex: entry.formIndex, values: plan.values, submitStep: outcome.submitStep, confirmations: outcome.confirmations, result: outcome.result, ok: outcome.ok }
        : {
            formIndex: entry.formIndex, values: plan.values,
            submitStep: { path: form.pagePath, status: 0, navigated: false, headings: [] },
            confirmations: [], result: { path: form.pagePath, status: 0, headings: [], table: null }, ok: false
          };
      last = submission;
      lastNewTokens = plan.newTokens;
      options.emit({ type: 'form-submitted', path: at, status: submission.result.status, confirmations: submission.confirmations.length });

      if (outcome?.destructiveConfirmation) {
        options.warn('DESTRUCTIVE_FORM_SKIPPED', 'a confirmation that may delete data or end a session was not clicked', at);
        break;
      }
      if (submission.ok) {
        if (outcome?.resultIsGet && !visited.has(submission.result.path)) queue.push({ path: submission.result.path, depth: entry.depth + 1 });
        break;
      }
      if (attempt === 0) {
        const second = planValues(form.fields, true);
        const differs = second !== null && JSON.stringify(second.values) !== JSON.stringify(plan.values);
        if (differs) attempts.push(second);
      }
    }
    if (last === null) return;
    observation.submissions.push(last);
    if (last.ok) {
      for (const fieldIndex of lastNewTokens) {
        const value = last.values[fieldIndex];
        const pool: PoolEntry = { value, formIndex: entry.formIndex, fieldIndex };
        observation.pool.push(pool);
      }
      for (const [key, value] of Object.entries(last.values)) {
        const field = form.fields[Number(key)];
        if (field.name !== '' && field.kind !== 'select' && !reuse.has(field.name)) reuse.set(field.name, value);
      }
    }
  };

  while (checkpoint()) {
    const next = queue.shift();
    if (next) {
      await visit(next.path, next.depth);
      continue;
    }
    if (!options.submitForms || pending.length === 0) break;
    const index = pending.findIndex((entry) => entry.mutating);
    const [entry] = pending.splice(index === -1 ? 0 : index, 1);
    await submit(entry);
  }

  if (!options.submitForms && pending.length > 0) {
    options.warn('FORMS_NOT_SUBMITTED', `${pending.length} form(s) were found but not submitted, because submitting was not allowed`);
  }
  return { observation, pages };
}
