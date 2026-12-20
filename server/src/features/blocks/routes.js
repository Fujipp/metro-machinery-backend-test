const express = require('express');
const { randomUUID } = require('node:crypto');
const { db } = require('../../database/connection');
const { requireAuth } = require('../auth/require-auth');
const { check, validId, validateData, parseUpload, BlockError } = require('./validation');
const { readBlock, requirePage, record, checkParent, positionFor, moveBlock, changeTrash } = require('./store');

const { notifyPage } = require('./events');
const router = express.Router();

// Lock before reading the version. Keep asynchronous file processing outside the transaction.
function write(status, action, operation) {
    return (req, res) => {
        let result;
        db.exec('BEGIN IMMEDIATE');
        try {
            result = operation(req, req.body ?? {});
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        notifyPage(result.page_id, action);
        if (req.sourcePageId && req.sourcePageId !== result.page_id) {
            notifyPage(req.sourcePageId, action);
        }
        return res.status(status).json(result);
    };
}

function editable(req, body, restoring = false) {
    const block = readBlock(validId(Number(req.params.id)));
    check(block, 'Block not found', 404);
    requirePage(block.page_id, req.user);
    const version = body.version ?? Number(req.get('If-Match')?.replace(/^"(\d+)"$/, '$1'));
    check(Number.isSafeInteger(version) && version > 0, 'Supply version or If-Match');
    check(version === block.version, 'Block has changed. Reload before retrying', 409);
    check((block.deleted_at !== null) === restoring, 'Block not found', 404);
    return block;
}

function imageFor(req, type, previous) {
    if (type !== 'image') {
        check(!req.file, 'Only image blocks accept files');
        return null;
    }
    if (!req.file) {
        check(previous, 'Upload the image in the file field');
        return previous.url;
    }
    return '/block-images/' + randomUUID();
}

function saveImage(file, id, url) {
    if (!file) return;
    db.prepare(`
        INSERT INTO block_images (id, block_id, mime, content) VALUES (?, ?, ?, ?)
        ON CONFLICT(block_id) DO UPDATE SET id = excluded.id, mime = excluded.mime, content = excluded.content
    `).run(url.split('/').at(-1), id, file.mimetype, file.buffer);
}

router.post('/pages/:id/blocks', requireAuth, parseUpload, write(201, 'block.create', (req, body) => {
    const pageId = validId(Number(req.params.id));
    requirePage(pageId, req.user);
    const { type, parent_id: parentId = null } = body;
    const url = imageFor(req, type);
    const data = validateData(type, body.data ?? (req.file ? {} : null), req.user, null, url);
    checkParent(pageId, parentId, [{ toggle_depth: type === 'toggle' ? 1 : 0 }]);
    const position = positionFor(pageId, parentId, body.after_id);
    const result = db.prepare(`
        INSERT INTO blocks (page_id, parent_id, type, data, position, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(pageId, parentId, type, JSON.stringify(data), position, req.user.id);
    saveImage(req.file, result.lastInsertRowid, url);
    return record(result.lastInsertRowid, req.user, 'create');
}));

router.patch('/blocks/:id', requireAuth, parseUpload, write(200, 'block.update', (req, body) => {
    const block = editable(req, body);
    check(body.type === undefined || body.type === block.type, 'Cannot change block type');
    const url = imageFor(req, block.type, block.data);
    const data = validateData(block.type, body.data ?? (req.file ? {} : null), req.user, block.data, url);
    db.prepare(`
        UPDATE blocks SET data = ?, version = version + 1, updated_at = unixepoch() WHERE id = ?
    `).run(JSON.stringify(data), block.id);
    saveImage(req.file, block.id, url);
    return record(block.id, req.user, 'update', block);
}));

router.patch('/blocks/:id/move', requireAuth, write(200, 'block.move', (req, body) => {
    const block = editable(req, body);
    req.sourcePageId = block.page_id;
    return moveBlock(block, body, req.user);
}));

router.delete('/blocks/:id', requireAuth, write(200, 'block.delete', (req, body) => {
    return changeTrash(editable(req, body), req.user, false);
}));

router.post('/blocks/:id/restore', requireAuth, write(200, 'block.restore', (req, body) => {
    return changeTrash(editable(req, body, true), req.user, true);
}));

router.get('/blocks/:id/history', requireAuth, (req, res) => {
    const block = readBlock(validId(Number(req.params.id)));
    check(block, 'Block not found', 404);
    requirePage(block.page_id, req.user);
    const rows = db.prepare(`
        SELECT actor_id, actor_name, action, changed_at, before_data, after_data
        FROM block_history WHERE block_id = ? ORDER BY id DESC
    `).all(block.id);
    res.json({ history: rows.map(({ before_data, after_data, ...event }) => ({
        ...event, before: JSON.parse(before_data), after: JSON.parse(after_data)
    })) });
});

router.get('/block-images/:imageId', (req, res) => {
    const image = db.prepare(`
        SELECT b.page_id, p.is_published, i.mime, i.content
        FROM block_images i JOIN blocks b ON b.id = i.block_id JOIN pages p ON p.id = b.page_id
        WHERE i.id = ? AND b.deleted_at IS NULL
    `).get(req.params.imageId);
    check(image, 'Image not found', 404);
    function send() {
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        res.type(image.mime).send(Buffer.from(image.content));
    }
    if (image.is_published) return send();
    return requireAuth(req, res, () => {
        requirePage(image.page_id, req.user, false);
        send();
    });
});

router.use((error, req, res, next) => {
    if (!(error instanceof BlockError)) return next(error);
    res.status(error.status).json({ error: error.message });
});

module.exports = router;
