const { db } = require('../../database/connection');

function normalize(value) {
    return value.normalize('NFC').toLowerCase();
}

// Both SQLite engines support json_tree. Match normalized Unicode in JS since
// user-defined SQL functions are unavailable on the replicated database.
const searchable = db.prepare(`
    SELECT b.id, b.page_id, p.title AS page_title, b.parent_id, b.type, b.data,
           b.version, b.position, json_group_array(field.value) AS fragments
    FROM blocks b JOIN pages p ON p.id = b.page_id
    JOIN json_tree(b.data) field
    WHERE b.deleted_at IS NULL AND field.type = 'text' AND field.key IS NOT 'url'
      AND ($admin = 1 OR p.owner_id = $user OR EXISTS (
          SELECT 1 FROM page_shares s WHERE s.page_id = p.id AND s.user_id = $user
      ))
    GROUP BY b.id ORDER BY b.id DESC
`);

function searchBlocks(req, res) {
    const { q } = req.query;
    if (typeof q !== 'string' || !q.trim()) {
        return res.status(400).json({ error: 'Provide a non-empty search term in q' });
    }
    const { page, limit, offset } = req.pagination;
    const query = normalize(q.trim());
    const rows = searchable.iterate({ admin: Number(req.user.role === 'super-admin'), user: req.user.id });
    let total = 0;
    const results = [];
    for (const { fragments, data, ...block } of rows) {
        if (!JSON.parse(fragments).some(value => normalize(value).includes(query))) continue;
        if (total >= offset && results.length < limit) results.push({ ...block, data: JSON.parse(data) });
        total += 1;
    }
    res.json({ page, limit, total, totalPages: Math.ceil(total / limit), results });
}

module.exports = { searchBlocks };
