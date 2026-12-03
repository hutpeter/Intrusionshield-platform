# WSIAT case preparation vertical

This isolated prototype explores the source-linked evidence review workflow for
RFB-WSIAT-ITS-2026-001 (tender_22406). Run
`python3 -m http.server 8764 --bind 127.0.0.1` from this directory and open
`http://localhost:8764/` in the same environment.

The fictional bilingual fixture pairs prepared observations with exact pages in
a searchable case PDF. The PDF contains a linked index, bookmarks, and page
stamps. To regenerate it after changing the fixture, run
`python3 build_case_pdf.py` with ReportLab installed.

This slice exercises review of prepared observations and conflicting source
values. Automated ingestion, OCR, AI extraction, reviewer edits, access
controls, and case management integration are future work. Confirm exact
requirements, acceptance criteria, and deadlines against the current RFB and
addenda on the Ontario Tenders Portal.
