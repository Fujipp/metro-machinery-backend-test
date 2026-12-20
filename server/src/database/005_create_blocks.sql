CREATE TABLE blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page_id INTEGER NOT NULL,
    parent_id INTEGER REFERENCES blocks(id),
    type TEXT NOT NULl CHECK (type IN ('heading', 'text', 'post', 'image', 'checklist', 'toggle')),
    data TEXT NOT NULL CHECK (json_valid(data)), 
    position REAL NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    deleted_at INTEGER,
    FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);