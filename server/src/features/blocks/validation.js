const multer = require('multer');
const sharp = require('sharp');

class BlockError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function check(condition, message, status = 400) {
    if (!condition) throw new BlockError(status, message);
}

function validId(id) {
    check(Number.isSafeInteger(id) && id > 0, 'Invalid ID');
    return id;
}

function text(value, limit = Infinity) {
    check(typeof value === 'string' && value.trim() && Array.from(value).length <= limit, 'Invalid text');
    return value;
}

function validateData(type, data, user, previous, imageUrl) {
    check(data && typeof data === 'object' && !Array.isArray(data), 'Invalid block data');
    switch (type) {
        case 'heading':
            check(Number.isInteger(data.level) && data.level >= 1 && data.level <= 3, 'Invalid heading level');
            return { level: data.level, text: text(data.text, 200) };
        case 'text':
            return { text: text(data.text, 10000) };
        case 'post': {
            const { tags = [], body = '' } = data;
            check(typeof body === 'string' && Array.isArray(tags) && tags.length <= 5, 'Invalid post');
            return {
                title: text(data.title), body, tags: tags.map(tag => text(tag)),
                author: previous?.author ?? user.username,
                created_at: previous?.created_at ?? Math.floor(Date.now() / 1000)
            };
        }
        case 'checklist':
            check(Array.isArray(data.items) && data.items.length <= 50, 'Invalid checklist');
            return { items: data.items.map(item => {
                check(typeof item?.done === 'boolean', 'Invalid checklist status');
                return { text: text(item.text), done: item.done };
            }) };
        case 'toggle': {
            const { collapsed = false } = data;
            check(typeof collapsed === 'boolean', 'Invalid collapsed value');
            return { title: text(data.title), collapsed };
        }
        case 'image': {
            const { alt = '', caption = '' } = data;
            check(imageUrl && typeof alt === 'string' && typeof caption === 'string', 'Invalid image');
            check(data.url === undefined || data.url === previous?.url, 'Upload an image file instead of a URL');
            return { url: imageUrl, alt, caption };
        }
        default:
            throw new BlockError(400, 'Invalid block type');
    }
}

const maxImageBytes = 5 * 1024 * 1024;
const upload = multer({
    storage: multer.memoryStorage(),
    // The multipart parser signals the limit as soon as it reaches this byte.
    limits: { fileSize: maxImageBytes + 1, files: 1, fields: 8 }
}).single('file');

async function parseUpload(req, res, next) {
    if (!req.is('multipart/form-data')) return next();
    await new Promise((resolve, reject) => upload(req, res, error => {
        if (error) reject(new BlockError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, error.message));
        else resolve();
    }));
    try {
        for (const key of ['data', 'version', 'parent_id', 'after_id']) {
            if (Object.hasOwn(req.body, key)) req.body[key] = JSON.parse(req.body[key]);
        }
    } catch {
        throw new BlockError(400, 'Invalid multipart fields');
    }
    if (req.file) {
        check(req.file.size <= maxImageBytes, 'Image exceeds 5 MB', 413);
        const formats = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
        try {
            const image = sharp(req.file.buffer, { failOn: 'error', limitInputPixels: 40000000 });
            const { format } = await image.metadata();
            if (!Object.hasOwn(formats, format) || formats[format] !== req.file.mimetype) throw new Error();
            await image.stats();
        } catch {
            throw new BlockError(400, 'Expected a valid JPEG, PNG or WebP file');
        }
    }
    next();
}

module.exports = { check, validId, validateData, parseUpload, BlockError };
