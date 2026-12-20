const { randomBytes, createHmac } = require('node:crypto');
const { writeFileSync, existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { hashPassword } = require('../features/auth/password');

function accountsFor(key) {
    if (!/^[a-f0-9]{64}$/i.test(key)) {
        throw new Error('TEST_ACCOUNT_KEY must be 32 random bytes encoded as hex');
    }
    return Array.from({ length: 22 }, (_, index) => {
        const admin = index < 2;
        const number = admin ? index + 1 : index - 1;
        const username = (admin ? 'bp-admin' : 'bp-user') + String(number).padStart(2, '0');
        const email = username + '@example.com';
        // The same private key reproduces the local logins in a new database.
        const password = createHmac('sha256', key).update(email).digest('base64url').slice(0, 24);
        return { username, email, password, role: admin ? 'super-admin' : 'user', active: Number(admin || number > 10) };
    });
}

function seed(db, key, directory) {
    const accounts = accountsFor(key);
    const fingerprint = createHmac('sha256', key).update('block-pages-demo-v1').digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
        db.exec('CREATE TABLE IF NOT EXISTS demo_seed (id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL)');
        const previous = db.prepare('SELECT fingerprint FROM demo_seed WHERE id = 1').get();
        if (previous && previous.fingerprint !== fingerprint) {
            throw new Error('This database was seeded with another TEST_ACCOUNT_KEY. Use the original key.');
        }
        if (!previous) {
            // A single insert avoids 22 separate round trips to a remote primary.
            const placeholders = accounts.map(() => '(?, ?, ?, ?, ?)').join(', ');
            const values = accounts.flatMap(account => [
                account.username, account.email, hashPassword(account.password), account.role, account.active
            ]);
            db.prepare(`
                INSERT INTO users (username, email, password_hash, role, is_active)
                VALUES ${placeholders}
            `).run(...values);
            db.prepare('INSERT INTO demo_seed VALUES (1, ?)').run(fingerprint);
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
    if (directory) {
        const lines = ['username,email,password,role,is_active'];
        for (const { username, email, password, role, active } of accounts) {
            lines.push([username, email, password, role, active].join(','));
        }
        writeFileSync(join(directory, 'test-accounts.csv'), lines.join('\n') + '\n', { mode: 0o600 });
    }
}

function localKey(directory) {
    const envFile = join(directory, '.env');
    if (existsSync(envFile)) {
        const env = require('node:util').parseEnv(readFileSync(envFile, 'utf8'));
        if (env.TEST_ACCOUNT_KEY) return env.TEST_ACCOUNT_KEY;
    }
    const key = randomBytes(32).toString('hex');
    writeFileSync(envFile, '\nTEST_ACCOUNT_KEY=' + key + '\n', { flag: 'a', mode: 0o600 });
    return key;
}

if (require.main === module) {
    const root = join(__dirname, '../../..');
    const { db } = require('./connection');
    seed(db, process.env.TEST_ACCOUNT_KEY || localKey(root), root);
    console.log('Test logins saved to test-accounts.csv');
}

module.exports = { seed, localKey };
