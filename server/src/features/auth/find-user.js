const { db } = require('../../database/connection');

function findUserByEmail(email) {
    const query = db.prepare(
        'SELECT id, username, email, password_hash, is_active FROM users WHERE email = ?'
    );

    // ลอง return ผลจาก query.get(...) ตรงนี้
    return query.get(email);
}

module.exports = { findUserByEmail };