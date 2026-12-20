const router = require('express').Router();
const { db } = require('../../database/connection');

router.param('id', (req, res, next, value) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }
    req.targetUserId = id;
    next();
});

router.get('/', (req, res) => {
    const users = db.prepare('SELECT id, username, email, is_active, role FROM users ORDER BY id').all();
    res.json({ users });
});

router.get('/pending', (req, res) => {
    const users = db.prepare('SELECT id, username, email FROM users WHERE is_active = 0 ORDER BY id').all();
    res.json({ users });
});

router.patch('/:id/activate', (req, res) => {
    const result = db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(req.targetUserId);
    if (!result.changes) return res.status(404).json({ error: 'User not found' });
    res.json({ message: 'User activated successfully' });
});

router.patch('/:id', (req, res) => {
    const { username, email } = req.body ?? {};
    if (username === undefined && email === undefined) {
        return res.status(400).json({ error: 'Provide username or email' });
    }
    if (username !== undefined && (typeof username !== 'string' ||
        username.trim().length < 4 || username.trim().length > 20)) {
        return res.status(400).json({ error: 'Username must be between 4 and 20 characters' });
    }
    if (email !== undefined && (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(email.trim()))) {
        return res.status(400).json({ error: 'Invalid email' });
    }
    try {
        const result = db.prepare(`
            UPDATE users SET username = COALESCE(?, username), email = COALESCE(?, email)
            WHERE id = ?
        `).run(username?.trim() ?? null, email?.trim() ?? null, req.targetUserId);
        if (!result.changes) return res.status(404).json({ error: 'User not found' });
        res.json({ message: 'User updated successfully' });
    } catch (error) {
        if (error.errcode === 2067 || error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Email already registered' });
        throw error;
    }
});

router.delete('/:id', (req, res) => {
    const id = req.targetUserId;
    if (req.user.id === id) {
        return res.status(409).json({ error: 'Cannot delete your own administrator account' });
    }

    // Transfer ownership and remove the old account atomically. Its shares and
    // sessions cascade on delete, while blocks and their history survive.
    let result;
    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare(`
            DELETE FROM page_shares WHERE user_id = ?
            AND page_id IN (SELECT id FROM pages WHERE owner_id = ?)
        `).run(req.user.id, id);
        db.prepare('UPDATE pages SET owner_id = ? WHERE owner_id = ?').run(req.user.id, id);
        result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
    if (!result.changes) return res.status(404).json({ error: 'User not found' });
    res.status(204).end();
});

module.exports = router;
