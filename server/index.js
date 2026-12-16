const express = require('express');
const { randomBytes, createHash } = require('node:crypto');
const { hashPassword, verifyPassword } = require('./src/features/auth/password');
const { db } = require('./src/database/connection');
const app = express();
const port = 3000;

app.use(express.json())
app.get('/', (req, res) => {
    let user = {
        name: 'John Doe',
        age: 30,
        email: 'john.doe@example.com'
    }
    res.json(user);
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

app.post('/register', (req, res) => {
    const username = req.body?.username;
    const password = req.body?.password;
    const email = req.body?.email;


    if (typeof username !== 'string') {
        return res.status(400).json({ error: 'Invalid username' });
    }
    if (username.length < 4 || username.length > 20) {
        return res.status(400).json({ error: 'Username must be between 4 and 20 characters' });
    }

    if (typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid password' });
    } if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    if (typeof email !== 'string' || !email.includes('@')) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    const trimmedEmail = email.trim();
    const parts = trimmedEmail.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    const passwordHash = hashPassword(password);
    const insertUser = db.prepare(
        'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING;'
    );
    const result = insertUser.run(username, trimmedEmail, passwordHash);
    if (result.changes === 0) {
        return res.status(409).json({ error: 'Email already registered' });
    } 
    return res.status(201).json({ message: 'User registered successfully', username });
});

app.post('/login', (req, res) => {
    const email = req.body?.email;
    const password = req.body?.password;

    if (typeof email !== 'string' || !email.includes('@')) {
        return res.status(400).json({ error: 'Invalid email' });
    }

    if (typeof password !== 'string') {
        return res.status(400).json({ error: 'Invalid password' });
    }

    const trimmedEmail = email.trim();
    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = getUser.get(trimmedEmail);

    if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = verifyPassword(password, user.password_hash);
    if (!isMatch) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.is_active !== 1) {
        return res.status(403).json({ error: 'User account is inactive' });
    }
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;

    const insertSession = db.prepare(
        'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
    );
    if (insertSession.run(tokenHash, user.id, expiresAt)) {
        return res.status(500).json({ error: 'Failed to create session' });-
    }
    
    return res.status(200).json({ message: 'Login successful', username: user.username, token });
});

app.post('/user', (req, res) => {
    res.send(req.body);
});

app.listen(port, (req, res) => {
    console.log(`Server is running on port ${port}`);
});