# Addon Studio (Netlify) — เว็บสร้าง addon Minecraft ด้วย AI + หน้า Admin

## โครงสร้าง
- `public/index.html` เว็บหลัก (พรีวิว 3 มิติ, สร้างโมเดลเอง, ส่งออก .mcaddon)
- `public/admin.html` หน้าแอดมิน (จัดการผู้ใช้/Token, ตั้งค่า AI, ดู log)
- `netlify/functions/` ฟังก์ชันหลังบ้าน (generate-background, job, admin, prompt, _shared)
- `netlify.toml`, `package.json`

## ขึ้นเว็บบน Netlify
Netlify แบบลากวางโฟลเดอร์ใช้ไม่ได้ เพราะต้องติดตั้งแพ็กเกจของฟังก์ชัน ให้ใช้วิธีใดวิธีหนึ่ง:
1. อัปโหลดโฟลเดอร์นี้ขึ้น GitHub → Netlify: Add new site → Import an existing project → เลือก repo (ไม่ต้องแก้ build settings)
2. หรือใช้ CLI: `npm i -g netlify-cli` → `netlify login` → `netlify init` → `netlify deploy --prod`

## วิธีเอา API key (ฟรี ใช้ Gemini)
1. เปิด https://aistudio.google.com/apikey แล้วล็อกอินด้วยบัญชี Google
2. กด **Create API key** (ถ้าถามให้เลือกโปรเจกต์ เลือก Create new project ได้เลย)
3. คัดลอก key ที่ขึ้นต้นด้วย `AIza...` เก็บไว้ ห้ามส่งให้ใครหรือโพสต์ในแชท
4. ฟรี ไม่ต้องผูกบัตร แต่มีลิมิตต่อนาที/ต่อวัน และข้อมูลอาจถูกใช้ปรับปรุงโมเดล

(ถ้าอยากใช้ Claude แทน: ขอ key ที่ console.anthropic.com ต้องเติมเครดิต แล้วไปเลือกผู้ให้บริการเป็น Anthropic ในหน้าแอดมิน → ตั้งค่า AI)

## ตั้งค่าใน Netlify
Site configuration → Environment variables → Add a variable → **Add a single variable**
- Key `GEMINI_API_KEY` / Value = key ที่ได้ (ติ๊ก Secret ได้)
- Key `ADMIN_PASSWORD` / Value = รหัสผ่านแอดมินที่ตั้งเอง (ยาว เดายาก)
- ต้องใส่ **Value** ทุกตัว และเลือก "Same value for all deploy contexts" ถ้าเห็น "0 values" แปลว่ายังไม่ได้ใส่ค่า
- แล้วไปแท็บ Deploys → Trigger deploy → Deploy site 1 ครั้ง (จำเป็น)

## เข้าหน้าแอดมิน
กดปุ่ม **🔐 แอดมิน** มุมขวาบนของเว็บหลัก (หรือเปิด `/admin.html`) → ใส่ ADMIN_PASSWORD
ในหน้าแอดมินมีปุ่ม "หน้าเว็บหลัก" กลับได้ แล้วไปแท็บ "ตั้งค่า AI" → "ทดสอบเชื่อมต่อ AI" เพื่อเช็กว่า key ใช้ได้

## ใช้งาน
1. เปิด `https://ชื่อเว็บ.netlify.app/admin.html` → ใส่ ADMIN_PASSWORD
2. แท็บ "ผู้ใช้ & Token" → สร้าง Token (แสดงครั้งเดียว) → ส่งให้ผู้ใช้
3. ผู้ใช้เปิดเว็บหลัก ใส่ Token ในช่อง "Token ของคุณ" แล้วสร้าง addon ได้ตามโควต้า
4. แท็บ "ตั้งค่า AI": เปลี่ยนโมเดล, max tokens, ใส่คำสั่งเพิ่มเติมให้ AI ทุกครั้ง, ประกาศบนหน้าเว็บ, ปุ่มปิด AI ฉุกเฉิน, ทดสอบการเชื่อมต่อ

## ข้อมูลเก็บที่ไหน
Netlify Blobs (ผู้ใช้เก็บเป็น hash ของ Token ไม่เก็บ Token จริง · log · ผลงานชั่วคราว · การตั้งค่า)
ถ้าทำ Token หาย ให้กด "Token ใหม่" ในหน้าแอดมิน

## ทำไมใช้ Background Function
ฟังก์ชัน Netlify ปกติจำกัดเวลาสั้น (ราว 10 วินาทีในแพ็กเกจฟรี) แต่ AI ใช้เวลานาน Background Function รันได้ถึง 15 นาที
หน้าเว็บจึงส่งงานแล้วถามผลทุก 3 วินาที (เห็นข้อความ "AI กำลังออกแบบ…" ระหว่างรอ)

## โมเดล 3 มิติ
AI ออกแบบโมเดลเป็นกล่อง (voxel) → เว็บแปลงเป็นไฟล์ geometry + texture + client entity ให้อัตโนมัติ
รองรับมอนสเตอร์และบล็อกตกแต่ง (โมเดลนิ่ง ยังไม่มีแอนิเมชันในเกม)

## ทดสอบในเกม
เปิดไฟล์ .mcaddon → เปิดทั้ง Behavior/Resource Pack ในโลกใหม่ → Settings > Creator > Content Log GUI ดู error
→ `/summon ns:ชื่อ` หรือ `/give @s ns:ชื่อ`
