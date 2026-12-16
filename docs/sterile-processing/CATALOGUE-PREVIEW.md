# Tiger catalogue and lifecycle preview

Windows x64 demonstration with fictional records only. This is a standalone build of the local demo. Do not use it to approve clinical work.

## Getting started

1. Download downloads/Tiger-Catalogue-Preview.zip and extract it to a new directory such as C:\Rubyapps\TigerCatalogue. Stop any running Tiger server first. George can stay open.
2. Double-click Start-Tiger.cmd. It uses Node 24 or higher in Program Files, the existing Tiger Demo installation or PATH. No npm install is needed. Wait for Ready and open http://127.0.0.1:9553/ in Chrome or Edge. Keep the terminal open. Press Ctrl+C in that terminal to stop.
3. Select English and Demo operator. The preview keeps its own work/sterile-processing-preview/registry.sqlite under the extracted directory. It starts empty and leaves the installed demo untouched. Keep that folder for later sessions.

## Master catalogue

Under Instrument types choose Create type, save the basic record, then click Catalogue beside its name. Add category, subcategory, model, manufacturer, catalogue number, barcode, UDI, photo and IFU links, procedure references, cycle limit, maintenance, cost with currency and expected life. Supply a reason to save a revision. The code is fixed for traceability. Earlier values, timestamps and actor IDs are available in revision history. Unchecking Active removes the type from new instrument registration. Existing instruments retain their type. Their Catalogue button opens the current shared type. Changes affect all instruments using that type. Auditors have read-only access.

Export Excel gives you an XLSX template. Import adds new codes from the first sheet, up to 500 rows per file under 3 MB. Keep codes and identifiers formatted as text. Rows save individually. Duplicates are skipped. Correct any reported error and retry. Catalogue fields are descriptive. They do not replace the separate service thresholds, validated procedure selection, or equipment checks. Photos and IFUs use HTTPS links.

## Operational dashboard

Seven additional queues cover cleaning in progress, inspected episodes awaiting assembly, completed trays awaiting packaging, cycles running, released packages awaiting storage, stored packages to check for reissue, and issued packages awaiting return. Use Refresh queues. Stored stock and reissue share a queue. Issued and awaiting return share a queue because this build has no independent surgical use event. Counts are work lists, never release authorizations.

Next action opens a relevant workspace or linked record from eligible registered instruments, completed trays and current packages. Existing screens check permission and eligibility again. Draft trays retain their existing controls. Exceptions can require manual navigation. The new catalogue controls and shortcuts are English in this preview. This is the first iteration of guided navigation.
