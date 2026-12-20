const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const sharp = require('sharp');
process.env.BLOCK_PAGES_DB = ':memory:';
const app = require('../index');
const { db } = require('../src/database/connection');
const { hashPassword } = require('../src/features/auth/password');

test('Swagger and complete HTTP flow from registration to cleanup', async t => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    const docs = await fetch(base + '/docs/');
    assert.match(await docs.text(), /swagger-ui-bundle.js/);
    const init = await fetch(base + '/docs/swagger-ui-init.js');
    assert.match(await init.text(), /openapi.json/);
    const spec = await (await fetch(base + '/openapi.json')).json();
    const remaining = new Set();
    for (const [path, methods] of Object.entries(spec.paths)) {
        for (const method of Object.keys(methods)) remaining.add(method + ' ' + path);
    }

    async function call(method, path, status, token, body, headers = {}) {
        const pathname = path.split('?')[0];
        const template = Object.keys(spec.paths).find(key =>
            new RegExp('^' + key.replace(/\{[^}]+\}/g, '[^/]+') + '$').test(pathname));
        const operation = spec.paths[template]?.[method.toLowerCase()];
        assert.ok(operation?.responses[status], 'Missing documentation for ' + method + ' ' + path + ' ' + status);
        if (token) headers.Authorization = 'Bearer ' + token;
        if (body && !(body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        const res = await fetch(base + path, { method, body, headers });
        assert.equal(res.status, status, method + ' ' + path);
        if (res.ok) remaining.delete(method.toLowerCase() + ' ' + template);
        if (status === 204) return;
        if (res.headers.get('content-type').startsWith('image/')) return Buffer.from(await res.arrayBuffer());
        return res.json();
    }

    const password = randomBytes(16).toString('hex');
    const adminEmail = 'admin@example.com';
    db.prepare("INSERT INTO users(username,email,password_hash,is_active,role) VALUES('admin',?,?,1,'super-admin')")
        .run(adminEmail, hashPassword(password));
    await call('GET', '/', 200);
    await call('GET', '/health', 200);
    const admin = (await call('POST', '/login', 200, null, { email: adminEmail, password })).token;
    await call('GET', '/admin/check', 200, admin);
    const accounts = {};
    for (const username of ['owner', 'member']) {
        const email = username + '@example.com';
        const registration = { username, email, password };
        await call('POST', '/register', 201, null, registration);
        await call('POST', '/register', 409, null, registration);
        await call('POST', '/login', 403, null, { email, password });
        const pending = await call('GET', '/admin/users/pending', 200, admin);
        const { id } = pending.users.find(user => user.email === email);
        await call('PATCH', '/admin/users/' + id + '/activate', 200, admin);
        const { token } = await call('POST', '/login', 200, null, { email, password });
        assert.equal((await call('GET', '/me', 200, token)).id, id);
        accounts[username] = { id, token };
    }
    const owner = accounts.owner.token;
    const member = accounts.member.token;
    const memberPath = '/admin/users/' + accounts.member.id;
    await call('GET', '/admin/users', 403, member);
    await call('GET', '/admin/users', 200, admin);
    await call('PATCH', memberPath, 200, admin, { username: 'editor' });
    const page = await call('POST', '/pages', 201, owner, { title: 'Draft' });
    const path = '/pages/' + page.id;
    await call('GET', path, 404, member);
    await call('GET', '/public' + path, 404);
    const share = role => call('POST', path + '/share', 200, owner, { user_id: accounts.member.id, role });
    await call('GET', path + '/events', 404, member);
    await share('viewer');
    const stream = await fetch(base + path + '/events', {
        headers: { Authorization: 'Bearer ' + member }, signal: AbortSignal.timeout(5000)
    });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    remaining.delete('get /pages/{id}/events');
    const reader = stream.body.getReader();
    await reader.read();
    assert.equal((await call('GET', '/pages?page=1&limit=1', 200, member)).total, 1);
    await call('PATCH', path, 404, member, { title: 'Forbidden' });
    await share('editor');
    const event = await reader.read();
    assert.match(Buffer.from(event.value).toString(), /event: page-change.*"action":"share"/s);
    db.prepare('DELETE FROM page_shares WHERE user_id = ? AND page_id = ?').run(accounts.member.id, page.id);
    await call('PATCH', path, 200, owner, { title: 'Owner only' });
    assert.equal((await reader.read()).done, true);
    await share('editor');
    await call('PATCH', path, 200, member, { title: 'Shared' });
    const create = body => call('POST', path + '/blocks', 201, member, body);
    const root = await create({ type: 'toggle', data: { title: 'Group' } });
    const child = await create({ type: 'text', data: { text: 'Draft' } });
    const block = '/blocks/' + child.id;
    await call('PATCH', block, 200, member, { version: 1, data: { text: 'ประชุม' } });
    await call('PATCH', block, 409, owner, { version: 1, data: { text: 'stale' } });
    await call('PATCH', block + '/move', 200, owner, { version: 2, parent_id: root.id });
    const search = () => call('GET', '/search?q=' + encodeURIComponent('ประชุม'), 200, member);
    assert.equal((await search()).total, 1);
    const deleted = await call('DELETE', block, 200, owner, undefined, { 'If-Match': '3' });
    assert.equal((await search()).total, 0);
    await call('POST', block + '/restore', 200, owner, { version: deleted.version });
    const { history } = await call('GET', block + '/history', 200, member);
    assert.equal(history[0].action, 'restore');
    const tree = await call('GET', path, 200, member);
    assert.equal(tree.blocks[0].children[0].data.text, 'ประชุม');
    const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer();
    const form = new FormData();
    form.set('type', 'image');
    form.set('file', new Blob([image], { type: 'image/png' }), 'example.png');
    const upload = await create(form);
    await call('GET', upload.data.url, 401);
    await call('PATCH', path + '/publish', 404, member, { is_published: true });
    await call('PATCH', path + '/publish', 200, owner, { is_published: true });
    const published = await call('GET', '/public' + path, 200);
    assert.equal(published.blocks[0].children[0].id, child.id);
    assert.deepEqual(await call('GET', upload.data.url, 200), image);
    await call('DELETE', path, 404, member);
    await call('DELETE', path, 204, owner);
    await call('GET', '/public' + path, 404);
    await call('GET', upload.data.url, 404);
    assert.equal((await search()).total, 0);
    await call('DELETE', memberPath, 204, admin);
    await call('GET', '/me', 401, member);
    assert.deepEqual([...remaining], []);
});
