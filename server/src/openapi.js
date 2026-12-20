const string = { type: 'string' };
const id = { type: 'integer', minimum: 1 };
const version = { ...id, example: 1, description: 'ใช้ version ล่าสุดที่ API ส่งกลับ' };
const email = { ...string, format: 'email', example: 'reader@example.com' };
const username = { ...string, minLength: 4, maxLength: 20, example: 'reader' };
const password = { ...string, format: 'password', minLength: 8, example: 'Example1234' };
const title = { ...string, example: 'บันทึกการประชุม' };
const placement = {
    parent_id: { ...id, nullable: true, description: 'ID ของ Toggle หรือ null สำหรับระดับบนสุด' },
    after_id: { ...id, nullable: true, description: 'วางถัดจาก Block ระดับเดียวกัน ใช้ null เพื่อวางบนสุด หรือละไว้เพื่อต่อท้าย' }
};
const pagination = [
    { name: 'page', in: 'query', schema: { ...id, default: 1 } },
    { name: 'limit', in: 'query', schema: { ...id, maximum: 100, default: 10 } }
];
const object = (properties, required = Object.keys(properties)) => ({
    type: 'object', properties, ...(required.length ? { required } : {})
});
const array = items => ({ type: 'array', items });
const ref = name => ({ $ref: '#/components/schemas/' + name });
const json = schema => ({ 'application/json': { schema } });
const message = object({ message: string });
const pageFields = { id, title, owner_id: id, is_published: { type: 'integer', enum: [0, 1] } };
const blockFields = {
    id, page_id: id, parent_id: placement.parent_id, position: { type: 'number' },
    type: { ...string, enum: ['heading', 'text', 'post', 'checklist', 'toggle', 'image'] },
    data: { type: 'object', additionalProperties: true }, version,
    created_by: { ...id, nullable: true }, created_at: id, updated_at: id,
    deleted_at: { ...id, nullable: true }
};
const paginationFields = { page: id, limit: id, total: { type: 'integer' }, totalPages: { type: 'integer' } };
const schemas = {
    Error: object({ error: string }),
    User: object({ id, username, role: string }),
    Page: object(pageFields),
    PageTree: object({ ...pageFields, blocks: array(ref('TreeBlock')) }),
    Block: object(blockFields),
    TreeBlock: object({ ...blockFields, children: array(ref('TreeBlock')) }),
    SearchResult: object({ ...blockFields, page_title: string },
        ['id', 'page_id', 'page_title', 'parent_id', 'position', 'type', 'data', 'version']),
    HistoryEvent: object({
        actor_id: id, actor_name: string, action: string, changed_at: id,
        before: { type: 'object', nullable: true }, after: ref('Block')
    })
};

const examples = {
    heading: { level: 2, text: 'หัวข้อประชุม' },
    text: { text: 'สรุปงานประจำสัปดาห์' },
    post: { title: 'ประกาศ', body: 'ประชุมวันศุกร์', tags: ['team'] },
    checklist: { items: [{ text: 'ตรวจรายงาน', done: false }] },
    toggle: { title: 'รายละเอียด', collapsed: false }
};
function blockBody(edit) {
    const fields = edit ? { version } : { type: blockFields.type, ...placement };
    const samples = { ...examples };
    if (edit) samples.image = { alt: 'รูปตัวอย่าง', caption: 'แก้คำบรรยาย' };
    const jsonExamples = {};
    for (const [type, data] of Object.entries(samples)) {
        jsonExamples[type] = { value: edit ? { version: 1, data } : { type, data } };
    }
    return {
        'application/json': {
            schema: object({ ...fields, data: blockFields.data }, [edit ? 'version' : 'type', 'data']),
            examples: jsonExamples
        },
        'multipart/form-data': {
            schema: object({
                ...(edit ? { version } : { type: { ...string, enum: ['image'], default: 'image' }, ...placement }),
                data: { ...string, example: '{"alt":"ภาพตัวอย่าง","caption":"คำบรรยาย"}', description: 'JSON string' },
                file: { ...string, format: 'binary', description: 'JPEG, PNG, WebP สูงสุด 5 MB' }
            }, [edit ? 'version' : 'type', 'file'])
        }
    };
}

const errors = {
    400: 'Invalid input', 401: 'Missing or expired token', 403: 'Forbidden or inactive account',
    404: 'Resource missing or inaccessible', 409: 'Conflict or stale version',
    410: 'Restore window expired', 413: 'Image too large'
};
const paths = {};
function operation(tag, method, path, summary, options = {}) {
    const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
        name, in: 'path', required: true, schema: name === 'imageId' ? string : id
    }));
    parameters.push(...(options.params ?? []));
    const status = options.status ?? 200;
    const success = { description: summary };
    if (status !== 204) success.content = options.content ?? json(options.response ?? message);
    const responses = { [status]: success };
    const codes = new Set(options.errors);
    if (!options.public) codes.add(401);
    if (tag === 'Admin') codes.add(403);
    for (const code of codes) {
        responses[code] = { description: errors[code], content: json(ref('Error')) };
    }
    const entry = { tags: [tag], summary, parameters, responses };
    if (options.public) entry.security = [];
    if (options.optionalAuth) entry.security = [{}, { bearerAuth: [] }];
    if (options.description) entry.description = options.description;
    if (options.body) entry.requestBody = { required: true, content: options.body };
    paths[path] ??= {};
    paths[path][method] = entry;
}

operation('Auth', 'post', '/register', 'สมัครสมาชิกและรอเปิดใช้งาน', {
    public: true, body: json(object({ username, email, password })), status: 201,
    response: object({ message: string, username }), errors: [400, 409]
});
operation('Auth', 'post', '/login', 'เข้าสู่ระบบเพื่อรับ token อายุ 1 ชั่วโมง', {
    public: true, body: json(object({ email, password })),
    response: object({ message: string, username, token: string }), errors: [400, 401, 403]
});
operation('Auth', 'get', '/me', 'ตรวจบัญชีที่กำลังใช้งาน', { response: ref('User') });
operation('Admin', 'get', '/admin/check', 'ตรวจสิทธิ์ Super Admin', {
    response: object({ message: string, user: ref('User') })
});
operation('Admin', 'get', '/admin/users', 'ดูผู้ใช้ทั้งหมด', {
    response: object({ users: array(object({ id, username, email, is_active: { type: 'integer' }, role: string })) })
});
operation('Admin', 'get', '/admin/users/pending', 'ดูผู้ใช้ที่รอเปิดใช้งาน', {
    response: object({ users: array(object({ id, username, email })) })
});
operation('Admin', 'patch', '/admin/users/{id}/activate', 'เปิดใช้งานบัญชี', { errors: [400, 404] });
operation('Admin', 'patch', '/admin/users/{id}', 'แก้ชื่อหรืออีเมล', {
    body: json({ ...object({ username, email }, []), minProperties: 1 }), errors: [400, 404, 409]
});
operation('Admin', 'delete', '/admin/users/{id}', 'ลบบัญชีและโอนหน้าให้ผู้ดำเนินการ', {
    status: 204, errors: [400, 404, 409]
});

operation('Pages', 'get', '/pages', 'ดูหน้าที่เข้าถึงได้', {
    params: pagination, errors: [400], response: object({ ...paginationFields, pages: array(ref('Page')) })
});
operation('Pages', 'post', '/pages', 'สร้างหน้าใหม่', {
    body: json(object({ title })), status: 201, response: ref('Page'), errors: [400]
});
operation('Pages', 'get', '/pages/{id}/events', 'รับการเปลี่ยนแปลงผ่าน SSE', {
    description: 'ใช้ curl -N พร้อม Bearer token เพื่อเปิด stream แล้วโหลดหน้าอีกครั้งเมื่อได้รับ event page-change การเชื่อมต่อจะเปิดค้างไว้',
    content: { 'text/event-stream': { schema: string } }, errors: [400, 404]
});
operation('Pages', 'get', '/pages/{id}', 'อ่านหน้าพร้อม Block ทั้งต้นไม้', {
    response: ref('PageTree'), errors: [400, 404]
});
operation('Pages', 'patch', '/pages/{id}', 'เปลี่ยนชื่อหน้า', {
    body: json(object({ title })), errors: [400, 404], response: object({ message: string, id, title })
});
operation('Pages', 'delete', '/pages/{id}', 'ลบหน้าถาวรพร้อม Block ทั้งหมด', { status: 204, errors: [400, 404] });
operation('Pages', 'patch', '/pages/{id}/publish', 'เปิดหรือปิดการเผยแพร่', {
    body: json(object({ is_published: { type: 'boolean' } })), errors: [400, 404],
    response: object({ message: string, id, is_published: { type: 'boolean' } })
});
const share = { user_id: id, role: { ...string, enum: ['viewer', 'editor'] } };
operation('Pages', 'post', '/pages/{id}/share', 'แชร์หน้าหรือเปลี่ยนสิทธิ์ผู้รับ', {
    body: json(object(share)), errors: [400, 403, 404],
    response: object({ ...share, page_id: id, message: string })
});
operation('Pages', 'get', '/public/pages/{id}', 'อ่านหน้าที่เผยแพร่โดยไม่ต้องเข้าสู่ระบบ', {
    public: true, errors: [400, 404], response: ref('PageTree')
});

operation('Blocks', 'post', '/pages/{id}/blocks', 'สร้าง Block ในหน้า', {
    description: 'เลือกตัวอย่างจาก Examples หรือเปลี่ยนเป็น multipart/form-data สำหรับรูปภาพ ส่วน parent_id รองรับ Toggle ซ้อนกันได้ 3 ชั้น',
    status: 201, body: blockBody(false), response: ref('Block'), errors: [400, 404, 413]
});
operation('Blocks', 'patch', '/blocks/{id}', 'แก้ข้อมูล Block ตาม version ปัจจุบัน', {
    body: blockBody(true), response: ref('Block'), errors: [400, 404, 409, 413]
});
operation('Blocks', 'patch', '/blocks/{id}/move', 'ย้าย Block พร้อมลูกภายในหน้าหรือข้ามหน้า', {
    body: json(object({ version, page_id: id, ...placement }, ['version'])),
    response: ref('Block'), errors: [400, 404, 409]
});
operation('Blocks', 'delete', '/blocks/{id}', 'ลบ Block และลูกชั่วคราว', {
    params: [{ name: 'If-Match', in: 'header', required: true, schema: { ...string, example: '1' },
        description: 'version ล่าสุดของ Block' }],
    description: 'เก็บ version จากผลลัพธ์ไว้ใช้ตอนกู้คืน',
    response: ref('Block'), errors: [400, 404, 409]
});
operation('Blocks', 'post', '/blocks/{id}/restore', 'กู้คืนภายใน 7 วัน', {
    body: json(object({ version })), response: ref('Block'), errors: [400, 404, 409, 410]
});
operation('Blocks', 'get', '/blocks/{id}/history', 'ดูผู้แก้ไข เวลา และข้อมูลก่อนและหลัง', {
    response: object({ history: array(ref('HistoryEvent')) }), errors: [400, 404]
});
const binaryImage = { schema: { type: 'string', format: 'binary' } };
operation('Blocks', 'get', '/block-images/{imageId}', 'อ่านรูปภาพตามสิทธิ์ของหน้า', {
    optionalAuth: true, description: 'รูปของหน้าที่เผยแพร่เปิดได้โดยไม่ต้องส่ง token',
    content: { 'image/jpeg': binaryImage, 'image/png': binaryImage, 'image/webp': binaryImage }, errors: [404]
});
operation('Search', 'get', '/search', 'ค้นข้อความใน Block ที่เข้าถึงได้', {
    params: [{ name: 'q', in: 'query', required: true, schema: { ...string, example: 'ประชุม' } }, ...pagination],
    response: object({ ...paginationFields, results: array(ref('SearchResult')) }), errors: [400]
});
operation('System', 'get', '/health', 'ตรวจสถานะเซิร์ฟเวอร์', {
    public: true, response: object({ status: string })
});
operation('System', 'get', '/', 'ข้อมูลตัวอย่าง', {
    public: true, response: object({ name: string, age: { type: 'integer' }, email })
});

module.exports = {
    openapi: '3.0.3',
    info: {
        title: 'Block Pages API', version: '1.0.0',
        description: 'เปิด Auth → POST /login → Try it out แล้วคัดลอกค่า token ไปวางใน Authorize โดยไม่ต้องเติม Bearer บัญชีใหม่ต้องให้ Super Admin เปิดใช้งานก่อน'
    },
    servers: [{ url: '/' }],
    security: [{ bearerAuth: [] }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } }, schemas },
    paths
};
