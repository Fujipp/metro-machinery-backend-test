const express = require('express');
const swaggerUi = require('swagger-ui-express');
const openapi = require('./src/openapi');
const authRoutes = require('./src/features/auth/auth.routes');
const { requireAuth } = require('./src/features/auth/require-auth');
const { requireSuperAdmin } = require('./src/features/auth/require-super-admin');
const { db } = require('./src/database/connection');
const blockRoutes = require('./src/features/blocks/routes');
const { readTree } = require('./src/features/blocks/store');
const { searchBlocks } = require('./src/features/blocks/search');
const { subscribe, notifyPage } = require('./src/features/blocks/events');
const app = express();
const port = Number(process.env.PORT || 3000);

app.use(express.json());
app.get('/openapi.json', (req, res) => res.json(openapi));
app.use('/docs', swaggerUi.serve, swaggerUi.setup(null, {
    customSiteTitle: 'Block Pages API',
    swaggerOptions: {
        url: '/openapi.json',
        validatorUrl: null,
        docExpansion: 'none',
        filter: true,
        deepLinking: true
    }
}));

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

app.use(authRoutes);

app.get('/admin/check', requireAuth, requireSuperAdmin, (req, res) => {
    return res.json({ message: 'You are a super admin', user: req.user });
});

app.use('/admin/users', requireAuth, requireSuperAdmin, require('./src/features/users/routes'));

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

function paginate(req, res, next) {
    if (Array.isArray(req.query.page) || Array.isArray(req.query.limit)) {
        return res.status(400).json({ error: 'Specify page and limit only once' });
    }
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 10);

    if (!Number.isSafeInteger(page) || page <= 0) {
        return res.status(400).json({ error: 'Invalid page number' });
    }

    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) {
        return res.status(400).json({ error: 'Invalid limit' });
    }

    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) {
        return res.status(400).json({ error: 'Page offset is too large' });
    }
    req.pagination = { page, limit, offset };
    next();
}

app.get('/search', requireAuth, paginate, searchBlocks);

app.get('/pages', requireAuth, paginate, (req, res) => {
    const { page, limit, offset } = req.pagination;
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

app.get('/pages/:id/events', requireAuth, subscribe);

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

    notifyPage(id, 'rename');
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

    notifyPage(id, 'delete');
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

    notifyPage(id, 'publish');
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

    const getPage = db.prepare(`
        SELECT p.owner_id FROM pages p
        WHERE p.id = ? AND (
            ? = 'super-admin' OR p.owner_id = ? OR EXISTS (
                SELECT 1 FROM page_shares WHERE page_id = p.id AND user_id = ?
            )
        )
    `);
    const page = getPage.get(pageId, userRole, userId, userId);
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

    notifyPage(pageId, 'share');
    return res.json({ message: 'Page shared successfully', page_id: pageId, user_id: targetUserId, role });

});

app.use(blockRoutes);

if (require.main === module) {
    const { seed, localKey } = require('./src/database/seed');
    if (process.env.SEED_LOCAL_DEMO === '1') {
        const directory = require('node:path').dirname(process.env.BLOCK_PAGES_DB);
        seed(db, process.env.TEST_ACCOUNT_KEY || localKey(directory), directory);
    } else if (process.env.TEST_ACCOUNT_KEY) {
        seed(db, process.env.TEST_ACCOUNT_KEY);
    }

    app.listen(port, '0.0.0.0', () => {
        console.log(`Server is running on port ${port}`);
    });
}

module.exports = app;
