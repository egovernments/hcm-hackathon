"""CSV -> one RawSheet named after the file.

Excel writes CSVs in two encodings ("CSV UTF-8" and the older Windows one) and, depending on the
computer's region, with ``,`` or ``;`` between the cells. All four combinations are read.
"""

from __future__ import annotations

import csv
import io
from itertools import islice
from pathlib import PurePath
from typing import ClassVar

from app.adapters.file_readers.base import RawSheet, ReadLimits, RowCollector, UnreadableFileError

ENCODINGS = ("utf-8-sig", "cp1252")  # utf-8-sig also accepts plain UTF-8
DELIMITERS = (",", ";")
DELIMITER_SAMPLE_ROWS = 30


def _decode(data: bytes) -> str:
    # Text never contains NUL bytes; photos, zip files and UTF-16 text do.
    if b"\0" not in data:
        for encoding in ENCODINGS:
            try:
                return data.decode(encoding)
            except UnicodeDecodeError:
                continue
    raise UnreadableFileError('This is not a readable CSV file. Save it from Excel as "CSV UTF-8" or .xlsx.')


def _delimiter(text: str) -> str:
    """The delimiter that splits the most rows; on a tie, the one that gives the most columns.

    Counting columns alone would be wrong for ``1,5;2,5;3,5``, where the commas are decimals.
    """

    def score(delimiter: str) -> tuple[int, int]:
        rows = islice(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter), DELIMITER_SAMPLE_ROWS)
        widths = [len(row) for row in rows]
        return sum(w > 1 for w in widths), max(widths, default=0)

    return max(DELIMITERS, key=score)


class CsvReader:
    extensions: ClassVar[tuple[str, ...]] = (".csv",)

    def read(self, file_id: str, name: str, data: bytes, limits: ReadLimits) -> list[RawSheet]:
        sheet = PurePath(name).stem
        text = _decode(data)
        collector = RowCollector(sheet, limits)
        try:
            for row in csv.reader(io.StringIO(text, newline=""), delimiter=_delimiter(text)):
                collector.add(list(row))
        except csv.Error as exc:
            raise UnreadableFileError("This CSV file is damaged. Save it again and upload the copy.") from exc
        return [RawSheet(file_id=file_id, sheet=sheet, rows=collector.rows)]
