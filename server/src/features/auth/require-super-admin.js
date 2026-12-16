function requireSuperAdmin(req, res, next) {
    if (req.user.role !== 'super-admin') {
        return res.status(403).json({ error: 'Forbidden: Super Admins only' });
    }
    next();
}

module.exports = {requireSuperAdmin};