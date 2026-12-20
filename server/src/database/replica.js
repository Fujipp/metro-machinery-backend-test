const Database = require('libsql');
const { createHash } = require('node:crypto');
const { dirname, join } = require('node:path');

// libSQL includes timing metadata on get(). Keep it out of API results and history.
class Replica extends Database {
    prepare(sql) {
        const statement = super.prepare(sql);
        const get = statement.get.bind(statement);
        statement.get = (...params) => {
            const row = get(...params);
            if (row) delete row._metadata;
            return row;
        };
        return statement;
    }
}

function openReplica(localPath, url, token) {
    if (!url || !token || !/^libsql:\/\/[a-z0-9.-]+\.turso\.io\/?$/i.test(url)) {
        throw new Error('Set both TURSO_DATABASE_URL (libsql://…turso.io) and TURSO_AUTH_TOKEN');
    }
    // Never use an existing local SQLite database as a replica for a different primary.
    const suffix = createHash('sha256').update(url).digest('hex').slice(0, 16);
    const file = join(dirname(localPath), 'turso-' + suffix + '.db');
    const db = new Replica(file, {
        syncUrl: url, authToken: token, readYourWrites: true, offline: false, syncPeriod: 60
    });
    db.sync();
    return db;
}

module.exports = { openReplica, Replica };
