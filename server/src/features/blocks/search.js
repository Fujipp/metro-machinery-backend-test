const { db } = require('../../database/connection');

// SQLite's built-in lower() only folds ASCII. Normalize both sides of the search.
function normalize(value) {
    return value.normalize('NFC').toLowerCase();
}

db.function('search_normalize', { deterministic: true }, normalize);

// Match individual text values, including nested checklist items and post tags.
// EXISTS returns each block only once even if several fields match.
const search = db.prepare(`
    WITH matches AS MATERIALIZED (
        SELECT b.id
        FROM blocks b JOIN pages p ON p.id = b.page_id
        WHERE b.deleted_at IS NULL
          AND ($admin = 1 OR p.owner_id = $user OR EXISTS (
              SELECT 1 FROM page_shares s WHERE s.page_id = p.id AND s.user_id = $user
          ))
          AND EXISTS (
              SELECT 1 FROM json_tree(b.data) field
              WHERE field.type = 'text' AND field.key IS NOT 'url'
                AND instr(search_normalize(field.value), $query) > 0
          )
    ), selected AS (
        SELECT id FROM matches ORDER BY id DESC LIMIT $limit OFFSET $offset
    )
    SELECT totals.total, b.id, b.page_id, p.title AS page_title, b.parent_id,
           b.type, b.data, b.version, b.position
    FROM (SELECT count(*) AS total FROM matches) totals
    LEFT JOIN selected ON 1
    LEFT JOIN blocks b ON b.id = selected.id
    LEFT JOIN pages p ON p.id = b.page_id
    ORDER BY b.id DESC
`);

function searchBlocks(req, res) {
    const { q } = req.query;
    if (typeof q !== 'string' || !q.trim()) {
        return res.status(400).json({ error: 'Provide a non-empty search term in q' });
    }
    const { page, limit, offset } = req.pagination;
    const rows = search.all({
        admin: Number(req.user.role === 'super-admin'),
        user: req.user.id, query: normalize(q.trim()), limit, offset
    });
    const total = rows[0].total;
    // The left join still supplies a count when a page is empty.
    const results = rows.filter(row => row.id !== null).map(({ total, data, ...block }) => ({
        ...block, data: JSON.parse(data)
    }));
    res.json({ page, limit, total, totalPages: Math.ceil(total / limit), results });
}

module.exports = { searchBlocks };
