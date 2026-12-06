"""Process the built-in synthetic WSIAT source pages for the bid demo."""
import hashlib
import json
import os
import re
import subprocess
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
SOURCES = (
    ("Incident report", "fictional-incident-report.pdf", "en", "incident"),
    ("Note de consultation", "fictional-consultation.pdf", "fr", "consultation"),
    ("Note de consultation numérisée", "fictional-scanned-consultation-fr.pdf", "fr", "consultation"),
    ("Scanned physiotherapy record", "fictional-scanned-physiotherapy.pdf", "en", "scan"),
    ("Synthetic handwritten consultation entry", "fictional-handwritten-consultation.pdf", "en", "handwritten"),
    ("Follow-up note", "fictional-follow-up.pdf", "en", "follow-up"),
)
MONTHS = {
    month: index for index, month in enumerate(
        "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(), 1
    )
}
DATE = re.compile(
    r"\b(?:[A-Z][a-z]+ \d{1,2}, \d{4}|\d{1,2} [a-zéûî]+ \d{4})\b"
)


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True, timeout=15).stdout


def date_value(value):
    if value[0].isdigit():
        day, month, year = value.split()
        return date(int(year), MONTHS[month], int(day)).isoformat()
    return datetime.strptime(value, "%B %d, %Y").date().isoformat()


def extract(text, kind):
    if kind == "handwritten":
        candidate = re.search(r"consultation date:\s*(\d{4}-\d{2}-\d{2})\b", text, re.IGNORECASE)
        if not candidate:
            return []
        try:
            value = date.fromisoformat(candidate.group(1)).isoformat()
        except ValueError:
            return []
        return [{"field": "Consultation date", "value": value, "excerpt": candidate.group(0)}]

    facts = []
    for line in re.split(r"(?<=[.!?])\s+|\n+", text):
        excerpt = line.strip()
        if not excerpt:
            continue
        lower = excerpt.lower()
        if lower.startswith("diagnosis:"):
            facts.append({"field": "Diagnosis", "value": excerpt.split(":", 1)[1].strip(" ."), "excerpt": excerpt})
        if re.search(r"\bright wrist\b|\bpoignet droit\b", lower):
            facts.append({"field": "Body part", "value": "Right wrist", "excerpt": excerpt})
        for match in DATE.finditer(excerpt):
            try:
                value = date_value(match.group())
            except (ValueError, KeyError):
                continue
            if "consultation" in lower and ("consultation le" in lower or "consultation date:" in lower):
                field = "Consultation date"
            elif kind == "follow-up":
                field = "Follow-up date"
            elif kind in ("incident", "consultation") or lower.startswith("reported incident date"):
                field = "Reported incident date"
            else:
                continue
            facts.append({"field": field, "value": value, "excerpt": excerpt})
    return list({(item["field"], item["value"]): item for item in reversed(facts)}.values())


def process_source(title, filename, language, kind):
    pdf = ROOT / filename
    document = {"title": title, "file": filename, "page": 1, "language": language}
    try:
        document["fingerprint"] = hashlib.sha256(pdf.read_bytes()).hexdigest()
        text = run("pdftotext", "-f", "1", "-l", "1", str(pdf), "-").strip()
        method = "Embedded PDF text"
        if not text:
            method = "Tesseract OCR · simulated handwritten entry" if kind == "handwritten" else "Tesseract OCR"
            with TemporaryDirectory() as directory:
                image = Path(directory) / "page"
                run("pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-r", "200", "-png", str(pdf), str(image))
                language_args = ("-l", "fra" if language == "fr" else "eng")
                french_data = os.environ.get("WSIAT_FRENCH_TESSDATA")
                if language == "fr" and french_data:
                    language_args += ("--tessdata-dir", french_data)
                text = run("tesseract", str(image.with_suffix(".png")), "stdout", *language_args).strip()
        if not text:
            raise ValueError("Empty text")
        recorded_on = re.search(r"Recorded (\d{4}-\d{2}-\d{2})", text)
        if recorded_on:
            document["recordedOn"] = recorded_on.group(1)
        normalized = re.sub(r"\s+", " ", text)
        facts = extract(normalized, kind)
        summary = list(dict.fromkeys(fact["excerpt"] for fact in facts))
        return {**document, "method": method, "text": text, "facts": facts,
                "summary": summary, "status": "Review required"}
    except (OSError, subprocess.SubprocessError, ValueError):
        return {**document, "status": "Processing failed", "facts": [], "summary": []}


if __name__ == "__main__":
    print(json.dumps({"documents": [process_source(*source) for source in SOURCES]}, ensure_ascii=False))
