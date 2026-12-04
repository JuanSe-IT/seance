/**
 * One Submission: open the form page, fill the chosen fields, click submit,
 * click through Confirmation pages, and record the Result page.
 */

import type { Browser, Page } from 'playwright';
import type { Target } from '../manifest/target.js';
import { newScanContext, pathOf } from './browser.js';
import { buttonCandidates, firstUnique, toLocator } from './locators.js';
import { formSignature, isConfirmationForm, isDestructiveForm, observeHeadings, observeTable, pageText } from './observe.js';
import type { ObservedForm, ObservedPage, SubmissionStep } from './observation.js';
import { readSnapshot } from './snapshot.js';
import type { RawSnapshot } from './snapshot.js';
import { words } from './text.js';
import { containsDestructive } from './vocabulary.js';

export interface SubmitPlan {
  origin: string;
  form: ObservedForm;
  /** Signature of the form, to recognize it if the server shows it again. */
  signature: string;
  /** Values keyed by field index. */
  values: Record<number, string>;
  maxConfirmations: number;
  actionTimeoutMs: number;
}

export interface SubmitOutcome {
  ok: boolean;
  submitStep: SubmissionStep;
  confirmations: { buttonTarget: Target; step: SubmissionStep }[];
  result: ObservedPage;
  /** True when the Result page was loaded with GET, so it can be visited again. */
  resultIsGet: boolean;
  /** True when a Confirmation page looked destructive and its button was not clicked (`ok` is then false). */
  destructiveConfirmation: boolean;
}

interface Navigation {
  status: number;
  method: string;
}

/** Clicks a target and waits for the next document, returning the final main-frame response. */
async function clickAndWait(page: Page, target: Target, timeout: number): Promise<Navigation> {
  let last: Navigation = { status: 0, method: 'GET' };
  const onResponse = (response: import('playwright').Response) => {
    const request = response.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      last = { status: response.status(), method: request.method() };
    }
  };
  page.on('response', onResponse);
  try {
    const loaded = page.waitForEvent('load', { timeout });
    await toLocator(page, target).click({ timeout });
    await loaded;
  } finally {
    page.off('response', onResponse);
  }
  return last;
}

async function stepOf(page: Page, previousPath: string, navigation: Navigation, snapshot: RawSnapshot): Promise<SubmissionStep> {
  const path = pathOf(page.url());
  return { path, status: navigation.status, navigated: path !== previousPath, headings: await observeHeadings(page, snapshot) };
}

const failed = (path: string, status: number): SubmitOutcome => {
  const step: SubmissionStep = { path, status, navigated: false, headings: [] };
  return {
    ok: false,
    submitStep: step,
    confirmations: [],
    result: { path, status, headings: [], table: null },
    resultIsGet: false,
    destructiveConfirmation: false
  };
};

export async function submitForm(browser: Browser, plan: SubmitPlan): Promise<SubmitOutcome> {
  const context = await newScanContext(browser, plan.origin, plan.actionTimeoutMs);
  try {
    const page = await context.newPage();
    const response = await page.goto(`${plan.origin}${plan.form.pagePath}`, { waitUntil: 'load' });
    if (!response || response.status() >= 400) return failed(plan.form.pagePath, response?.status() ?? 0);

    for (const [key, value] of Object.entries(plan.values)) {
      const field = plan.form.fields[Number(key)];
      if (!field.target) return failed(plan.form.pagePath, 0);
      const locator = toLocator(page, field.target);
      if (field.kind === 'select') await locator.selectOption({ value });
      else await locator.fill(value);
    }

    let navigation = await clickAndWait(page, plan.form.submitTarget!, plan.actionTimeoutMs);
    let snapshot = await readSnapshot(page);
    const submitStep = await stepOf(page, plan.form.pagePath, navigation, snapshot);
    const confirmations: SubmitOutcome['confirmations'] = [];
    let previousPath = submitStep.path;
    let destructiveConfirmation = false;

    while (navigation.status < 400 && confirmations.length < plan.maxConfirmations) {
      const confirmation = snapshot.forms.length === 1 && isConfirmationForm(snapshot.forms[0]) ? snapshot.forms[0] : null;
      if (!confirmation || !confirmation.submit) break;
      // A harmless-looking form can lead to "Confirm deletion": never click that button.
      if (isDestructiveForm(confirmation) || snapshot.headings.some((heading) => containsDestructive(words(heading)))) {
        destructiveConfirmation = true;
        break;
      }
      const buttonTarget = await firstUnique(page, buttonCandidates(pageText(confirmation.submit.text), confirmation.submit.id));
      if (!buttonTarget) break;
      navigation = await clickAndWait(page, buttonTarget, plan.actionTimeoutMs);
      snapshot = await readSnapshot(page);
      const step = await stepOf(page, previousPath, navigation, snapshot);
      confirmations.push({ buttonTarget, step });
      previousPath = step.path;
    }

    const finalStep = confirmations.length > 0 ? confirmations[confirmations.length - 1].step : submitStep;
    const sameFormAgain = snapshot.forms.some((form) => formSignature(form) === plan.signature);
    const result: ObservedPage = {
      path: finalStep.path,
      status: navigation.status,
      headings: finalStep.headings,
      table: await observeTable(page, snapshot)
    };
    return {
      ok: navigation.status > 0 && navigation.status < 400 && !sameFormAgain && !destructiveConfirmation,
      submitStep,
      confirmations,
      result,
      resultIsGet: navigation.method === 'GET',
      destructiveConfirmation
    };
  } finally {
    await context.close();
  }
}
