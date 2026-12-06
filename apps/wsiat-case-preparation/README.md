# WSIAT case preparation vertical

This isolated prototype explores the source-linked evidence review workflow for
RFB-WSIAT-ITS-2026-001 (tender_22406). Run
`python3 -m http.server 8764 --bind 127.0.0.1` from this directory and open
`http://localhost:8764/` in the same environment.

The fictional bilingual fixture pairs prepared observations with exact pages in
a searchable case PDF. The PDF contains a linked index, bookmarks, and page
stamps. To regenerate it after changing the fixture, run
`python3 build_case_pdf.py` with ReportLab installed.

## Scope checklist

Update this checklist as work is implemented and verified. Unchecked items are
current planning scope. The official RFB, addenda, and portal forms govern
mandatory requirements, scoring, and deadlines.

### Case preparation and review

- [x] Standalone WSIAT vertical with a fictional English/French appeal file.
- [x] Prepared facts grouped by field, with the exact evidence excerpt and PDF page for each source.
- [x] Conflict detection that preserves competing values and their citations.
- [x] Record a source-backed reviewer selection or leave a conflict unresolved in the demo.
- [x] Restore demo conflict reviews after reload and display earlier choices with their citations in browser-local history.
- [x] Source record timeline ordered by recorded date.
- [x] Searchable fictional case PDF with a linked index, bookmarks, and numbered pages.
- [x] Register fictional PDFs with title, source, and optional document date. Reopen them from browser storage after reload.
- [x] Process selected built-in synthetic PDFs with embedded text extraction and Tesseract OCR for one English and one French scan.
- [x] Recognize a simulated handwritten date from an image-only sample and retain the conflicting consultation dates for review.
- [x] Validate selected findings against original pages and retain them in the register, evidence timeline, and indexed PDF factual summary.
- [x] Show case-level document, evidence, and open conflict counts and the local AI Hub governance settings.
- [x] Demonstrate rules-based diagnosis, body-part, and date extraction with citations, extractive record drafts, a case factual draft, and a visual dated timeline.
- [x] Sort registered PDF sources by document date, exclude reviewer-selected documents from the compiled PDF, and retain their originals in the TAR handoff.
- [ ] Intake of mixed digital and scanned case records, with processing status and errors.
- [ ] English/French OCR and handwriting recognition, with recognition quality checks.
- [x] Detect identical registered PDFs in the current demo case revision, including renamed copies.
- [x] Manually classify registered documents, leave uncertain documents marked Needs review, or record them as Other.
- [x] Filter the document register by saved type, including Needs review.
- [x] Suggest a document type from English or French title and filename cues when they agree on a single type. Save only after reviewer confirmation.
- [ ] Automated classification from document contents.
- [x] Save reviewer-entered excerpts and page links for registered PDFs. The reviewer supplies the page number.
- [ ] Automated fact extraction with source pages, including dates, diagnoses, and body parts.
- [ ] Server-backed reviewer corrections and access-controlled audit history that preserve original evidence.
- [x] Group saved evidence excerpts by registered PDF in a case-wide view with source metadata and page links.
- [ ] Generate linked narrative summaries for individual records and the case as a whole.
- [x] Order reviewer-dated evidence notes chronologically and link each event to its PDF page.
- [x] Flag differing dates in the evidence timeline for notes that share a reviewer-entered event name. Preserve every source link.
- [x] Record a source-backed date choice or leave a timeline conflict unresolved, with local review history.
- [x] Flag timeline decisions for another review after evidence is added to the same event.
- [x] Capture an optional reviewer rationale with each conflict decision and display it in local history.
- [x] Show pending, unresolved, and newly flagged conflicts in a queue with navigation to each review form.
- [ ] Visual medical event timeline.
- [x] Print the browser-local case review with evidence excerpts, timeline, source references, and recorded review history.
- [x] Download a versioned JSON case snapshot with the register, cited notes, and conflict review history. Source PDFs are separate.
- [x] Download a TAR handoff containing the case snapshot, original fixture PDF, and registered PDFs with file paths for citations.
- [x] Build a combined source PDF with a clickable index and bookmarks from a fictional TAR export.
- [x] Include conflict decision history and rationales in the packet, with links to selected source pages.
- [x] Generate the indexed review PDF directly from the browser using bundled pdf-lib 1.17.1 (MIT).
- [x] Include saved document types, original Hub suggestions, and request IDs when available in both indexed PDF builders.
- [ ] Verify the review-ready PDF against the tender format in Adobe Acrobat Pro.

### Delivery and tender evidence

- [ ] Obtain the current portal package, addenda, buyer Q&A, response forms, and official deadlines.
- [ ] Map mandatory and scored clauses to owners, evidence, and gaps. Decide bid, partner, or no bid.
- [ ] Define and prove case-management API integration.
- [ ] Confirm hosting and data handling obligations. Design access controls, audit, retention, and security assessment evidence.
- [ ] Validate capacity, availability, and support commitments against the official clauses.
- [ ] Prepare implementation, training, maintenance, and support plans and CAD pricing.
- [ ] Run the tender demonstration and collect acceptance evidence using fictional records.
- [ ] Complete and validate the required portal submission envelopes.

Demo reviews are stored in the current browser by case revision and field. They are not a shared or tamper-evident audit log. Increment the case revision when changing evidence so old review choices cannot be applied to a new record. The fixture uses
prepared observations. The vertical has no real case data.

To combine sources from **Download review with PDFs (TAR)**, run
`python build_review_packet.py case-review.tar review-packet.pdf` with
`pypdf` and `reportlab` installed. The packet links source and evidence-note
rows to their pages. Out-of-range citations are marked in the index.
The packet also includes the review decisions and rationales from the JSON snapshot.

## Demo rehearsal

1. Register a fictional PDF and classify it.
2. Add two notes with the same event name, different dates, and valid source pages.
3. Open the conflict from the queue, select a cited date, and record the rationale.
4. Reload and choose **Download indexed review PDF**.
5. In Adobe Acrobat Pro, check the source bookmarks, each index link, and the
   recorded decision's link. Confirm the rationale appears in the packet.

The browser rehearsal verified the downloaded page count, bookmarks, rationale,
and citation destination. Adobe Acrobat Pro verification is still open.
The browser PDF index uses Helvetica with English and French text support.

## Bid demo processing

Run the password-protected local AI Hub and select **Process fictional appeal**.
The fixture processing requires Python 3, Poppler (`pdftotext` and `pdftoppm`),
and Tesseract with English and French language data. To use a separate
directory containing `fra.traineddata`, set `WSIAT_FRENCH_TESSDATA` to that
directory before starting the Hub. The six processing fixtures comprise three digital originals, two
image-only printed scans, and one image-only simulated handwritten entry.
The route only reads these shipped originals. The extracts and summaries are
rules-based drafts with source links. Check individual findings after reviewing
the original, then use **Add checked findings to case** to retain them and their
source pages. The handwriting example uses hand-drawn numeric strokes and
local Tesseract. General handwritten-note recognition, uploaded-file
processing, and live AI extraction remain open.

In the register, use **Exclude from consolidated PDF** and **Save document
type** to confirm an exclusion. Both indexed PDF builders place dated
register sources first and list reviewer exclusions in the index. The case
TAR retains all original PDFs and the exclusion decision.

### Bid rehearsal checkpoint

1. Add the five catalogue PDFs and request classification suggestions in fixture mode.
   Upload a renamed copy of one registered PDF and verify that the register
   reports it as a duplicate.
2. Review and save the inventory type with **Exclude from consolidated PDF** selected.
3. Process the fictional appeal. Inspect the English and French scan text and compare the excerpts with the original pages.
4. Add checked findings from the processed sources. Competing incident and consultation dates should appear in the conflict queue.
5. Review the date from the physiotherapy scan and record a rationale. Reload and confirm that the decision and notes remain.
6. Download the indexed PDF and TAR. Check the reviewed factual summary, source bookmarks, both scan links, exclusion entry, and conflict history. The excluded inventory original remains in the TAR.
7. Open the AI Hub configuration and capability registry, usage summary, and a request trace for the governance walkthrough.

The browser and Python builders were checked against the same rehearsal. The
rehearsal covers only the shipped synthetic inputs. Final Acrobat Pro review,
live AI extraction, representative handwriting validation, approved provider validation,
and official tender clause mapping remain open.
