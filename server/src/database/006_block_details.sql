CREATE INDEX IF NOT EXISTS blocks_siblings ON blocks(page_id, parent_id, position);
CREATE INDEX IF NOT EXISTS blocks_parent ON blocks(parent_id);

CREATE TABLE IF NOT EXISTS block_history (
    id INTEGER PRIMARY KEY,
    block_id INTEGER NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
    actor_id INTEGER NOT NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    changed_at INTEGER NOT NULL DEFAULT (unixepoch()),
    before_data TEXT,
    after_data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_by_block ON block_history(block_id, id);

-- Separate deletions in the same second must remain independently restorable.
CREATE TABLE IF NOT EXISTS block_trash (
    block_id INTEGER PRIMARY KEY REFERENCES blocks(id) ON DELETE CASCADE,
    root_id INTEGER NOT NULL REFERENCES blocks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS trash_by_root ON block_trash(root_id);

CREATE TABLE IF NOT EXISTS block_images (
    id TEXT PRIMARY KEY,
    block_id INTEGER NOT NULL UNIQUE REFERENCES blocks(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    content BLOB NOT NULL
);
