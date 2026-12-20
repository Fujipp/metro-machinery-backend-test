const { DatabaseSync } = require('node:sqlite');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');

const file = process.env.BLOCK_PAGES_DB || join(__dirname, 'block-pages.db');
const { TURSO_DATABASE_URL, TURSO_AUTH_TOKEN } = process.env;

function openDatabase() {
    // Tests always use a disposable database, even if cloud credentials are exported.
    if (file === ':memory:') {
        if (process.env.TEST_LIBSQL === '1') {
            const { Replica } = require('./replica');
            return new Replica(file);
        }
        return new DatabaseSync(file);
    }
    if (TURSO_DATABASE_URL !== undefined || TURSO_AUTH_TOKEN !== undefined) {
        return require('./replica').openReplica(file, TURSO_DATABASE_URL, TURSO_AUTH_TOKEN);
    }
    return new DatabaseSync(file);
}

const db = openDatabase();
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('BEGIN IMMEDIATE');
try {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
    const tables = {
        users: 'schema.sql',
        sessions: '002_create_sessions.sql',
        pages: '003_create_pages.sql',
        page_shares: '004_create_page_shares.sql',
        blocks: '005_create_blocks.sql'
    };
    for (const [table, file] of Object.entries(tables)) {
        if (!exists.get(table)) db.exec(readFileSync(join(__dirname, file), 'utf8'));
    }
    db.exec(readFileSync(join(__dirname, '006_block_details.sql'), 'utf8'));
    db.exec('COMMIT');
} catch (error) {
    db.exec('ROLLBACK');
    throw error;
}

module.exports = { db };
