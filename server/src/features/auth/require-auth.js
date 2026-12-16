const { createHash } = require('node:crypto');
const { db } = require('../../database/connection');

function requireAuth(req, res, next) {
    const authHeader = req.headers['authorization'];
    const [scheme, token] = (authHeader ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
        return res.status(401).json({ error: 'Authorization header missing' });
    } 
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const getSession = db.prepare('SELECT users.id, users.username, users.role FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.is_active = 1');
    const session = getSession.get(tokenHash, Math.floor(Date.now() / 1000));
    if (!session) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    req.user = session;
    next();
}

module.exports = {requireAuth};