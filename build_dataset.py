#!/usr/bin/env python3
from __future__ import annotations

import json
import re
from pathlib import Path

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
PDF_PATH = next(ROOT.glob("*.pdf"), None)
DATA_DIR = ROOT / "data"
ASSET_DIR = ROOT / "assets"
IMAGE_DIR = ASSET_DIR / "images"


NOISE_PATTERNS = [
    re.compile(r"https?://ccnareponses\.com/"),
    re.compile(r"\bCCNA 1 Examen\b"),
    re.compile(r"\bCCNA 1 ITN\b"),
    re.compile(r"\bRéponses Français\b"),
    re.compile(r"^\s*\d{1,2}/\d{1,2}/\d{2,4},"),
    re.compile(r"^\s*\d+/\d+\s*$"),
    re.compile(r"^\s*[]+$"),
]


def clean_lines(text: str) -> list[str]:
    lines: list[str] = []
    for raw in (text or "").splitlines():
        line = raw.replace("\u00a0", " ").strip()
        if not line:
            continue
        if not re.search(r"[A-Za-zÀ-ÿ]", line):
            continue
        if any(pattern.search(line) for pattern in NOISE_PATTERNS):
            continue
        if any(
            token in line
            for token in (
                "Contents",
                "Examen final",
                "ITNv7",
                "Réponses Français",
                "ccnareponses",
            )
        ):
            continue
        lines.append(re.sub(r"\s+", " ", line))
    return lines


def is_association_block(lines: list[str]) -> bool:
    joined = " ".join(lines[:6]).lower()
    keywords = ["reliez", "associez", "faire correspondre", "associer"]
    return any(k in joined for k in keywords)


def is_image_block(lines: list[str]) -> bool:
    joined = " ".join(lines[:5]).lower()
    return "illustration" in joined or "schéma" in joined or "schema" in joined


def split_layout_pair_line(line: str) -> tuple[str, str]:
    match = re.match(r"^(.*?)\s{2,}(.*)$", line.rstrip())
    if match:
        return match.group(1).strip(), match.group(2).strip()
    return line.strip(), ""


def parse_association_pairs(layout_lines: list[str], qnum: int) -> list[dict]:
    start_idx = None
    for idx, line in enumerate(layout_lines):
        if re.match(rf"^\s*{qnum}\.\s", line):
            start_idx = idx
            break
    if start_idx is None:
        return []

    end_idx = len(layout_lines)
    for idx in range(start_idx + 1, len(layout_lines)):
        if re.match(r"^\s*\d{1,3}\.\s", layout_lines[idx]):
            end_idx = idx
            break

    block_lines = [line.rstrip() for line in layout_lines[start_idx:end_idx]]
    while block_lines and not block_lines[0].strip():
        block_lines.pop(0)

    first_blank = None
    for idx, line in enumerate(block_lines):
        if idx == 0:
            continue
        if not line.strip():
            first_blank = idx
            break

    if first_blank is None:
        return []

    content_lines = block_lines[first_blank + 1 :]
    content_lines = [line for line in content_lines if line.strip()]
    if not content_lines:
        return []

    pairs: list[dict] = []
    group: list[str] = []
    for line in content_lines:
        if not line.strip():
            if group:
                pairs.append(group)
                group = []
            continue
        group.append(line)
    if group:
        pairs.append(group)

    parsed: list[dict] = []
    for group in pairs:
        left_parts: list[str] = []
        right_parts: list[str] = []
        for line in group:
            left, right = split_layout_pair_line(line)
            if left:
                left_parts.append(left)
            if right:
                right_parts.append(right)
        left = " ".join(left_parts).strip()
        right = " ".join(right_parts).strip()
        if left and right:
            parsed.append({"left": left, "right": right})

    return parsed


def extract_questions(pdf_path: Path) -> list[dict]:
    reader = PdfReader(str(pdf_path))

    page_lines: list[list[str]] = []
    layout_page_lines: list[list[str]] = []
    page_images: dict[int, list[str]] = {}
    question_first_page: dict[int, int] = {}

    for page_index, page in enumerate(reader.pages):
        lines = clean_lines(page.extract_text() or "")
        page_lines.append(lines)

        layout_text = page.extract_text(extraction_mode="layout") or ""
        layout_page_lines.append(layout_text.splitlines())

        for line in lines:
            match = re.match(r"^(\d{1,3})\.\s", line)
            if match:
                qnum = int(match.group(1))
                question_first_page.setdefault(qnum, page_index)

        extracted_images: list[str] = []
        for img_index, img in enumerate(page.images):
            suffix = Path(img.name).suffix or ".jpg"
            filename = f"page-{page_index + 1:03d}-{img_index + 1:02d}{suffix}"
            target = IMAGE_DIR / filename
            target.write_bytes(img.data)
            extracted_images.append(str(target.relative_to(ROOT)).replace("\\", "/"))
        page_images[page_index] = extracted_images

    all_lines = "\n".join("\n".join(lines) for lines in page_lines)
    starts = list(re.finditer(r"(?m)^\s*(\d{1,3})\.\s", all_lines))
    questions: list[dict] = []

    for idx, match in enumerate(starts):
        qnum = int(match.group(1))
        start = match.end()
        end = starts[idx + 1].start() if idx + 1 < len(starts) else len(all_lines)
        block = all_lines[start:end].strip()

        split_match = re.search(r"(?i)\b(?:explication|explique)\s*:?\s*", block)
        if split_match:
            content = block[: split_match.start()].strip()
            explanation = block[split_match.end() :].strip()
        else:
            content = block.strip()
            explanation = ""

        raw_lines = [line for line in content.splitlines() if line.strip()]
        page_index = question_first_page.get(qnum, 0)

        question_type = "mcq"
        if is_association_block(raw_lines):
            question_type = "association"
        elif is_image_block(raw_lines):
            question_type = "image"

        image = None
        if question_type == "image" and page_images.get(page_index):
            image = page_images[page_index][0]

        pairs = []
        if question_type == "association":
            pairs = parse_association_pairs(layout_page_lines[page_index], qnum)

        questions.append(
            {
                "id": qnum,
                "page": page_index + 1,
                "type": question_type,
                "raw": content,
                "lines": raw_lines,
                "explanation": explanation,
                "image": image,
                "pairs": pairs,
            }
        )

    return questions


def main() -> None:
    if PDF_PATH is None:
        raise SystemExit("Aucun PDF trouvé dans le dossier courant.")

    DATA_DIR.mkdir(exist_ok=True)
    ASSET_DIR.mkdir(exist_ok=True)
    IMAGE_DIR.mkdir(parents=True, exist_ok=True)

    questions = extract_questions(PDF_PATH)
    payload = {
        "source": PDF_PATH.name,
        "count": len(questions),
        "questions": questions,
    }

    json_path = DATA_DIR / "questions.json"
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    js_path = DATA_DIR / "questions.js"
    js_path.write_text(
        "window.QUIZ_DATA = " + json.dumps(payload, ensure_ascii=False) + ";",
        encoding="utf-8",
    )

    print(f"Extrait {len(questions)} questions vers {json_path}")


if __name__ == "__main__":
    main()
