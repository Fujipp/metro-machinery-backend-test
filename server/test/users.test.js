const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
process.env.BLOCK_PAGES_DB = ':memory:';
const app = require('../index');
const { db } = require('../src/database/connection');

test('Admin user management preserves pages and revokes deleted accounts', async t => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const url = 'http://127.0.0.1:' + server.address().port;
    for (const id of [1, 2, 3]) {
        db.prepare("INSERT INTO users VALUES (?, ?, ?, 'fixture', ?, ?)").run(
            id, 'user' + id, id + '@example.com', id === 3 ? 0 : 1, id === 1 ? 'super-admin' : 'user');
        db.prepare('INSERT INTO sessions VALUES (?, ?, unixepoch()+3600)')
            .run(createHash('sha256').update('token' + id).digest('hex'), id);
    }
    async function request(method, path, status, body, id = 1) {
        const res = await fetch(url + path, {
            method, headers: { authorization: 'Bearer token' + id, 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
        assert.equal(res.status, status, method + ' ' + path);
        if (status !== 204) return res.json();
    }
    const users = '/admin/users';
    await request('GET', users, 403, undefined, 2);
    await request('DELETE', users + '/1', 409);
    const pending = await request('GET', users + '/pending', 200);
    assert.deepEqual(pending.users.map(user => user.id), [3]);
    await request('PATCH', users + '/3/activate', 200);
    await request('PATCH', users + '/3', 200, { email: 'new@example.com', username: 'updated' });
    await request('PATCH', users + '/3', 409, { email: '2@example.com', username: 'duplicate' });
    const list = await request('GET', users, 200);
    assert.deepEqual(list.users[2], { id: 3, username: 'updated', email: 'new@example.com', role: 'user', is_active: 1 });
    db.exec(`
        INSERT INTO pages VALUES (1,'page',2,0);
        INSERT INTO page_shares VALUES (1,1,'viewer'),(1,3,'editor');
    `);
    const block = await request('POST', '/pages/1/blocks', 201, {type:'text', data:{text:'keep'}}, 2);
    await request('DELETE', users + '/2', 204);
    await request('DELETE', users + '/2', 404);
    await request('GET', '/me', 401, undefined, 2);
    const page = await request('GET', '/pages/1', 200, undefined, 3);
    assert.equal(page.owner_id, 1);
    assert.equal(page.blocks[0].data.text, 'keep');
    assert.equal(page.blocks[0].created_by, null);
    const { history } = await request('GET', '/blocks/' + block.id + '/history', 200);
    assert.equal(history[0].actor_name, 'user2');
    assert.equal(db.prepare('SELECT count(*) AS n FROM page_shares').get().n, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
