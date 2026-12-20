# Block Pages API

Node.js + Express + SQLite / Turso

[API บน Render](https://metro-block-pages-api.onrender.com) · [Swagger UI](https://metro-block-pages-api.onrender.com/docs/) · [Health Check](https://metro-block-pages-api.onrender.com/health)

เปิด Swagger → Auth → POST /login แล้วนำ token ไปใส่ใน **Authorize** ได้เลย

## รันด้วย Docker

```bash
docker compose up --build -d
docker compose cp api:/data/test-accounts.csv ./test-accounts.csv
```

## รันบนเครื่อง (Node.js 24 ขึ้นไป)

```bash
cd server
npm ci
npm run seed
npm start
```

เปิด [Swagger บนเครื่อง](http://localhost:3000/docs/) และรัน `npm test` ใน `server` เพื่อทดสอบ

บัญชีอยู่ใน `test-accounts.csv` ที่โฟลเดอร์หลัก มี Admin 2 คน, User 01–10 รออนุมัติ และ User 11–20 เปิดใช้งานแล้ว เก็บ CSV และ `.env` ไว้เป็นส่วนตัว

## Render Free + Turso

ใช้ Dockerfile ที่โฟลเดอร์หลัก ตั้ง Health Check เป็น `/health` แล้วเพิ่มใน Render → Environment

- `TEST_ACCOUNT_KEY` ใช้ค่าเดิมจากการ seed เพื่อให้รหัสบัญชีทดสอบตรงกัน
- `TURSO_DATABASE_URL` ใช้ URL แบบ `libsql://...` ของฐานข้อมูลใหม่
- `TURSO_AUTH_TOKEN` ใช้ token ที่มีสิทธิ์อ่านและเขียน

ตั้งค่าทั้งสองตัวของ Turso พร้อมกันก่อน deploy ระบบจะสร้างตารางและบัญชีบนฐานข้อมูลใหม่ ข้อมูลเดิมบนดิสก์ Render Free ไม่ถูกย้ายอัตโนมัติ ถ้าไม่ตั้งค่า Turso ระบบใช้ SQLite ในเครื่อง ซึ่ง Render Free ล้างเมื่อพักหรือเริ่มใหม่

## แจ้งเตือนเมื่อแก้ไขหน้า (SSE)

เปิด stream โดยใส่ ID ของหน้าที่เข้าถึงได้และ token ของคุณ

```bash
curl -N http://localhost:3000/pages/1/events -H "Authorization: Bearer $TOKEN"
```

เมื่อได้ `page-change` เรียก `GET /pages/1` เพื่ออ่านข้อมูลล่าสุด
