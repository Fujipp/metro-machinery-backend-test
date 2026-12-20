const { db } = require('../../database/connection');

const streams = new Map();
const authorized = db.prepare(`
    SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
    JOIN pages p ON p.id = ?
    WHERE s.token_hash = ? AND s.expires_at > unixepoch() AND u.is_active = 1
      AND (p.owner_id = u.id OR u.role = 'super-admin' OR EXISTS (
          SELECT 1 FROM page_shares WHERE page_id = p.id AND user_id = u.id
      ))
`);

function subscribe(req, res) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid page ID' });
    const tokenHash = req.sessionHash;
    if (!authorized.get(id, tokenHash)) return res.status(404).json({ error: 'Page not found' });

    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no'
    });
    res.write(': connected\n\n');
    const listeners = streams.get(id) ?? new Set();
    streams.set(id, listeners);
    function send(message) {
        try {
            if (!authorized.get(id, tokenHash) || !res.write(message)) res.end();
        } catch {
            res.end();
        }
    }
    listeners.add(send);
    const timer = setInterval(() => send(': heartbeat\n\n'), 15000);
    res.on('close', () => {
        clearInterval(timer);
        listeners.delete(send);
        if (!listeners.size) streams.delete(id);
    });
}

function notifyPage(id, action) {
    const listeners = streams.get(id);
    if (!listeners) return;
    const message = JSON.stringify({ page_id: id, action });
    for (const send of listeners) send('event: page-change\ndata: ' + message + '\n\n');
}

module.exports = { subscribe, notifyPage };
