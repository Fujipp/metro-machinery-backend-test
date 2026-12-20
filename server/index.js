const express = require('express');
const { randomBytes, createHash } = require('node:crypto');
const { hashPassword, verifyPassword } = require('./src/features/auth/password');
const { requireAuth } = require('./src/features/auth/require-auth');
const { requireSuperAdmin } = require('./src/features/auth/require-super-admin');
const { db } = require('./src/database/connection');
const blockRoutes = require('./src/features/blocks/routes');
const { readTree } = require('./src/features/blocks/store');
const app = express();
const port = 3000;

app.use(express.json())
app.get('/', (req, res) => {
    let user = {
        name: 'John Doe',
        age: 30,
        email: 'john.doe@example.com'
    }
    res.json(user);
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

app.post('/register', (req, res) => {
    const username = req.body?.username;
    const password = req.body?.password;
    const email = req.body?.email;


    if (typeof username !== 'string') {
        return res.status(400).json({ error: 'Invalid username' });
    }
    if (username.length < 4 || username.length > 20) {
        return res.status(400).json({ error: 'Username must be between 4 and 20 characters' });
    }

    if (typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid password' });
    } if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    if (typeof email !== 'string' || !email.includes('@')) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    const trimmedEmail = email.trim();
    const parts = trimmedEmail.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    const passwordHash = hashPassword(password);
    const insertUser = db.prepare(
        'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING;'
    );
    const result = insertUser.run(username, trimmedEmail, passwordHash);
    if (result.changes === 0) {
        return res.status(409).json({ error: 'Email already registered' });
    }
    return res.status(201).json({ message: 'User registered successfully', username });
});

app.post('/login', (req, res) => {
    const email = req.body?.email;
    const password = req.body?.password;

    if (typeof email !== 'string' || !email.includes('@')) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    if (typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid password' });
    }

    const trimmedEmail = email.trim();
    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = getUser.get(trimmedEmail);

    if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = verifyPassword(password, user.password_hash);
    if (!isMatch) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.is_active !== 1) {
        return res.status(403).json({ error: 'User account is inactive' });
    }
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;

    const insertSession = db.prepare(
        'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
    );
    insertSession.run(tokenHash, user.id, expiresAt);

    return res.status(200).json({ message: 'Login successful', username: user.username, token });
});

app.get('/me', requireAuth, (req, res) => {
    return res.json(req.user);
});

app.get('/admin/check', requireAuth, requireSuperAdmin, (req, res) => {
    return res.json({ message: 'You are a super admin', user: req.user });
});

app.patch('/admin/users/:id/activate', requireAuth, requireSuperAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    const updateUser = db.prepare('UPDATE users SET is_active = 1 WHERE id = ?');
    const result = updateUser.run(id);
    if (result.changes === 0) {
        return res.status(404).json({ error: 'User not found' });
    }
    return res.json({ message: 'User activated successfully' });
});

app.get('/admin/users/pending', requireAuth, requireSuperAdmin, (req, res) => {
    const getPendingUsers = db.prepare('SELECT id, username, email FROM users WHERE is_active = 0 ORDER BY id');
    const pendingUsers = getPendingUsers.all();
    return res.json({ users: pendingUsers });
});

app.patch('/admin/users/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const id = Number(req.params.id);
    const username = req.body?.username;

    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    if (typeof username !== 'string' || username.length < 4 || username.length > 20) {
        return res.status(400).json({ error: 'Username must be between 4 and 20 characters' });
    }

    const updateUser = db.prepare('UPDATE users SET username = ? WHERE id = ?');
    const result = updateUser.run(username, id);

    if (result.changes === 0) {
        return res.status(404).json({ error: 'User not found' });
    }

    return res.json({ message: 'User updated successfully' });
});

app.delete('/admin/users/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    const deleteUser = db.prepare('DELETE FROM users WHERE id = ?');
    const result = deleteUser.run(id);

    if (result.changes === 0) {
        return res.status(404).json({ error: 'User not found' });
    }
    return res.status(204).end()
});

app.post('/pages', requireAuth, (req, res) => {
    const title = req.body?.title;
    const userId = req.user.id;

    if (typeof title !== 'string' || title.trim() === '') {
        return res.status(400).json({ error: 'Invalid page title' });
    }

    const trimmedTitle = title.trim();
    const insertPage = db.prepare('INSERT INTO pages (title, owner_id) VALUES (?, ?)');
    const result = insertPage.run(trimmedTitle, userId);
    if (result.changes === 0) {
        return res.status(500).json({ error: 'Failed to create page' });
    }
    return res.status(201).json({
        id: result.lastInsertRowid,
        title: trimmedTitle,
        owner_id: userId,
        is_published: 0
    });
});

app.get('/pages', requireAuth, (req, res) => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 10);

    if (!Number.isSafeInteger(page) || page <= 0) {
        return res.status(400).json({ error: 'Invalid page number' });
    }

    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) {
        return res.status(400).json({ error: 'Invalid limit' });
    }

    const offset = (page - 1) * limit;
    const userId = req.user.id;
    const getPages = db.prepare('SELECT p.id, p.title, p.owner_id, p.is_published FROM pages AS p LEFT JOIN page_shares AS ps ON p.id = ps.page_id AND ps.user_id = ?  WHERE p.owner_id = ? OR ps.user_id IS NOT NULL ORDER BY p.id DESC LIMIT ? OFFSET ?');
    const countPages = db.prepare('SELECT COUNT(*) AS total FROM pages AS p LEFT JOIN page_shares AS ps ON p.id = ps.page_id AND ps.user_id = ? WHERE p.owner_id = ? OR ps.user_id IS NOT NULL');
    const getPagesAll = db.prepare('SELECT id, title, owner_id, is_published FROM pages ORDER BY id DESC LIMIT ? OFFSET ?');
    const countPagesAll = db.prepare('SELECT COUNT(*) AS total FROM pages');
    const userRole = req.user.role;
    let pages;
    let total;
    if (userRole === 'super-admin') {
        total = countPagesAll.get().total;
        pages = getPagesAll.all(limit, offset);
    } else {
        total = countPages.get(userId, userId).total;
        pages = getPages.all(userId, userId, limit, offset);
    }
    const totalPages = Math.ceil(total / limit);
    return res.json({
        page,
        limit,
        total,
        totalPages,
        pages
    });
});

app.get('/pages/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const userId = req.user.id;
    const userRole = req.user.role;

    if (id <= 0 || !Number.isSafeInteger(id)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    if (!userId) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const getPage = db.prepare('SELECT p.id, p.title, p.owner_id, p.is_published, ps.role FROM pages AS p LEFT JOIN page_shares AS ps ON p.id = ps.page_id AND ps.user_id = ? WHERE p.id = ? AND (p.owner_id = ? OR ps.user_id IS NOT NULL)');
    const getPage_admin = db.prepare('SELECT id, title, owner_id, is_published FROM pages WHERE id = ?');
    let responsePage;

    if (userRole === 'super-admin') {
        responsePage = getPage_admin.get(id);
    } else {
        responsePage = getPage.get(userId, id, userId);
    }

    if (!responsePage) {
        return res.status(404).json({ error: 'Page not found' });
    }

    return res.json({ ...responsePage, blocks: readTree(id) });
});

app.patch('/pages/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const userId = req.user.id;
    const userRole = req.user.role;
    const title = req.body?.title;

    if (id <= 0 || !Number.isSafeInteger(id)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    if (typeof title !== 'string' || title.trim() === '') {
        return res.status(400).json({ error: 'Invalid page title' });
    }

    const trimmedTitle = title.trim();
    let updatePage;
    let result;

    if (userRole === 'super-admin') {
        updatePage = db.prepare('UPDATE pages SET title = ? WHERE id = ?');
        result = updatePage.run(trimmedTitle, id);
    } else {
        updatePage = db.prepare(`UPDATE pages SET title = ? WHERE id = ? AND ( owner_id = ? OR EXISTS ( SELECT 1 FROM page_shares WHERE page_id = pages.id AND user_id = ? AND role = 'editor'))`);
        result = updatePage.run(trimmedTitle, id, userId, userId);
    }

    if (result.changes === 0) {
        return res.status(404).json({ error: 'Page not found' });
    }

    return res.json({ message: 'Page updated successfully', id, title: trimmedTitle });
});

app.delete('/pages/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const userId = req.user.id;
    const userRole = req.user.role;

    if (id <= 0 || !Number.isSafeInteger(id)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    let deletePage;
    let result;

    if (userRole === 'super-admin') {
        deletePage = db.prepare('DELETE FROM pages WHERE id = ?');
        result = deletePage.run(id);
    } else {
        deletePage = db.prepare('DELETE FROM pages WHERE id = ? AND owner_id = ?');
        result = deletePage.run(id, userId);
    }

    if (result.changes === 0) {
        return res.status(404).json({ error: 'Page not found' });
    }

    return res.status(204).end();
});

app.patch('/pages/:id/publish', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const userId = req.user.id;
    const userRole = req.user.role;
    const isPublished = req.body?.is_published;

    if (id <= 0 || !Number.isSafeInteger(id)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    if (typeof isPublished !== 'boolean') {
        return res.status(400).json({ error: 'Invalid is_published value' });
    }

    let updatePage;
    let result;

    if (userRole === 'super-admin') {
        updatePage = db.prepare('UPDATE pages SET is_published = ? WHERE id = ?');
        result = updatePage.run(isPublished ? 1 : 0, id);
    } else {
        updatePage = db.prepare('UPDATE pages SET is_published = ? WHERE id = ? AND owner_id = ?');
        result = updatePage.run(isPublished ? 1 : 0, id, userId);
    }

    if (result.changes === 0) {
        return res.status(404).json({ error: 'Page not found' });
    }

    return res.json({ message: 'Page publish status updated successfully', id, is_published: isPublished });
});

app.get('/public/pages/:id', (req, res) => {
    const id = Number(req.params.id);

    if (id <= 0 || !Number.isSafeInteger(id)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    const getPage = db.prepare('SELECT id, title, owner_id, is_published FROM pages WHERE id = ? AND is_published = 1');
    const page = getPage.get(id);

    if (!page) {
        return res.status(404).json({ error: 'Page not found or not published' });
    }

    return res.json({ ...page, blocks: readTree(id) });
});

app.post('/pages/:id/share', requireAuth, (req, res) => {
    const pageId = Number(req.params.id);
    const userId = req.user.id;
    const userRole = req.user.role;
    const targetUserId = req.body?.user_id;
    const role = req.body?.role;

    if (pageId <= 0 || !Number.isSafeInteger(pageId)) {
        return res.status(400).json({ error: 'Invalid page ID' });
    }

    if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
        return res.status(400).json({ error: 'Invalid target user ID' });
    }

    if (role !== 'viewer' && role !== 'editor') {
        return res.status(400).json({ error: 'Invalid role. Must be "viewer" or "editor"' });
    }

    const getPage = db.prepare('SELECT * FROM pages WHERE id = ?');
    const page = getPage.get(pageId);
    const getTargetUser = db.prepare('SELECT id FROM users WHERE id = ?');

    if (!page) {
        return res.status(404).json({ error: 'Page not found' });
    }

    if (userRole !== 'super-admin' && page.owner_id !== userId) {
        return res.status(403).json({ error: 'You do not have permission to share this page' });
    }

    if (targetUserId === page.owner_id) {
        return res.status(400).json({
            error: 'Cannot share page with its owner'
        });
    }

    const targetUser = getTargetUser.get(targetUserId);

    if (!targetUser) {
        return res.status(404).json({ error: 'Target user not found' });
    }

    if (!userId) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    const insertShare = db.prepare('INSERT INTO page_shares (page_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(page_id, user_id) DO UPDATE SET role = excluded.role');
    insertShare.run(pageId, targetUserId, role);

    return res.json({ message: 'Page shared successfully', page_id: pageId, user_id: targetUserId, role });

});

app.use(blockRoutes);

if (require.main === module) {
    app.listen(port, () => {
        console.log(`Server is running on port ${port}`);
    });
}

module.exports = app;
