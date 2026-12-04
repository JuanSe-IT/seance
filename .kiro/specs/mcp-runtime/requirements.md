# Requirements Document

## Introduction

The MCP runtime ("the medium", package `@seance/mcp-runtime`) turns a Spirit Manifest into a live MCP server. Each manifest tool becomes an MCP tool. Calling it runs the tool's steps in a real Chromium browser against the legacy web application and returns typed output. No language model is involved at run time: the same input drives the same steps every time.

This is the point where an AI agent operates a legacy system that has no API. The runtime therefore treats two things as hostile: the arguments an agent sends, and the text the legacy page returns. The manifest is trusted configuration, and it is the only source of selectors, paths and hosts.

The runtime also ships the exorcism command, which proves each tool works by calling it through a real MCP client against the running application.

## Glossary

- **Runtime**: the `@seance/mcp-runtime` package, including its server and command-line tool.
- **Manifest**: a Spirit Manifest validated by `@seance/core` (`parseManifest`).
- **Tool**: an entry of `Manifest.tools`, exposed as one MCP tool with the same name.
- **Target**: the legacy application, identified by the origin of `Manifest.target.baseUrl`.
- **Call**: one `tools/call` request for one Tool.
- **Executor**: the module that runs a Tool's steps for one Call and returns its output.
- **Call context**: the isolated browser context created for exactly one Call.
- **Call budget**: the per-Call timeout, measured from the moment the Call arrives, including time spent in the queue.
- **Failed Call result**: a `tools/call` response with `isError: true` and a JSON body with a stable error code.
- **Startup error**: a failure before the Runtime serves any request, reported on standard error with a stable code and a non-zero exit status.
- **Exorcism**: the verification command that calls every Tool through an MCP client and checks the result.
- **Fixture file**: a JSON file, keyed by Tool name, holding one valid input per Tool for the Exorcism.
- **Workspace configuration**: the files under `.kiro/` that register the Runtime and its limited agent in Kiro.
- Acceptance criteria use EARS notation: `THE <system> SHALL ...` (always), `WHEN <trigger>, THE <system> SHALL ...` (event), `WHILE <state>, ...` (state), `WHERE <feature>, ...` (optional feature), `IF <unwanted condition>, THEN THE <system> SHALL ...` (unwanted behavior).

## Requirements

### Requirement 1: Manifest loading

**User Story:** As an operator, I want the runtime to start only from a valid manifest, so that a broken contract never reaches an agent.

#### Acceptance Criteria

1. WHEN the Runtime starts, THE Runtime SHALL read the manifest file and validate it with `parseManifest` before it opens any transport or browser.
2. IF `parseManifest` throws a `ManifestError`, THEN THE Runtime SHALL print the error code (`MANIFEST_TOO_LARGE`, `MANIFEST_INVALID_JSON`, `MANIFEST_UNSUPPORTED_VERSION` or `MANIFEST_INVALID`) and, for each issue, its path and message to standard error, and exit with a non-zero status.
3. IF the manifest file cannot be read, THEN THE Runtime SHALL print a typed error with the stable code `MANIFEST_UNREADABLE` and exit with a non-zero status.
4. THE Runtime SHALL load the manifest once at startup and SHALL NOT reload it while it runs.
5. WHEN the manifest is valid, THE Runtime SHALL apply the target host policy (Requirement 2) before it opens any transport or browser.
6. IF an input `pattern` of the manifest can take super-linear time to match (as classified by the manifest contract, for example `^(a+)+$`), THEN THE Runtime SHALL refuse to start with `MANIFEST_INVALID` and name the pattern's path on standard error.

### Requirement 2: Target host policy

**User Story:** As a security reviewer, I want the runtime to refuse targets it was not told to trust, so that a manifest cannot turn the runtime into a request forwarder to internal networks.

#### Acceptance Criteria

1. WHEN the Runtime starts, THE Runtime SHALL resolve the hostname of `Manifest.target.baseUrl` and classify every resolved address as public, loopback, private (RFC 1918 and unique-local), link-local (including `169.254.169.254`) or unspecified, treating an IPv4-mapped IPv6 address as its embedded IPv4 address.
2. IF any resolved address is not public and the host is not explicitly allowed, THEN THE Runtime SHALL refuse to start with the stable code `TARGET_NOT_ALLOWED`.
3. WHERE the operator passes the `--allow-local-target <host>` flag naming the Target host, THE Runtime SHALL accept that host.
4. WHERE the environment variable `SEANCE_ALLOWED_TARGETS` lists allowed target origins, THE Runtime SHALL accept a Target whose origin is on that list.
5. THE Runtime SHALL accept only the `http:` and `https:` schemes for the Target.
6. THE Runtime SHALL take the host, scheme and port of every navigation only from `Manifest.target.baseUrl`, and SHALL NOT take them from any tool argument.
7. IF the hostname of the Target cannot be resolved, THEN THE Runtime SHALL refuse to start with the stable code `TARGET_NOT_ALLOWED`.
8. THE Runtime SHALL evaluate the target host policy once at startup, and the per-request origin restriction of Requirement 6.4 SHALL apply to every request after startup.

### Requirement 3: Tool catalog

**User Story:** As an AI agent, I want an accurate list of tools with typed schemas, so that I can call them correctly without guessing.

#### Acceptance Criteria

1. WHEN a client sends `tools/list`, THE Runtime SHALL return one entry per Tool, in manifest order, with the Tool's name and description.
2. THE Runtime SHALL return as each entry's `inputSchema` a schema deep-equal to `toMcpInputSchema(tool)`.
3. THE Runtime SHALL return each Tool's `outputSchema` unchanged from the manifest.
4. WHEN a Tool has `mutating: false`, THE Runtime SHALL set `readOnlyHint` to `true` on its annotations.
5. WHEN a Tool has `mutating: true`, THE Runtime SHALL set `readOnlyHint` to `false` on its annotations.
6. THE Runtime SHALL set `destructiveHint` to `false` and `openWorldHint` to `false` on every Tool's annotations.
7. THE Runtime SHALL expose only manifest Tools, and SHALL NOT expose the browser, the filesystem or a shell as MCP tools, resources or prompts.
8. THE Runtime SHALL return the same `tools/list` result for the whole lifetime of the process.

### Requirement 4: Input validation before any browser action

**User Story:** As a security reviewer, I want every argument validated before the browser starts, so that hostile or malformed input never reaches the legacy application.

#### Acceptance Criteria

1. WHEN a client sends `tools/call` for a name that is not a Tool, THE Runtime SHALL return an MCP protocol error and SHALL NOT start a browser.
2. WHEN a Call arrives, THE Runtime SHALL validate the arguments against the Tool's input schema, including `required`, `anyOf`, types, `enum`, `format`, bounds and `pattern`, before it acquires a browser or a concurrency slot.
3. IF the arguments fail validation, THEN THE Runtime SHALL return a Failed Call result with the code `INPUT_INVALID` that lists each failing property by name and rule, and SHALL NOT start a browser.
4. IF the arguments contain a property that the input schema does not declare, THEN THE Runtime SHALL fail validation with the code `INPUT_INVALID`.
5. THE Runtime SHALL check the length of every string argument against a global cap (default 1,000 characters, configurable) and against the schema's `maxLength` before it evaluates any `pattern`, so that a costly pattern never runs on an oversized value.
6. THE Runtime SHALL NOT echo a rejected argument value in an error message.
7. WHEN a Call omits the arguments, THE Runtime SHALL validate them as an empty object.
8. WHEN validation succeeds, THE Runtime SHALL substitute every path template of the Tool with `substitutePath` before it acquires a browser, and IF a substitution throws `PathSubstitutionError`, THEN THE Runtime SHALL return `INPUT_INVALID` and SHALL NOT start a browser.

### Requirement 5: Step execution

**User Story:** As an AI agent, I want each tool to run its recorded flow exactly, so that the legacy system behaves the same way on every call.

#### Acceptance Criteria

1. WHEN a Call passes validation, THE Executor SHALL run the Tool's steps in manifest order, one at a time, and SHALL stop at the first failing step.
2. WHEN a step is `goto`, THE Executor SHALL navigate to `baseUrl` plus the path produced by `substitutePath`.
3. IF a main-frame navigation, whether started by `goto` or by a `click`, answers with status 400 or above, THEN THE Executor SHALL fail the step with the code `HTTP_ERROR`.
4. IF a navigation cannot complete (network failure, blocked request or redirect off the Target origin), THEN THE Executor SHALL fail the step with the code `NAVIGATION_FAILED`.
5. WHEN a step is `fill`, THE Executor SHALL replace the content of the target field with the argument value, and WHEN the argument is optional and omitted, THE Executor SHALL skip the step.
6. WHEN a step is `select`, THE Executor SHALL choose the option whose `value` attribute equals the argument, and WHEN the argument is optional and omitted, THE Executor SHALL skip the step.
7. WHEN a step is `click`, THE Executor SHALL click the target and wait for any navigation it starts.
8. WHEN a step is `waitForUrl`, THE Executor SHALL wait until the page path and query equal the substituted path template.
9. WHEN a step is `waitForVisible`, THE Executor SHALL wait until the target is visible.
10. THE Executor SHALL resolve a target with `getByRole` for strategy `role`, `getByLabel` for `label`, `getByText` for `text`, and `locator` for `css`, honoring `name` and `exact`.
11. THE Executor SHALL use auto-waiting locators and SHALL NOT use fixed sleeps.
12. IF a target of a `fill`, `select`, `click`, `extractFields` or `extractTable` step matches no element within the step timeout, THEN THE Executor SHALL fail the step with the code `TARGET_NOT_FOUND`.
13. IF a target matches more than one element, THEN THE Executor SHALL fail the step with the code `TARGET_NOT_FOUND` and SHALL NOT act on any of them.
14. IF a `waitForUrl` or `waitForVisible` step does not complete within the step timeout, or any other step exceeds its timeout for a reason other than a missing target, THEN THE Executor SHALL fail the step with the code `STEP_TIMEOUT`.
15. WHEN a step is `extractFields`, THE Executor SHALL read the label/value rows of the target table and write each value to its output property, matching each row label exactly and case-sensitively after trimming, collapsing whitespace and removing one trailing colon.
16. WHEN a step is `extractTable`, THE Executor SHALL read one object per body row, matching columns by header with the same text normalization as Requirement 5.15, into the output list.
17. IF an extracted label, header or column is missing, or a cell cannot be converted by strict parsing to its declared output type, THEN THE Executor SHALL fail the step with the code `EXTRACT_MISMATCH`.
18. WHEN an `extractTable` target is absent and `onMissing` is `"empty"`, THE Executor SHALL produce an empty list.
19. WHEN a read-only Tool fails with `STEP_TIMEOUT` and the Call budget has time left, THE Runtime SHALL retry the whole Call once in a new Call context, and SHALL NOT retry a Call of a mutating Tool.
20. THE Executor SHALL trim and whitespace-collapse all text it reads from a page before it converts it.

### Requirement 6: Browser containment

**User Story:** As a security reviewer, I want each call isolated and confined to the target, so that one call cannot leak state or reach other systems.

#### Acceptance Criteria

1. THE Runtime SHALL run Chromium headless with the least privilege available, and SHALL document in the repository any sandbox restriction it must disable and the reason.
2. WHEN a Call starts, THE Runtime SHALL create a new Call context, and WHEN the Call ends by any path, THE Runtime SHALL close it.
3. THE Runtime SHALL NOT share cookies, storage or pages between Call contexts.
4. THE Runtime SHALL abort every request of a Call context whose origin differs from the Target origin, including redirects and sub-resources, and SHALL abort every request whose scheme is not `http:` or `https:`.
5. THE Runtime SHALL deny downloads, permission prompts and new windows in every Call context.
6. THE Runtime SHALL apply a per-step timeout (default 10 seconds, maximum 30 seconds) and a per-Call timeout (default 45 seconds, maximum 120 seconds), both configurable, and SHALL reject a configured value above its maximum as a usage error.
7. IF the Call budget elapses, THEN THE Runtime SHALL stop the Call, close its Call context and return `STEP_TIMEOUT`.
8. IF the browser process exits or crashes during a Call, THEN THE Runtime SHALL fail that Call with the code `NAVIGATION_FAILED` and SHALL start a new browser for the next Call.
9. WHEN the Runtime shuts down, THE Runtime SHALL close the browser and every open Call context.
10. WHEN the Runtime starts, THE Runtime SHALL launch the browser and open and close one Call context before it opens any transport, and IF that fails, THEN THE Runtime SHALL refuse to start with the stable code `BROWSER_UNAVAILABLE`.
11. IF the browser fails to launch, THEN THE Runtime SHALL log one line with a cause that contains no URLs, tool arguments or page text, and SHALL name the sandbox as the cause when the browser reports that its sandbox cannot start.

### Requirement 7: Concurrency and queueing

**User Story:** As an operator on a small host, I want a hard cap on simultaneous browsers, so that a burst of calls cannot exhaust memory.

#### Acceptance Criteria

1. THE Runtime SHALL run at most 2 Calls at the same time, and this limit SHALL be configurable.
2. WHEN more Calls arrive than the limit allows, THE Runtime SHALL queue them in arrival order, up to a bounded queue length (default 8, configurable).
3. IF the queue is full, THEN THE Runtime SHALL return a Failed Call result with the code `BUSY` immediately and SHALL NOT start a browser.
4. WHEN a Call finishes, fails or times out, THE Runtime SHALL release its slot.
5. THE Runtime SHALL count time spent in the queue against the Call budget.
6. IF the Call budget elapses while a Call is queued, THEN THE Runtime SHALL remove it from the queue, return `STEP_TIMEOUT` and SHALL NOT start a browser for it.

### Requirement 8: Results and error reporting

**User Story:** As an AI agent, I want typed, validated results and stable error codes, so that I can tell success from failure and react to each failure kind.

#### Acceptance Criteria

1. WHEN a Call succeeds, THE Runtime SHALL validate the produced output against the Tool's `outputSchema`.
2. WHEN the output is valid, THE Runtime SHALL return it as `structuredContent` and as a JSON text block with the same content.
3. IF the produced output is not valid against `outputSchema`, THEN THE Runtime SHALL return a Failed Call result with the code `OUTPUT_INVALID` and SHALL NOT return the invalid data.
4. WHEN a step fails, THE Runtime SHALL return a Failed Call result whose JSON body contains `tool`, `stepIndex`, `action`, `code` and `message`.
5. THE Runtime SHALL use only these error codes for Failed Call results: `INPUT_INVALID`, `STEP_TIMEOUT`, `TARGET_NOT_FOUND`, `NAVIGATION_FAILED`, `HTTP_ERROR`, `EXTRACT_MISMATCH`, `OUTPUT_INVALID`, `BUSY`.
6. THE Runtime SHALL build every error message from fixed text plus the tool name, step index, action and code, and SHALL NOT include page text or argument values.
7. THE Runtime SHALL NOT report a failed Call as a success. WHEN the legacy application rejects an action (for example a duplicate document number), THE Runtime SHALL return a Failed Call result.
8. WHEN a Failed Call result is not caused by a step (`INPUT_INVALID`, `BUSY`, `OUTPUT_INVALID`, or `STEP_TIMEOUT` while queued or at the Call budget), THE Runtime SHALL return a JSON body with `tool`, `code` and `message`, and SHALL omit `stepIndex` and `action` unless a step was running.
9. IF an unexpected exception occurs during a Call, THEN THE Runtime SHALL return a Failed Call result with a code from Requirement 8.5 and SHALL NOT return a stack trace.

### Requirement 9: Untrusted page data

**User Story:** As a security reviewer, I want everything read from the legacy page treated as data, so that page content cannot steer the agent or the runtime.

#### Acceptance Criteria

1. THE Runtime SHALL return text read from a page only as values of declared output properties.
2. THE Runtime SHALL cap the length of each extracted string (default 2,000 characters), the number of rows of each extracted list (default 1,000) and the total size of one result (default 256 KiB), and IF a cap is exceeded, THEN THE Runtime SHALL return `OUTPUT_INVALID` instead of a truncated result.
3. THE Runtime SHALL NOT evaluate, execute or follow instructions found in page text, and SHALL NOT use page text as a selector, path or host.
4. THE Runtime SHALL take every selector, path and host only from the validated manifest, and SHALL use tool arguments only as values to type, select or substitute into path templates.

### Requirement 10: Transports

**User Story:** As a user of Kiro and other MCP clients, I want to connect over stdio locally and over HTTP when hosted, so that the same server works in both places.

#### Acceptance Criteria

1. WHERE the operator starts the Runtime in stdio mode, THE Runtime SHALL speak MCP over standard input and output.
2. WHILE in stdio mode, THE Runtime SHALL write logs only to standard error and SHALL write only MCP messages to standard output.
3. WHERE the operator passes an HTTP port, THE Runtime SHALL serve MCP over Streamable HTTP at the path `/mcp`.
4. THE Runtime SHALL NOT implement the deprecated HTTP+SSE transport.
5. WHEN a request to `/mcp` uses an unsupported method, THE Runtime SHALL answer with HTTP status 405 and a JSON-RPC error body.
6. IF an HTTP request body exceeds 64 KiB, THEN THE Runtime SHALL answer with HTTP status 413 and a JSON-RPC error body without processing it.
7. WHERE the Runtime listens over HTTP, THE Runtime SHALL bind to the loopback interface unless the operator names another interface.
8. WHEN a client sends `GET /health` and the server is ready, THE Runtime SHALL answer with status 200 and a body that contains no tool inputs and no manifest content.
9. THE Runtime SHALL handle each HTTP request to `/mcp` independently, without a session that carries state between requests.
10. IF a request targets a path other than `/mcp` and `/health`, THEN THE Runtime SHALL answer with HTTP status 404.

### Requirement 11: Logging and privacy

**User Story:** As a data protection reviewer, I want logs without personal data, so that a real deployment does not leak what agents type.

#### Acceptance Criteria

1. THE Runtime SHALL log, for each Call, only the tool name, the duration, the outcome and the error code.
2. THE Runtime SHALL NOT log tool arguments, extracted values or page text.
3. THE Runtime SHALL NOT log secrets or environment variable values.
4. THE Runtime SHALL NOT include an argument value, extracted value or page text in any Startup error or log line produced while handling a Call.

### Requirement 12: Command-line interface

**User Story:** As an operator, I want two simple commands, so that I can serve a manifest and verify it.

#### Acceptance Criteria

1. WHEN the operator runs `seance serve --manifest <file>`, THE Runtime SHALL serve the manifest over stdio.
2. WHEN the operator adds `--http <port>`, THE Runtime SHALL serve it over Streamable HTTP as defined in Requirement 10.
3. WHEN the operator runs `seance exorcise --manifest <file>`, THE Runtime SHALL run the Exorcism defined in Requirement 13.
4. IF an argument is missing, unknown or has an invalid value, THEN THE Runtime SHALL print a usage message to standard error with the stable code `USAGE` and exit with a non-zero status.
5. WHEN the Runtime receives SIGINT or SIGTERM, THE Runtime SHALL shut down as defined in Requirement 6.9 and exit with status 0.
6. WHERE the operator passes limits for concurrency, queue length, step timeout or Call timeout, THE Runtime SHALL apply them as defined in Requirements 6 and 7.

### Requirement 13: Exorcism verification

**User Story:** As a maintainer, I want one command that proves each tool works against the real application, so that I can trust the manifest before an agent uses it.

#### Acceptance Criteria

1. WHEN the Exorcism runs, THE Runtime SHALL start the server over stdio as a child process and connect to it with a real MCP client.
2. THE Runtime SHALL, for each Tool, build one valid input from the Fixture file, and SHALL fail that Tool with the code `FIXTURE_MISSING` when the Fixture file has no entry for it.
3. THE Runtime SHALL call each Tool through the MCP client and check that the result is not an error and that `structuredContent` is valid against the Tool's `outputSchema`.
4. THE Runtime SHALL support a unique-value token in fixtures, replaced by a fresh value for each run, so that mutating Tools can run repeatedly against one application.
5. THE Runtime SHALL write `exorcism-report.json` with one entry per Tool containing the tool name, `pass`, `fail` or `skipped`, the duration in milliseconds and the error code, if any.
6. THE Runtime SHALL write the report in a deterministic key order, and SHALL NOT include tool inputs or extracted values.
7. IF any Tool fails, THEN THE Runtime SHALL exit with a non-zero status after it has run every Tool.
8. WHERE the manifest contains mutating Tools, THE Runtime SHALL run them only when the operator passes the `--include-mutating` flag, and SHALL report them as `skipped` otherwise.
9. WHEN the Exorcism finishes, THE Runtime SHALL stop the child process and close its connection, whether the Tools passed or failed.
10. IF the Fixture file cannot be read or is not valid JSON, THEN THE Runtime SHALL print a Startup error with a stable code and exit with a non-zero status before it calls any Tool.

### Requirement 14: Kiro connection

**User Story:** As a Kiro user, I want the workspace to register the runtime and a limited agent, so that Kiro's agent can operate the legacy system and nothing else.

#### Acceptance Criteria

1. THE Workspace configuration SHALL contain `.kiro/settings/mcp.json` registering the Runtime in stdio mode on the reference manifest, using relative paths only and no secrets.
2. THE registration SHALL list only the names of read-only Tools in `autoApprove`, so that mutating Tools ask for confirmation.
3. THE Workspace configuration SHALL contain a custom agent that can use only the Runtime's tools, with no shell and no file-write capability.
4. THE names and descriptions of the registration and the agent SHALL state their function only.
5. IF relative paths do not resolve in Kiro, THEN THE registration SHALL use an `npm run -w @seance/mcp-runtime` command instead.
