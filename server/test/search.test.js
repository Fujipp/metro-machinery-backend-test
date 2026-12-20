const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
process.env.BLOCK_PAGES_DB = ':memory:';
const app = require('../index');
const { db } = require('../src/database/connection');

test('Search follows page access, pagination and changes to blocks', async t => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const id of [1, 2, 3, 4, 5]) {
        db.prepare("INSERT INTO users VALUES (?, ?, ?, 'fixture', 1, ?)")
            .run(id, 'user' + id, id + '@example.com', id === 5 ? 'super-admin' : 'user');
        db.prepare('INSERT INTO sessions VALUES (?, ?, unixepoch()+3600)')
            .run(createHash('sha256').update('token' + id).digest('hex'), id);
    }
    db.exec(`
        INSERT INTO pages VALUES (1,'Project',1,0),(2,'Other',4,0);
        INSERT INTO page_shares VALUES (1,2,'editor'),(1,3,'viewer');
    `);
    async function api(path, user, status = 200, method = 'GET', body) {
        const headers = { 'Content-Type': 'application/json' };
        if (user) headers.Authorization = 'Bearer token' + user;
        const res = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
        assert.equal(res.status, status, path);
        return res.json();
    }
    function create(type, data, parent_id) {
        return api('/pages/1/blocks', 1, 201, 'POST', { type, data, parent_id });
    }
    const toggle = await create('toggle', { title: 'Sample' });
    const child = await create('text', { text: 'Sample ไทย 100%_OK' }, toggle.id);
    await create('heading', { text: 'Sample Heading', level: 2 });
    await create('post', { title: 'Sample', body: 'sample', tags: ['SAMPLE', 'café'] });
    await create('checklist', { items: [{ text: 'Sample', done: true }] });
    db.prepare("INSERT INTO blocks(page_id,type,data,position) VALUES(1,'image',?,6000),(2,'text',?,1000)")
        .run(JSON.stringify({ alt: 'Sample', caption: 'caption text', url: '/hidden-url' }),
            JSON.stringify({ text: 'sample private' }));

    await t.test('One hit per block, scoped totals and nested content', async () => {
        for (const [user, count] of [[1, 6], [2, 6], [3, 6], [4, 1], [5, 7]]) {
            const response = await api('/search?q=SaMpLe', user);
            assert.equal(response.total, count);
            assert.equal(response.results.length, count);
        }
        const result = await api('/search?q=ไทย', 3);
        assert.equal(result.results[0].id, child.id);
        assert.equal(result.results[0].parent_id, toggle.id);
        assert.equal(result.results[0].page_title, 'Project');
        assert.equal(result.results[0].data.text, 'Sample ไทย 100%_OK');
        for (const term of ['%', '_', 'cafe\u0301', 'caption text']) {
            assert.equal((await api('/search?q=' + encodeURIComponent(term), 2)).total, 1);
        }
        for (const term of ['hidden-url', 'owner_id', 'private', 'done', "' OR 1=1 --"]) {
            assert.equal((await api('/search?q=' + encodeURIComponent(term), 3)).total, 0);
        }
        const page = await api('/search?q=sample&page=2&limit=4', 3);
        assert.equal(page.totalPages, 2);
        assert.deepEqual(page.results.map(row => row.id), [child.id, toggle.id]);
        const empty = await api('/search?q=sample&page=3&limit=4', 3);
        assert.equal(empty.total, 6);
        assert.deepEqual(empty.results, []);
    });

    await t.test('Invalid requests and authentication', async () => {
        await api('/search?q=sample', null, 401);
        await api('/search?q=sample', '1 extra', 401);
        const share = { user_id: 5, role: 'viewer' };
        await api('/pages/1/share', 4, 404, 'POST', share);
        await api('/pages/999/share', 4, 404, 'POST', share);
        await api('/pages/1/share', 3, 403, 'POST', share);
        for (const query of ['', '?q=+', '?q=x&q=y', '?q=x&limit=101', '?q=x&page=0']) {
            await api('/search' + query, 1, 400);
        }
        for (const path of ['/pages?', '/search?q=a&']) {
            await api(path + 'page=9007199254740991&limit=100', 1, 400);
            await api(path + 'limit=1&limit=2', 1, 400);
        }
        const account = { username: '    ', email: 'valid@example.com', password: 'abcdefgh' };
        await api('/register', null, 400, 'POST', account);
        await api('/register', null, 400, 'POST', { ...account, username: 'test', email: 'a @b.com' });
    });

    await t.test('Edits, deletion, restore, moves and revoked access affect results immediately', async () => {
        const path = '/blocks/' + toggle.id;
        await api(path, 2, 200, 'DELETE', { version: 1 });
        assert.equal((await api('/search?q=sample', 1)).total, 4);
        assert.equal((await api('/search?q=ไทย', 5)).total, 0);
        await api(path + '/restore', 1, 200, 'POST', { version: 2 });
        assert.equal((await api('/search?q=ไทย', 3)).total, 1);
        await api(path + '/move', 5, 200, 'PATCH', { version: 3, page_id: 2 });
        assert.equal((await api('/search?q=ไทย', 3)).total, 0);
        assert.equal((await api('/search?q=ไทย', 4)).results[0].page_id, 2);
        await api('/blocks/' + child.id, 4, 200, 'PATCH', { version: 4, data: { text: 'updated' } });
        assert.equal((await api('/search?q=ไทย', 5)).total, 0);
        db.exec('DELETE FROM page_shares WHERE user_id = 3');
        assert.equal((await api('/search?q=sample', 3)).total, 0);
    });
});
