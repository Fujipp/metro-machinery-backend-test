const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

function hashPassword(password) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;

}

function verifyPassword(password, storedHash) {
    const [salt, savedHash] = storedHash.split(':');
    const computedHash = scryptSync(password, salt, 64);
    const expectedHash = Buffer.from(savedHash, 'hex');

    return computedHash.length === expectedHash.length &&
        timingSafeEqual(computedHash, expectedHash);
}

module.exports = { hashPassword, verifyPassword };
