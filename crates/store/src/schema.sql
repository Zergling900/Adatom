-- Local-only. Revisions and the set of active heads change in a single transaction.
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE revisions (
    seq INTEGER PRIMARY KEY,
    rev TEXT NOT NULL UNIQUE,
    doc TEXT NOT NULL,
    device TEXT NOT NULL,
    created INTEGER NOT NULL,
    parents TEXT NOT NULL CHECK(json_valid(parents)),
    data TEXT NOT NULL CHECK(json_valid(data))
) STRICT;
CREATE INDEX history ON revisions(doc, seq);
CREATE TABLE heads (
    rev TEXT PRIMARY KEY REFERENCES revisions(rev),
    doc TEXT NOT NULL
) STRICT;
CREATE INDEX by_document ON heads(doc);
CREATE TABLE outbox (rev TEXT PRIMARY KEY REFERENCES revisions(rev)) STRICT;
CREATE VIEW current_docs AS
    SELECT r.* FROM revisions r JOIN heads h ON h.rev=r.rev
    WHERE r.rev=(SELECT max(rev) FROM heads WHERE doc=r.doc);
CREATE TABLE progress (
    hash TEXT PRIMARY KEY, page INTEGER NOT NULL, zoom INTEGER NOT NULL,
    position REAL NOT NULL, last_read INTEGER NOT NULL
) STRICT;
CREATE TABLE pinned (hash TEXT PRIMARY KEY) STRICT;
CREATE TABLE preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE VIRTUAL TABLE fulltext USING fts5(hash UNINDEXED, page UNINDEXED, content, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE indexed (hash TEXT PRIMARY KEY, pages INTEGER NOT NULL, version INTEGER NOT NULL) STRICT;
PRAGMA user_version=1;
