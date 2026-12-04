# Requirements Document

## Introduction

The scanner ("summon", module `scanner` of `@seance/core`) drives a real Chromium browser through a legacy, server-rendered web application, discovers its forms and result pages, and emits a Spirit Manifest with one tool per flow. It is the producer of the contract that the MCP runtime executes.

The scanner is the most exposed part of Séance. It opens URLs on request, and everything it reads from a page is written by someone else. It therefore treats two things as hostile: the address it is asked to open, and the content of every page. It is deterministic: the same application state yields the same manifest bytes, apart from the injected creation time.

To learn what a form returns, the scanner submits it with synthetic values. This changes data in the target, so submission is an explicit choice of the caller, and destructive-looking forms are never submitted.

## Glossary

- **Scanner**: the `scanner` module of `@seance/core`, exposed as the subpath entry point `@seance/core/scanner` and the `summon` command.
- **Scan**: one call of `scan(options)`, from target validation to the returned manifest.
- **Start URL**: the URL the caller asks the Scanner to open first.
- **Target origin**: the scheme, host and port of the Start URL. Every request of a Scan must have this origin.
- **Target policy**: the caller's rule for which Target origins may be scanned: an explicit list of allowed origins, and an optional permission to scan public hosts.
- **Pinned address**: the IP address the Target host resolved to when the Scan started. Every connection of the Scan goes to this address.
- **Egress proxy**: an HTTP proxy, local to the Scan, through which the browser sends every request.
- **Page visit**: a GET navigation to a Target-origin URL and the snapshot of the resulting page.
- **Submission**: filling a form with synthetic values and clicking its submit button, followed by any confirmation steps.
- **Probe value**: a synthetic value the Scanner types or selects during a Submission.
- **Probe ID**: a string of letters that makes every Probe value of a Scan unique.
- **Confirmation page**: a page reached by a Submission whose only form has no fields a user fills in, only hidden fields and a submit button.
- **Result page**: the page reached at the end of a Submission, after any Confirmation pages.
- **Observation**: the facts a Scan collects (page snapshots, Submissions and their Result pages), before any manifest is built.
- **Scan warning**: a non-fatal finding with a stable code, returned with the result and sent as a progress event.
- Acceptance criteria use EARS notation: `THE <system> SHALL ...`, `WHEN <trigger>, THE <system> SHALL ...`, `WHILE <state>, ...`, `WHERE <feature>, ...`, `IF <unwanted condition>, THEN THE <system> SHALL ...`.

## Requirements

### Requirement 1: Target validation

**User Story:** As an operator of the hosted demo, I want the scanner to refuse addresses it was not told to trust, so that a scan request cannot reach internal networks or cloud metadata.

#### Acceptance Criteria

1. WHEN a Scan starts, THE Scanner SHALL validate the Start URL and the Target policy before it starts a browser, opens a proxy or sends any request.
2. IF the Start URL is not an absolute `http:` or `https:` URL, or contains user-info, THEN THE Scanner SHALL fail with the stable code `TARGET_INVALID`.
3. WHEN the Start URL is valid, THE Scanner SHALL resolve the Target host once and classify every resolved address as public, loopback, private (RFC 1918, shared address space and unique-local), link-local (including `169.254.169.254`), unspecified or reserved, treating an IPv4-mapped or NAT64 IPv6 address as its embedded IPv4 address.
4. WHERE the Target origin is on the policy's list of allowed origins, THE Scanner SHALL accept the Target whatever its address class.
5. WHERE the policy allows public hosts and the Target origin is not on the list, THE Scanner SHALL accept the Target only if every resolved address is public.
6. IF the Target is not accepted, or its host cannot be resolved, THEN THE Scanner SHALL fail with the stable code `TARGET_NOT_ALLOWED`.
7. THE Scanner SHALL choose the Pinned address deterministically from the resolved addresses (IPv4 before IPv6, then in ascending order).

### Requirement 2: Egress control

**User Story:** As a security reviewer, I want every request of a scan to be checked, including redirects and requests a page triggers, so that a hostile page cannot make the scanner reach another host.

#### Acceptance Criteria

1. THE Scanner SHALL send every browser request of a Scan through the Egress proxy, including requests to loopback addresses.
2. WHEN the Egress proxy receives a request, THE Egress proxy SHALL forward it only if its scheme is `http:` or `https:` and its host and port equal the Target origin's, and SHALL answer `403` otherwise.
3. THE Egress proxy SHALL connect only to the Pinned address and SHALL NOT resolve any host name.
4. WHEN a response redirects to another URL, THE Scanner SHALL check the next request against Requirement 2.2, because the browser sends it as a new request through the Egress proxy.
5. THE Egress proxy SHALL listen only on the loopback interface, on a port chosen by the operating system, and only for the duration of the Scan.
6. IF a single response exceeds the response size limit, or the Scan exceeds its total transfer limit, THEN THE Egress proxy SHALL close the connection.
7. WHEN the Egress proxy refuses a request, THE Scanner SHALL record a Scan warning `REQUEST_BLOCKED` naming the refused host.
8. THE Scanner SHALL run the browser with JavaScript disabled, service workers blocked, downloads disabled and no permissions, and SHALL skip image, font and media requests.

### Requirement 3: Crawl

**User Story:** As a developer, I want the scanner to find every page of the application that has a form, within fixed bounds, so that a scan always ends and never wanders.

#### Acceptance Criteria

1. THE Scanner SHALL visit pages breadth-first from the Start URL, following links in document order.
2. THE Scanner SHALL follow only links whose URL has the Target origin and an `http:` or `https:` scheme, and SHALL ignore the URL fragment.
3. THE Scanner SHALL NOT follow a link whose path or text contains a destructive or session-ending word (for example delete, remove, logout, sign out), or that points to a file that is not a web page.
4. THE Scanner SHALL visit each distinct path and query at most once per Scan.
5. THE Scanner SHALL stop following links when it reaches the page limit or the depth limit, and SHALL record a Scan warning `PAGE_LIMIT` or `DEPTH_LIMIT`.
6. IF a page answers with status 400 or above, or is not HTML, THEN THE Scanner SHALL skip it and record a Scan warning `PAGE_SKIPPED`.
7. IF the Start URL cannot be loaded, answers with status 400 or above, or is not HTML, THEN THE Scanner SHALL fail with the stable code `TARGET_UNREACHABLE`.
8. WHEN the scan time limit is reached, THE Scanner SHALL stop visiting and submitting, build the manifest from what it has observed, and record a Scan warning `TIME_LIMIT`.
9. WHEN a Submission lands on a page loaded with GET, THE Scanner SHALL add that page's path to the pages to visit, one level deeper than the form's page.

### Requirement 4: Page observation

**User Story:** As a developer, I want the scanner to read forms and tables the way a person sees them, so that the tools it emits match the page.

#### Acceptance Criteria

1. WHEN the Scanner visits a page, THE Scanner SHALL record its path, status, title, headings, same-origin links, forms and content tables.
2. FOR each form, THE Scanner SHALL record its method, its fields in document order, the number of hidden fields and its submit button.
3. FOR each field, THE Scanner SHALL record its name, control kind, input type, accessible label, whether it is required, and the attributes `maxlength`, `minlength`, `pattern`, `min`, `max`, `step` and `placeholder`, and, for a select, its options.
4. THE Scanner SHALL treat a table as a content table only if it contains no other table and no form control.
5. THE Scanner SHALL classify a content table as a row table when it has a header row, and as a field table when every row has exactly two cells and there is no header row.
6. THE Scanner SHALL normalize every text it reads (collapse whitespace, trim, remove control characters) and SHALL treat it as data, never as instructions or code.
7. IF a page is larger than the page size limit, THEN THE Scanner SHALL skip it and record a Scan warning `PAGE_SKIPPED`.

### Requirement 5: Form submission

**User Story:** As a developer, I want the scanner to try each form once with safe synthetic values, so that it learns what the form returns without me writing anything.

#### Acceptance Criteria

1. THE Scanner SHALL submit forms only WHERE the caller sets `submitForms: true`; the option has no default.
2. THE Scanner SHALL NOT submit a form whose heading, submit text, `action` address, field names, or hidden field names and values contain a destructive word, and SHALL record a Scan warning `DESTRUCTIVE_FORM_SKIPPED`.
3. THE Scanner SHALL derive every Probe value deterministically from the field, the Probe ID and the values already used in the Scan, and every text Probe value SHALL contain the Probe ID.
4. WHEN a field has the same name as a field submitted earlier in the Scan, THE Scanner SHALL reuse the earlier Probe value, so that a search can find a record the Scan created.
5. WHEN choosing an option of a select, THE Scanner SHALL prefer the first non-empty option that differs from the preselected option and from the values of the other fields of the same Submission.
6. THE Scanner SHALL first fill only required fields and fields with a reused value; IF that Submission ends with status 400 or above or shows the same form again, THEN THE Scanner SHALL try once more with every field filled.
7. THE Scanner SHALL submit forms that change data before forms that only read data, in order of discovery within each group.
8. WHEN a Submission reaches a Confirmation page, THE Scanner SHALL click its submit button and continue, up to three Confirmation pages; IF the Confirmation form or any heading of the page contains a destructive word, THEN THE Scanner SHALL NOT click it, SHALL mark the Submission failed, and SHALL record a Scan warning `DESTRUCTIVE_FORM_SKIPPED`.
9. THE Scanner SHALL stop submitting at the submission limit and record a Scan warning `SUBMISSION_LIMIT`.
10. THE Scanner SHALL NOT write Probe values to logs or progress events.

### Requirement 6: Flows and tools

**User Story:** As an AI agent, I want one tool per user task, including tasks that pass through a confirmation page, so that I call one tool to get one thing done.

#### Acceptance Criteria

1. THE Scanner SHALL emit one tool for each form that has at least one supported field and a submit button, found on a page loaded with GET, and whose Submission reached a Result page with a content table.
2. THE Scanner SHALL emit a form that leads through Confirmation pages as one tool whose steps click each confirmation button in order.
3. THE Scanner SHALL NOT emit a tool for a form without fillable fields.
4. WHEN two forms have the same signature (method, field names, submit text), THE Scanner SHALL keep only the first one found, which has the shortest crawl path from the Start URL, and SHALL record a Scan warning `DUPLICATE_FORM`.
5. IF a form has a required field the Scanner cannot fill (checkbox, radio, file, password, color, image), THEN THE Scanner SHALL skip the tool and record a Scan warning `UNSUPPORTED_FIELD`.
6. IF a Submission fails, or its Result page has no content table, THEN THE Scanner SHALL skip the tool and record a Scan warning `SUBMISSION_FAILED` or `NO_RESULT`.
7. THE Scanner SHALL emit tools in the order their forms were discovered.

### Requirement 7: Locators

**User Story:** As a maintainer of the runtime, I want every locator in the manifest to match exactly one element on the real page, so that tool calls never guess.

#### Acceptance Criteria

1. THE Scanner SHALL try accessible locators (role, label, text) before CSS, in a fixed order per element kind: fields label, role, CSS; buttons role, CSS; headings role; tables role, CSS.
2. THE Scanner SHALL accept a candidate only after counting, on the live page, that it matches exactly one element.
3. THE Scanner SHALL build a CSS candidate only from element ids, classes, names and nesting, escaping every page-provided value, and SHALL never build one from free text.
4. IF no candidate matches exactly one element, THEN THE Scanner SHALL treat the element as unaddressable: a field or button makes its tool skipped with a Scan warning `UNADDRESSABLE_ELEMENT`; a heading or table is ignored.
5. THE Scanner SHALL map a target to Playwright exactly as the runtime does (`getByRole`, `getByLabel`, `getByText`, `locator`), through one exported function.

### Requirement 8: Input schemas

**User Story:** As an AI agent, I want each tool's input schema to describe what the form accepts, so that my calls are valid before they reach the page.

#### Acceptance Criteria

1. THE Scanner SHALL name each input property after the field's `name` when it is a valid property name, otherwise after its label, and SHALL make names unique within a tool.
2. THE Scanner SHALL infer the type and constraints of each property only from the field's attributes: `select` options become `enum`, `number` and `range` become `integer` or `number` with integer bounds, `email`, `url` and `date` become string formats, `maxlength` and `minlength` become length bounds, and `pattern` becomes an anchored pattern when it compiles.
3. WHEN a field's label or placeholder contains a date mask such as `dd/mm/yyyy`, THE Scanner SHALL add the matching pattern and mention the mask in the description.
4. THE Scanner SHALL give every property a description built from its label, and for a select, the option values with their visible texts.
5. THE Scanner SHALL list a property as required only when the field is required, or when its value is part of the form page's address.
6. THE Scanner SHALL NOT emit `anyOf`.

### Requirement 9: Output schemas

**User Story:** As an AI agent, I want each tool to return typed data read from the result page, so that I can use the answer without parsing HTML.

#### Acceptance Criteria

1. WHEN the Result page has a field table, THE Scanner SHALL emit an `extractFields` step and one string output property per row label.
2. WHEN the Result page has a row table, THE Scanner SHALL emit an `extractTable` step and one list output property whose rows have one string property per column header.
3. THE Scanner SHALL use the first content table of the Result page that has a unique locator.
4. THE Scanner SHALL name an output property after the input property with the same label when one exists in the Scan, otherwise after the label in camel case, and SHALL make names unique.
5. THE Scanner SHALL name a list property after the last word of the tool name when it is plural, otherwise `rows`.
6. WHERE a tool does not change data, THE Scanner SHALL set `onMissing: "empty"` on its `extractTable` step.

### Requirement 10: Addresses and waits

**User Story:** As a maintainer of the runtime, I want paths in the manifest to stand for any record, not the record the scanner happened to create, so that tools work for every input.

#### Acceptance Criteria

1. WHEN a form page's address contains a Probe value from an earlier Submission, THE Scanner SHALL replace it with a placeholder and add a required input property with the earlier field's schema.
2. WHEN a page reached by a Submission has an address containing values of that Submission's required inputs, THE Scanner SHALL replace each such path segment or query value with the input's placeholder.
3. IF an address contains a segment the Scanner cannot attribute (a Probe ID it cannot map, a number, or a long hexadecimal or UUID value), THEN THE Scanner SHALL treat the address as dynamic.
4. IF a form page's address is dynamic, THEN THE Scanner SHALL skip the tool and record a Scan warning `UNADDRESSABLE_FORM`.
5. WHEN a step navigates to a different address that is not dynamic, THE Scanner SHALL emit `waitForUrl` with its template; WHEN the address does not change, THE Scanner SHALL emit `waitForVisible` on the Result page's first heading with a unique locator that the form page does not have.
6. IF the serialized manifest contains the Probe ID, THEN THE Scanner SHALL drop the affected tool and record a Scan warning `PROBE_VALUE_LEAK`.

### Requirement 11: Names and descriptions

**User Story:** As an AI agent, I want tool names that say what a tool does, so that I pick the right one.

#### Acceptance Criteria

1. THE Scanner SHALL name a tool in snake_case, verb first, from the first of these texts that starts with a known verb and has at least two words: the submit button text, then the nearest heading before the form.
2. IF no text qualifies, THEN THE Scanner SHALL name the tool from a verb found in those texts, or from `submit` for a form that changes data and `query` otherwise, followed by the words of the form page's path.
3. THE Scanner SHALL make tool names unique by adding `_2`, `_3` in emission order, and SHALL keep them within 64 characters.
4. THE Scanner SHALL NOT use a language model or any network service to name or describe tools.
5. THE Scanner SHALL compose tool and property descriptions from fixed templates and quoted page text capped in length.

### Requirement 12: Data changes

**User Story:** As an AI agent, I want to know which tools change data, so that I ask before calling them.

#### Acceptance Criteria

1. THE Scanner SHALL mark a tool `mutating: false` when its form uses GET or its name starts with a read verb (for example search, find, list, view), and `mutating: true` otherwise.

### Requirement 13: Manifest emission and determinism

**User Story:** As a developer, I want the same application to produce the same manifest, so that a manifest can be reviewed and diffed.

#### Acceptance Criteria

1. THE Scanner SHALL take `generatedAt` from the caller or from an injectable clock, and SHALL set `scanner` to `seance-scanner` and the package version.
2. THE Scanner SHALL set `target.baseUrl` to the Target origin and `target.name` to the caller's name, otherwise the start page's title up to the first separator, otherwise the host.
3. THE Scanner SHALL serialize the manifest with `serializeManifest` and validate it with `parseManifest` before returning it.
4. WHEN two Scans run against the same application state with the same `generatedAt`, THE Scanner SHALL return byte-identical manifests, whatever their Probe IDs.
5. IF the Scan observes no tool, THEN THE Scanner SHALL fail with the stable code `NO_TOOLS_FOUND` and include the Scan warnings.

### Requirement 14: Progress and warnings

**User Story:** As a user of the dashboard, I want to watch a scan happen, so that I see what it found and why it skipped something.

#### Acceptance Criteria

1. WHERE the caller passes `onProgress`, THE Scanner SHALL call it in order with events for scan start, page visited, form found, form submitted, tool emitted, warning and scan finished.
2. THE Scanner SHALL include in events only paths, counts, names, status codes and warning codes, never Probe values or page text beyond tool names.
3. THE Scanner SHALL return every Scan warning with a stable code, a message and, where relevant, the path.
4. WHERE the caller passes an `AbortSignal`, THE Scanner SHALL stop when it is aborted, release the browser and the proxy, and fail with the stable code `SCAN_ABORTED`.
5. THE Scanner SHALL close the browser and the Egress proxy when a Scan ends, whatever the outcome.

### Requirement 15: Command line

**User Story:** As a developer, I want to summon a manifest from my terminal, so that I can try Séance on my own legacy application.

#### Acceptance Criteria

1. THE Scanner SHALL provide a `summon` command that takes the Start URL and the options `--allow-origin <origin>` (repeatable), `--allow-public`, `--submit-forms`, `--out <file>`, `--max-pages <n>` and `--generated-at <instant>`.
2. THE command SHALL also read allowed origins from the environment variable `SEANCE_ALLOWED_TARGETS` (comma-separated), the same variable the runtime uses.
3. THE command SHALL write the manifest to the output file or standard output, and progress and warnings to standard error.
4. IF the arguments are invalid, THEN THE command SHALL exit with status 2; IF the Scan fails, THEN it SHALL print the error code and exit with status 1.

### Requirement 16: Quality

**User Story:** As a maintainer, I want the scanner verified by fast checks and by scans of the real application, so that it keeps working.

#### Acceptance Criteria

1. THE Scanner SHALL keep observation (browser) and compilation (pure functions from Observations to a manifest) in separate modules, and only the browser modules SHALL import Playwright.
2. THE Scanner SHALL have a fast test suite without a browser and a slow suite (`*.integration.test.ts`) that scans the real legacy application with few runs.
3. THE Scanner SHALL be exported from the subpath entry point `@seance/core/scanner`, so that the main entry point `@seance/core` stays free of Node and browser imports.
