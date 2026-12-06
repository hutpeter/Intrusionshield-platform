import "./vendor/pdf-lib.min.js";

const { PDFDocument, PDFName, StandardFonts, rgb } = globalThis.PDFLib;

export async function reviewPdf(bundle, files) {
  const packet = await PDFDocument.create();
  packet.setTitle(`${bundle.case.id} review packet`);
  const font = await packet.embedFont(StandardFonts.Helvetica);
  const included = bundle.documents.filter((document) => !document.excludedFromPacket)
    .sort((left, right) => (left.date || "9999").localeCompare(right.date || "9999"));
  const sections = [{
    title: "Fictional case record",
    path: bundle.casePdf,
    notes: bundle.case.sources.map((source, index) => ({
      page: index + 2, excerpt: source.title, id: source.id,
    })),
    kind: "extracted fact",
  }, ...included.map((document) => ({
    title: document.title,
    type: document.type,
    suggestedType: document.classificationSuggestedType,
    requestId: document.classificationRequestId,
    path: document.archivePath,
    kind: "timeline event",
    notes: document.notes.map((note, index) => ({ ...note, id: `${document.id}:${index}` })),
  }))];

  const citations = new Map();
  const rows = [];
  const outline = [];
  for (const section of sections) {
    const file = files.find(({ path }) => path === section.path);
    const source = await PDFDocument.load(await file.content.arrayBuffer());
    const pages = await packet.copyPages(source, source.getPageIndices());
    if (!pages.length) throw new Error("An included PDF has no pages");
    for (const page of pages) packet.addPage(page);
    outline.push({ title: section.title, page: pages[0] });
    rows.push({ text: section.title, page: pages[0] });
    if (section.type) rows.push({ text: `  Saved document type: ${section.type}` });
    if (section.suggestedType) rows.push({ text: `  AI Hub suggested type: ${section.suggestedType}` });
    if (section.requestId) rows.push({ text: `  AI Hub request ID: ${section.requestId}` });
    for (const note of section.notes) {
      const page = pages[note.page - 1];
      citations.set(`${section.kind}:${note.id}`, { title: section.title, number: note.page, page });
      rows.push({
        text: `  Source page ${note.page}${page ? "" : " outside this PDF"}: ${note.excerpt}`,
        page,
      });
    }
  }
  if (bundle.reviewedFindings?.length) {
    rows.push({ text: "Reviewed factual summary" });
    for (const { field, value, sourceIds } of bundle.reviewedFindings) {
      rows.push({ text: `${field}: ${value}` });
      for (const sourceId of sourceIds) {
        const source = citations.get(`timeline event:${sourceId}`);
        if (source?.page) rows.push({ text: `  ${source.title}, source page ${source.number}`, page: source.page });
      }
    }
    rows.push({ text: "See conflict review history for any competing findings and reviewer decisions." });
  }
  const excluded = bundle.documents.filter((document) => document.excludedFromPacket);
  if (excluded.length) {
    rows.push({ text: "Excluded by reviewer (originals retained in the case archive)" });
    for (const document of excluded) rows.push({ text: `  ${document.title}` });
  }
  rows.push({ text: "Conflict review history" });
  for (const review of bundle.conflictReviews) {
    rows.push({ text: `${review.label} - ${review.state}` });
    if (!review.history.length) rows.push({ text: "No decision recorded." });
    for (const decision of review.history.toReversed()) {
      const choice = decision.choice;
      const source = choice && citations.get(`${review.kind}:${choice.sourceId}`);
      const label = source ? ` - ${source.title}, page ${source.number}`
        : choice ? " - Source outside this packet" : "";
      rows.push({
        text: `${decision.at} - ${choice ? `Selected ${choice.value}${label}` : "Left unresolved"}`,
        page: source?.page,
      });
      if (decision.rationale) rows.push({ text: `Rationale: ${decision.rationale}` });
    }
  }

  let indexPage;
  let indexCount = 0;
  let y = 0;
  const size = 11;
  const destination = (page) => packet.context.obj([page.ref, PDFName.of("Fit")]);
  for (const row of rows) {
    // Standard Helvetica covers English and French; substitute unsupported glyphs explicitly.
    const printable = Array.from(row.text.normalize("NFC"), (char) => {
      try { font.encodeText(char); return char; } catch { return "?"; }
    }).join("");
    let line = "";
    const lines = [];
    for (const char of printable) {
      if (font.widthOfTextAtSize(line + char, size) > 504) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
    lines.push(line);
    for (const text of lines) {
      if (y < 58) {
        indexPage = packet.insertPage(indexCount++, [612, 792]);
        indexPage.drawText("WSIAT review packet", { x: 54, y: 738, font, size: 19 });
        indexPage.drawText(bundle.case.id, { x: 54, y: 716, font, size });
        y = 684;
      }
      indexPage.drawText(text, { x: 54, y, font, size, color: row.page ? rgb(0, .28, .42) : rgb(0, 0, 0) });
      if (row.page) {
        const annot = packet.context.obj({
          Type: "Annot", Subtype: "Link", Rect: [54, y - 3, 558, y + 11],
          Border: [0, 0, 0], Dest: destination(row.page),
        });
        indexPage.node.addAnnot(packet.context.register(annot));
      }
      y -= 16;
    }
    y -= 4;
  }
  outline.unshift({ title: "Source index", page: packet.getPage(0) });
  const parent = packet.context.nextRef();
  const refs = outline.map(() => packet.context.nextRef());
  for (const [index, item] of outline.entries()) {
    packet.context.assign(refs[index], packet.context.obj({
      Title: globalThis.PDFLib.PDFHexString.fromText(item.title),
      Parent: parent,
      Dest: destination(item.page),
      Prev: refs[index - 1],
      Next: refs[index + 1],
    }));
  }
  packet.context.assign(parent, packet.context.obj({
    Type: "Outlines", First: refs[0], Last: refs.at(-1), Count: refs.length,
  }));
  packet.catalog.set(PDFName.of("Outlines"), parent);
  return new Blob([await packet.save()], { type: "application/pdf" });
}
