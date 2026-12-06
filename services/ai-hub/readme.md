# Ruby AI Hub MVP

The AI Hub starts with one WSIAT capability, `wsiat.document-classification`.
The local fixture adapter accepts a built-in document ID and returns a suggestion
for a reviewer to confirm. Start it with `pnpm build` and `pnpm start` from this
directory.

```sh
curl -X POST http://127.0.0.1:8796/v1/capabilities/wsiat.document-classification \
  -H 'X-Ruby-Demo-Document: clinic'
```

The loopback service uses a fixed fictional tenant. Ruby writes metadata for
successful and blocked calls to a local NDJSON file. Set `RUBY_AI_USAGE_FILE`
to choose its path. The fixture adapter incurs no provider usage.

## MVP checklist

- [x] Define the first capability and a fixture response with a reviewer confirmation requirement.
- [x] Record request ID, capability, policy version, outcome and timing in a Ruby-owned local ledger.
- [x] Show fixture suggestions on built-in WSIAT citations through the authenticated local demo.
- [x] Classify the registered fictional consultation PDF via the Hub and retain its request ID after reviewer confirmation.
- [x] Offer five fictional PDFs across all four document types for end-to-end register review.
- [x] Add a fictional sample directly from the catalogue through the same validation and duplicate checks as a PDF upload.
- [x] Add all fictional PDFs in one action, reporting additions, duplicates, and failed files without losing successful registrations.
- [x] Request suggestions in sequence for registered samples awaiting review, stop on a Hub policy block, and leave each type for manual confirmation.
- [x] Restore pending sample suggestions after reload without saving the classification or repeating a Hub call.
- [ ] Connect general registered PDFs and production Ruby identity to the classification workflow.
- [x] Add an opt-in OpenAI adapter with structured output validation and token usage logging for fictional fixtures.
- [x] Enforce a daily OpenAI attempt cap for the single-process demo, including across restarts with the same ledger.
- [x] Show authenticated daily demo volumes, reported tokens, and provider cap usage from the Ruby ledger.
- [x] Look up an authenticated demo request by ID and inspect its policy, outcome, and available usage metadata.
- [x] List the WSIAT classification capability with lifecycle, active technology, policy, and review requirements.
- [ ] Reconcile the cross-product capability inventory against implemented code.
- [x] Estimate USD provider cost from reported tokens and configured rates. Store the applied rates with each estimate.
- [x] Record cached input token counts and apply an optional separate cached input rate.
- [ ] Reconcile provider invoices and account for other discounted token rates.
- [x] Download a demo usage summary CSV for an inclusive UTC date range.
- [x] Pause WSIAT classification centrally, retain manual review, and record the policy block.
- [x] Break down exported usage by adapter and configured model, using historical ledger values.
- [x] Trace the provider-reported model, response ID, request ID, and HTTP status when supplied.
- [x] Record provider call latency and report average, maximum, and sample count by day and CSV range.
- [x] Record specific provider failure reasons without storing response bodies.
- [x] Run repeatable integration checks for classification, policy blocking, and usage reporting.
- [x] Evaluate five fictional records across all four document types and link results to Ruby request traces.
- [x] Show a warning as provider attempts approach the daily cap and refresh it after a suggestion request.
- [x] Record accepted or corrected classifications against a traced demo suggestion.
- [x] Report accepted and corrected suggestions by feedback date in daily usage and CSV, grouped by adapter and model when selected.
- [x] List up to 20 recent suggestions awaiting feedback and open their request traces from the queue.
- [x] Separate evaluation calls from reviewer feedback and group usage CSV by request origin.
- [x] Show an optional daily USD estimate warning and disclose how many completed calls were priced.
- [x] Optionally stop new provider dispatch after recorded daily cost estimates reach a configured amount.
- [x] Keep the Hub request and suggested type with a confirmed or corrected registration and open its feedback trace from the register.
- [ ] Verify an approved model with a live provider call.
- [ ] Apply authenticated tenant policy, durable usage storage and an enforceable spending limit before processing customer records.
- [ ] Verify Usage Panda API and licensing. Add supplementary integration after native accounting.

## Run the local WSIAT integration

Set `RUBY_WSIAT_DEMO_PASSWORD`, start the built service, and open
`http://127.0.0.1:8796/` with username `reviewer` and that password. Open a
built-in source citation and select **Get AI Hub fixture suggestion**.
The same-origin request sends only the fictional source ID. The suggestion is
displayed for review. It does not write a document type to the register.
Without a demo password, the service runs in its original fixture API mode.

## Optional OpenAI fixture mode

Set `RUBY_AI_ADAPTER=openai`, `RUBY_AI_OPENAI_MODEL` to an approved Responses
API model with structured output support, and supply `OPENAI_API_KEY` through
the server environment. The local demo password is required in this mode.
Only built-in fictional text reaches the provider. Ruby records an attempt
before dispatch and records the outcome and available token metadata afterward.
The request uses provider storage opt-out and the local ledger holds metadata.
Set `RUBY_AI_DAILY_ATTEMPT_LIMIT` to a positive integer. The cap resets at
midnight UTC, counts started attempts even if a provider call fails, and uses
the same ledger across restarts. Run one Hub process per demo ledger. This is
an attempt cap. Dollar budgets and multi-instance reservations remain open.
Live calls may incur charges. The fixture adapter remains the default.

To exercise the register, expand **Download fictional PDFs for AI Hub review**
in the local demo. Add a sample directly to the register or download it and
register it as a file. Select **Get AI Hub suggestion** on that row, then
**Save document type** to confirm. The browser checks the PDF fingerprint
before showing the control and sends only the known fixture ID to the Hub.
The request ID and suggested type are stored with the reviewed registration,
including reviewer overrides, and included in the case JSON export. **Open saved
Hub request** opens the trace and preselects the saved reviewer type for feedback.


To enable cost estimates, set both `RUBY_AI_INPUT_USD_PER_MILLION` and
`RUBY_AI_OUTPUT_USD_PER_MILLION` to the rates for the configured model. Ruby
records the rates used when computing each estimate. The daily panel totals
only priced requests with reported usage and displays the count. The estimate
rounds each request to the nearest millionth of a US dollar. Optionally set
`RUBY_AI_CACHED_INPUT_USD_PER_MILLION` to price cached input separately. In that
mode, responses without a valid cache count retain their token totals and
omit the cost estimate.

Set `RUBY_AI_WSIAT_CLASSIFICATION_ENABLED=false` and restart the Hub to pause
suggestions. Manual classification remains available. A blocked request
appears in the usage report and request trace as `capability_disabled`.

Run `npm test` from this directory after installing workspace dependencies to test the local HTTP workflow with a
simulated provider. The suite needs no real credentials.

## Classification evaluation

Build and start the password-protected local Hub, then run `npm run evaluate`
from this directory with the same demo password and port. The JSON report
compares five fictional fixtures with their expected labels. Each row includes
the Ruby request ID and any provider usage, latency, and estimated cost.
A mismatch, failure, or policy block makes the command exit nonzero.

The fixture adapter exercises the workflow. Use `npm run evaluate -- --live`
only when intentionally evaluating an approved OpenAI model. Each dispatched
fixture consumes one attempt under the existing daily cap. These small,
prepared fixtures are a smoke check for model setup and output handling.

The local usage panel warns at 80% of the daily attempt limit by default.
Set `RUBY_AI_DAILY_ATTEMPT_WARNING_PERCENT` to adjust that threshold.

For a new successful suggestion, select **Find request**, choose the reviewed
document type, and select **Record Hub feedback**. This adds a review record to
the Hub trace. Saving the document type in the register is a separate action.
Each request accepts one feedback decision. Run a new suggestion to record
another decision. Feedback stays in Ruby and does not count toward usage.

Set `RUBY_AI_DAILY_COST_WARNING_USD` to show an informational warning once
the UTC day's recorded cost estimates reach that amount. The calculation
covers completed calls with recorded prices. The provider-attempt cap is the
enforced limit in this demo.

Set `RUBY_AI_DAILY_COST_STOP_USD` alongside the standard token rates to block
new OpenAI calls once the current UTC day's recorded estimates reach that
amount. The Hub still enforces the daily attempt cap. Already dispatched
calls may finish above the stop amount, and calls without a usable estimate
are absent from the cost total. A hard spend limit requires a provider-side
budget or a separate reservation design. Manual review and fixture mode
remain available.
