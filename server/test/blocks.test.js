const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
process.env.BLOCK_PAGES_DB = ':memory:';
const app = require('../index');
const { db } = require('../src/database/connection');

test('Block API', async t => {
    const server = app.listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
    t.after(() => server.close());
    const url = 'http://127.0.0.1:' + server.address().port;
    for (const id of [1, 2, 3, 4]) {
        db.prepare("INSERT INTO users VALUES (?, ?, ?, 'fixture', 1, 'user')")
            .run(id, 'user' + id, id + '@example.com');
        db.prepare('INSERT INTO sessions VALUES (?, ?, unixepoch()+3600)')
            .run(createHash('sha256').update('token' + id).digest('hex'), id);
    }
    db.exec(`
        INSERT INTO pages VALUES (1,'one',1,0),(2,'two',1,1),(3,'private',4,0);
        INSERT INTO page_shares VALUES (1,2,'editor'),(1,3,'viewer');
    `);

    async function api(method, path, body, status = 200, user = 1) {
        const headers = {};
        if (user) headers.Authorization = 'Bearer token' + user;
        if (body && !(body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        const res = await fetch(url + path, { method, headers, body });
        const result = await res.json();
        assert.equal(res.status, status, path + ' ' + JSON.stringify(result));
        return result;
    }
    const create = (body, status = 201, user) => api('POST', '/pages/1/blocks', body, status, user);
    const read = () => api('GET', '/pages/1');
    const toggle = { type: 'toggle', data: { title: 'list' } };
    const text = { type: 'text', data: { text: 'hello' } };
    const heading = { type: 'heading', data: { text: 'title', level: 2 } };
    const move = (block, options, status) => api('PATCH', '/blocks/' + block.id + '/move',
        { version: block.version, ...options }, status);

    await t.test('Permissions, validation and ordering', async () => {
        await create(text, 404, 3);
        await create({ type: 'heading', data: { text: 'x', level: 4 } }, 400);
        await create({ type: 'text', data: { text: 'x'.repeat(10001) } }, 400);
        await create({ type: 'checklist', data: { items: Array(51).fill({ text: 'x', done: true }) } }, 400);
        await create({ type: 'post', data: { title: 'post', tags: Array(6).fill('x') } }, 400);
        const tail = await create(text, 201, 2);
        const head = await create({ ...heading, after_id: null });
        const middle = await create({ type: 'post', data: { title: 'post', author: 'fake' }, after_id: head.id });
        assert.equal(middle.data.author, 'user1');
        assert.deepEqual((await read()).blocks.map(b => b.id), [head.id, middle.id, tail.id]);
        await move(tail, { after_id: null });
        assert.deepEqual((await read()).blocks.map(b => b.id), [tail.id, head.id, middle.id]);
    });

    await t.test('Nested moves, cycles, depth and destination permissions', async () => {
        const root = await create(toggle);
        const child = await create({ ...toggle, parent_id: root.id });
        const third = await create({ ...toggle, parent_id: child.id });
        await create({ ...toggle, parent_id: third.id }, 400);
        await move(root, { parent_id: child.id }, 400);
        await move(root, { page_id: 3 }, 404);
        const item = await create({ type: 'checklist', parent_id: third.id, data: { items: [{ text: 'a', done: false }] } });
        await move(root, { page_id: 2 });
        const page = await api('GET', '/public/pages/2', undefined, 200, null);
        assert.equal(page.blocks[0].children[0].children[0].children[0].id, item.id);
        assert.ok(!(await read()).blocks.some(b => b.id === root.id));
        await api('GET', '/blocks/' + root.id + '/history', undefined, 404, 2);
    });

    await t.test('Only one simultaneous edit succeeds and history records both snapshots', async () => {
        const block = await create(text);
        const path = '/blocks/' + block.id;
        const responses = await Promise.all([1, 2].map(id => fetch(url + path, {
            method: 'PATCH', headers: { authorization: 'Bearer token' + id, 'content-type': 'application/json' },
            body: JSON.stringify({ data: { text: 'update' }, version: 1 })
        })));
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        const { history } = await api('GET', path + '/history');
        assert.equal(history.length, 2);
        assert.equal(history[0].before.data.text, 'hello');
        assert.equal(history[0].after.data.text, 'update');
    });

    await t.test('Restore only the deleted branch in place and enforce seven days', async () => {
        const root = await create(toggle);
        const a = await create({ ...text, parent_id: root.id });
        const b = await create({ ...text, parent_id: root.id });
        await api('DELETE', '/blocks/' + a.id, { version: 1 });
        const path = '/blocks/' + root.id;
        await api('DELETE', path, { version: 1 });
        assert.ok(!(await read()).blocks.some(row => row.id === root.id));
        await api('POST', path + '/restore', { version: 2 });
        const restored = (await read()).blocks.find(row => row.id === root.id);
        assert.equal(restored.position, root.position);
        assert.deepEqual(restored.children.map(row => row.id), [b.id]);
        db.prepare('UPDATE blocks SET deleted_at = unixepoch()-604800 WHERE id = ?').run(a.id);
        await api('POST', '/blocks/' + a.id + '/restore', { version: 2 }, 410);
    });

    await t.test('Images require real uploads and follow page permissions', async () => {
        function form(bytes, mime) {
            const body = new FormData();
            body.set('type', 'image');
            body.set('data', JSON.stringify({ alt: 'sample' }));
            body.set('file', new Blob([bytes], { type: mime }), 'sample');
            return body;
        }
        await create(form('bad', 'image/png'), 400);
        await create(form(Buffer.alloc(5242881), 'image/png'), 413);
        await create({ type: 'image', data: { url: '/fake' } }, 400);
        for (const format of ['jpeg', 'png', 'webp']) {
            const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } })
                .toFormat(format).toBuffer();
            if (format === 'jpeg') {
                const exactLimit = Buffer.alloc(5 * 1024 * 1024);
                bytes.copy(exactLimit);
                await create(form(exactLimit, 'image/jpeg'));
            }
            const block = await create(form(bytes, 'image/' + format));
            const path = block.data.url;
            await api('GET', path, undefined, 401, null);
            await api('GET', path, undefined, 404, 4);
            await move(block, { page_id: 2 });
            const res = await fetch(url + path);
            assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
        }
    });
});
