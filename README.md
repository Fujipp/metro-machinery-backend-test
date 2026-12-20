# Block Pages API

Node.js + Express + SQLite

## รันด้วย Docker

ที่โฟลเดอร์หลักของโปรเจกต์

```bash
docker compose up --build -d
docker compose cp api:/data/test-accounts.csv ./test-accounts.csv
```

เปิด [Swagger UI](http://localhost:3000/docs/) แล้วลอง Login ได้เลย ข้อมูลเก็บไว้ใน Docker volume

## รันบนเครื่อง (Node.js 24 ขึ้นไป)

```bash
cd server
npm ci
npm run seed
npm start
```

รันเทสต์ด้วย `npm test` ในโฟลเดอร์ `server` หรือเปลี่ยนพอร์ตด้วย `PORT=4000 npm start`

## บัญชีทดสอบ

ดูอีเมลและรหัสผ่านใน `test-accounts.csv` ที่โฟลเดอร์หลัก

- Admin 2 คน เปิดใช้งานแล้ว
- User 01–10 รอ Admin เปิดใช้งาน
- User 11–20 เปิดใช้งานแล้ว

Login ที่ `POST /login` แล้วนำ token ไปใส่ใน **Authorize** ได้เลย

## Railway

ใช้ Dockerfile ที่โฟลเดอร์หลัก ตั้ง Volume ที่ `/data` และ Healthcheck ที่ `/health` ระบบอ่าน `PORT` จาก Railway

ถ้าต้องการบัญชีชุดเดียวกับบนเครื่อง ให้รัน `npm run seed` ใน `server` แล้วคัดลอกค่า `TEST_ACCOUNT_KEY` จากไฟล์ `.env` ที่โฟลเดอร์หลักไปใส่ใน Railway Variables ก่อนเปิดระบบครั้งแรก เก็บไฟล์นี้และ CSV ไว้เป็นส่วนตัว
