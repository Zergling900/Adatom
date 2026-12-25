-- Local, page-keyed OCR. No text is sent through the revision outbox.
CREATE TABLE page_ocr (
  hash TEXT NOT NULL, page INTEGER NOT NULL CHECK(page > 0),
  engine TEXT NOT NULL, content TEXT NOT NULL,
  PRIMARY KEY (hash, page)
) STRICT;
PRAGMA user_version=2;
