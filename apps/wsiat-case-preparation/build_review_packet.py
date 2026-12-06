"""Combine a fictional WSIAT TAR export into a bookmarked review packet."""
import argparse
import hashlib
import io
import json
import tarfile
from pathlib import Path
from textwrap import wrap

from pypdf import PdfReader, PdfWriter
from pypdf.annotations import Link
from reportlab.pdfgen import canvas


def archive_file(archive, name):
    member = archive.getmember(name)
    if not member.isfile():
        raise ValueError(f"Expected a file at {name}")
    with archive.extractfile(member) as stream:
        return stream.read()


def review_rows(reviews, citation_pages):
    if not reviews:
        return []
    rows = [("Conflict review history", None)]
    for review in reviews:
        rows.append((f"{review['label']} [{review['kind']}] - {review['state']}", None))
        if not review["history"]:
            rows.append(("No decision recorded.", None))
        for decision in reversed(review["history"]):
            choice = decision["choice"]
            if choice:
                title, page, destination = citation_pages.get(
                    (review["kind"], choice["sourceId"]), ("Source unavailable", None, None)
                )
                source = f"{title}, page {page}" if page is not None else title
                rows.append((f'{decision["at"]} - Selected {choice["value"]} - {source}', destination))
            else:
                rows.append((f'{decision["at"]} - Left unresolved', None))
            if decision.get("rationale"):
                rows.append((f'Rationale: {decision["rationale"]}', None))
    return rows


def build_packet(archive):
    review = json.loads(archive_file(archive, "case-review.json"))
    if review["schemaVersion"] != 1:
        raise ValueError("Unsupported case review format")
    case = review["case"]
    files = [("Fictional case record", review["casePdf"], None, "extracted fact", [
        (source["id"], source["title"], source["title"], page)
        for page, source in enumerate(case["sources"], start=2)
    ], ())]
    included = sorted(
        (document for document in review["documents"] if not document.get("excludedFromPacket")),
        key=lambda document: document.get("date") or "9999",
    )
    for document in included:
        notes = [
            (f'{document["id"]}:{index}', document["title"], note["excerpt"], note["page"])
            for index, note in enumerate(document["notes"])
        ]
        files.append((document["title"], document["archivePath"], document.get("fingerprint"),
                      "timeline event", notes, (
                          ("Saved document type", document.get("type")),
                          ("AI Hub suggested type", document.get("classificationSuggestedType")),
                          ("AI Hub request ID", document.get("classificationRequestId")),
                      )))

    sources = PdfWriter()
    rows = []
    bookmarks = []
    citation_pages = {}
    for title, path, fingerprint, kind, notes, classification in files:
        content = archive_file(archive, path)
        if fingerprint and hashlib.sha256(content).hexdigest() != fingerprint:
            raise ValueError(f"Source fingerprint does not match for {title}")
        reader = PdfReader(io.BytesIO(content))
        if reader.is_encrypted or not reader.pages:
            raise ValueError(f"Source PDF is encrypted or empty: {title}")
        start = len(sources.pages)
        sources.append(reader)
        bookmarks.append((title, start))
        rows.append((title, start))
        rows.extend((f"  {label}: {value}", None) for label, value in classification if value)
        for source_id, source_title, label, page in notes:
            if not isinstance(page, int) or not 1 <= page <= len(reader.pages):
                citation_pages[kind, source_id] = (source_title, page, None)
                rows.append((f"  Source page {page} outside this PDF: {label}", None))
                continue
            destination = start + page - 1
            citation_pages[kind, source_id] = (source_title, page, destination)
            rows.append((f"  Source page {page}: {label}", destination))
    if review.get("reviewedFindings"):
        rows.append(("Reviewed factual summary", None))
        for finding in review["reviewedFindings"]:
            rows.append((f'{finding["field"]}: {finding["value"]}', None))
            for source_id in finding["sourceIds"]:
                source = citation_pages.get(("timeline event", source_id))
                if source and source[2] is not None:
                    title, page, destination = source
                    rows.append((f"  {title}, source page {page}", destination))
        rows.append(("See conflict review history for any competing findings and reviewer decisions.", None))
    excluded = [document for document in review["documents"] if document.get("excludedFromPacket")]
    if excluded:
        rows.append(("Excluded by reviewer (originals retained in the case archive)", None))
        rows.extend((document["title"], None) for document in excluded)
    rows.extend(review_rows(review.get("conflictReviews", []), citation_pages))

    index = io.BytesIO()
    pdf = canvas.Canvas(index, pagesize=(612, 792))
    pdf.setTitle(f"{case['id']} review packet")
    links = []
    index_page = 0
    y = 0
    for label, destination in rows:
        for line in wrap(label, width=86):
            if y < 58:
                if y:
                    pdf.showPage()
                    index_page += 1
                pdf.setFont("Helvetica-Bold", 18)
                pdf.drawString(54, 738, "WSIAT review packet")
                pdf.setFont("Helvetica", 11)
                pdf.drawString(54, 714, case["id"])
                y = 682
            pdf.drawString(54, y, line)
            if destination is not None:
                links.append((index_page, (54, y - 3, 558, y + 10), destination))
            y -= 16
        y -= 5
    pdf.save()

    packet = PdfWriter()
    packet.append(PdfReader(index))
    offset = len(packet.pages)
    packet.append(sources)
    packet.add_outline_item("Source index", 0)
    for title, start in bookmarks:
        packet.add_outline_item(title, offset + start)
    for page, rect, destination in links:
        packet.add_annotation(page, Link(rect=rect, target_page_index=offset + destination))
    output = io.BytesIO()
    packet.write(output)
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        with tarfile.open(args.archive, "r:*") as archive:
            packet = build_packet(archive)
        with args.output.open("xb") as stream:
            stream.write(packet)
    except (OSError, ValueError, KeyError, tarfile.TarError) as error:
        parser.exit(1, f"Could not build review packet: {error}\n")


if __name__ == "__main__":
    main()
