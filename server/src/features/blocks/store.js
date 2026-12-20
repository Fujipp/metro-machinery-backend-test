const { db } = require('../../database/connection');
const { check, validId } = require('./validation');

function readBlock(id) {
    const row = db.prepare('SELECT * FROM blocks WHERE id = ?').get(id);
    if (row) row.data = JSON.parse(row.data);
    return row;
}

function readTree(pageId) {
    const rows = db.prepare(`
        SELECT * FROM blocks WHERE page_id = ? AND deleted_at IS NULL
        ORDER BY position, id
    `).all(pageId);
    const byId = new Map();
    const roots = [];
    for (const row of rows) {
        row.data = JSON.parse(row.data);
        row.children = [];
        byId.set(row.id, row);
    }
    for (const row of rows) {
        if (row.parent_id === null) roots.push(row);
        else byId.get(row.parent_id)?.children.push(row);
    }
    return roots;
}

function requirePage(pageId, user, edit = true) {
    const page = db.prepare(`
        SELECT p.owner_id, s.role FROM pages p
        LEFT JOIN page_shares s ON s.page_id = p.id AND s.user_id = ?
        WHERE p.id = ?
    `).get(user.id, validId(pageId));
    const allowed = page && (user.role === 'super-admin' || page.owner_id === user.id ||
        page.role === 'editor' || (!edit && page.role === 'viewer'));
    check(allowed, 'Page not found', 404);
}

function record(id, user, action, before = null) {
    const after = readBlock(id);
    db.prepare(`
        INSERT INTO block_history (block_id, actor_id, actor_name, action, before_data, after_data)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, user.id, user.username, action, before && JSON.stringify(before), JSON.stringify(after));
    return after;
}

// Include deleted descendants on moves so later restores stay on the same page.
function subtree(root) {
    const rows = db.prepare(`
        WITH RECURSIVE branch(id, toggle_depth) AS (
            SELECT id, type = 'toggle' FROM blocks WHERE id = ?
            UNION ALL
            SELECT b.id, branch.toggle_depth + (b.type = 'toggle')
            FROM blocks b JOIN branch ON b.parent_id = branch.id
        )
        SELECT * FROM branch
    `).all(root.id);
    return rows;
}

function checkParent(pageId, parentId, branch) {
    let depth = branch.reduce((max, node) => Math.max(max, node.toggle_depth), 0);
    while (parentId !== null) {
        const parent = readBlock(validId(parentId));
        check(parent && parent.page_id === pageId && parent.deleted_at === null &&
            parent.type === 'toggle', 'Parent must be an active toggle on this page');
        check(!branch.some(node => node.id === parent.id), 'Cannot move inside this subtree');
        depth += 1;
        check(depth <= 3, 'Maximum toggle depth is 3');
        parentId = parent.parent_id;
    }
}

// Deleted rows reserve their positions until restore. Rebalance only this sibling
// list when floating-point precision leaves no midpoint between adjacent ranks.
function positionFor(pageId, parentId, afterId, movingId = null) {
    const siblings = db.prepare(`
        SELECT id, position, deleted_at FROM blocks
        WHERE page_id = ? AND parent_id IS ? AND id IS NOT ?
        ORDER BY position, id
    `).all(pageId, parentId, movingId);
    if (!siblings.length && afterId == null) return 1000;
    if (afterId === undefined) return siblings.at(-1).position + 1000;
    if (afterId === null) return siblings[0].position - 1000;
    validId(afterId);
    const index = siblings.findIndex(row => row.id === afterId && row.deleted_at === null);
    check(index >= 0, 'after_id must be an active sibling');
    const left = siblings[index].position;
    if (!siblings[index + 1]) return left + 1000;
    const right = siblings[index + 1].position;
    const middle = (left + right) / 2;
    if (middle > left && middle < right) return middle;
    const update = db.prepare('UPDATE blocks SET position = ? WHERE id = ?');
    siblings.forEach((row, i) => update.run((i + 1) * 1000, row.id));
    return (index + 1) * 1000 + 500;
}

function moveBlock(root, body, user) {
    const pageId = body.page_id === undefined ? root.page_id : validId(body.page_id);
    requirePage(pageId, user);
    const parentId = body.parent_id === undefined
        ? (pageId === root.page_id ? root.parent_id : null)
        : body.parent_id;
    const branch = subtree(root);
    checkParent(pageId, parentId, branch);
    const position = positionFor(pageId, parentId, body.after_id, root.id);
    const update = db.prepare(`
        UPDATE blocks SET page_id = ?, parent_id = ?, position = ?,
            version = version + 1, updated_at = unixepoch() WHERE id = ?
    `);
    let result;
    for (const node of branch) {
        const isRoot = node.id === root.id;
        if (!isRoot && pageId === root.page_id) continue;
        const before = readBlock(node.id);
        update.run(pageId, isRoot ? parentId : before.parent_id,
            isRoot ? position : before.position, node.id);
        const after = record(node.id, user, 'move', before);
        if (isRoot) result = after;
    }
    return result;
}

function changeTrash(root, user, restore) {
    const now = Math.floor(Date.now() / 1000);
    const branch = subtree(root);
    if (restore) {
        const group = db.prepare('SELECT root_id FROM block_trash WHERE block_id = ?').get(root.id);
        check(group?.root_id === root.id, 'Restore the deleted parent first', 409);
        check(now < root.deleted_at + 7 * 86400, 'Restore window expired', 410);
        checkParent(root.page_id, root.parent_id, branch);
    }
    const mark = db.prepare('INSERT INTO block_trash (block_id, root_id) VALUES (?, ?)');
    const clear = db.prepare('DELETE FROM block_trash WHERE block_id = ? AND root_id = ?');
    const update = db.prepare(`
        UPDATE blocks SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?
    `);
    for (const node of branch) {
        const before = readBlock(node.id);
        if (restore) {
            if (!clear.run(node.id, root.id).changes) continue;
        } else {
            if (before.deleted_at !== null) continue;
            mark.run(node.id, root.id);
        }
        update.run(restore ? null : now, now, node.id);
        record(node.id, user, restore ? 'restore' : 'delete', before);
    }
    return readBlock(root.id);
}

module.exports = { readBlock, readTree, requirePage, record, checkParent, positionFor, moveBlock, changeTrash };
