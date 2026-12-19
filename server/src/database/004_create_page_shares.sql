CREATE TABLE page_shares (
    page_id INT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    PRIMARY KEY (page_id, user_id)
);