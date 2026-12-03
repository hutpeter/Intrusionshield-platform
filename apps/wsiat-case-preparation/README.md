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
- [x] Record a source-backed reviewer selection or leave a conflict unresolved in the current session.
- [x] Source record timeline ordered by recorded date.
- [x] Searchable fictional case PDF with a linked index, bookmarks, and numbered pages.
- [ ] Intake of mixed digital and scanned case records, with processing status and errors.
- [ ] English/French OCR and handwriting recognition, with recognition quality checks.
- [ ] Duplicate detection, document classification, and reviewable handling of miscellaneous materials.
- [ ] Automated fact extraction with source pages, including dates, diagnoses, and body parts.
- [ ] Persistent reviewer corrections and audit history that preserve original evidence.
- [ ] Linked summaries for individual records and the case as a whole.
- [ ] Visual medical event timeline with source-page links and conflict indicators.
- [ ] Generate the review-ready PDF from processed inputs and verify the required format in Adobe Acrobat Pro.

### Delivery and tender evidence

- [ ] Obtain the current portal package, addenda, buyer Q&A, response forms, and official deadlines.
- [ ] Map mandatory and scored clauses to owners, evidence, and gaps. Decide bid, partner, or no bid.
- [ ] Define and prove case-management API integration.
- [ ] Confirm hosting and data handling obligations. Design access controls, audit, retention, and security assessment evidence.
- [ ] Validate capacity, availability, and support commitments against the official clauses.
- [ ] Prepare implementation, training, maintenance, and support plans and CAD pricing.
- [ ] Run the tender demonstration and collect acceptance evidence using fictional records.
- [ ] Complete and validate the required portal submission envelopes.

The current review choices are temporary and reset on reload. The fixture uses
prepared observations. The vertical has no real case data.
