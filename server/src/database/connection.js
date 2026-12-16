const { DatabaseSync } = require('node:sqlite');
const { join } = require('node:path');

const db = new DatabaseSync(join(__dirname, 'block-pages.db'));

module.exports = { db };