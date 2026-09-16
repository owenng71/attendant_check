# Startup QR Scanner

Personal Next.js/PWA project with two runtime variants:

- `APP_VARIANT=local`: self-hosted credential manager. `/add` saves each App URL, username, and password into MongoDB as a separate encrypted AES-256-GCM sandbox. Vault/log management APIs are allowed only from localhost by default.
- `APP_VARIANT=hosted`: public scanner. `/scan` opens live camera or accepts an uploaded QR image. In the default dry-run mode, the backend copies that QR into every saved sandbox queue without App login or attendance submission. `/add`, vault APIs, logs, and manual warmup are disabled.

Use only with your own App account and official attendance QR codes for classes you are attending.

## Tech

- Next.js App Router + TypeScript
- MongoDB Node.js Driver
- AES-256-GCM via Node `crypto`
- `html5-qrcode` for live camera and image upload QR decoding
- `axios` + `tough-cookie` for server-side App session handling
- `cheerio` for generic App form parsing

## Setup

```bash
npm install
cp .env.example .env
npm run keygen
```

Copy the generated 32-byte base64 key into `.env` as `AES_KEY_BASE64`.

For local MongoDB:

```bash
docker run --name vgu-mongo -p 27017:27017 -d mongo:latest
```

Then run:

```bash
npm run dev
```

Open:

```text
http://localhost:3000/add
http://localhost:3000/scan
```

## Runtime variants

### Local credential manager

Use this version on your own machine to write credentials into MongoDB. Development defaults to `local`, but set it explicitly:

```env
APP_VARIANT=local
NEXT_PUBLIC_APP_VARIANT=local
ATTENDANCE_MODE=dry_run
NEXT_PUBLIC_ATTENDANCE_MODE=dry_run
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=vgu_attendance_web
OWNER_ID=me
AES_KEY_BASE64=PASTE_32_BYTE_BASE64_KEY_HERE
APP_TOKEN=change-this-long-random-token
NEXT_PUBLIC_APP_TOKEN=change-this-long-random-token
```

Then open `/add`, enter one App account per sandbox, and save it. Each credential is encrypted before it is stored in MongoDB.

### Hosted scanner

Deploy this version publicly after the vault already exists. Production defaults to `hosted` if `APP_VARIANT` is not set, but set it explicitly:

```env
APP_VARIANT=hosted
NEXT_PUBLIC_APP_VARIANT=hosted
ATTENDANCE_MODE=dry_run
NEXT_PUBLIC_ATTENDANCE_MODE=dry_run
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/?appName=vguattendance
MONGODB_DB=vgu_attendance_web
OWNER_ID=me
AES_KEY_BASE64=SAME_KEY_USED_BY_LOCAL
APP_TOKEN=change-this-long-random-token
NEXT_PUBLIC_APP_TOKEN=change-this-long-random-token
```

The hosted app must use the same `OWNER_ID`, `MONGODB_DB`, and `AES_KEY_BASE64` as the local version. In dry-run mode it reads only sandbox metadata/hints and does not decrypt credentials. It cannot add/update/delete credentials.

## Environment

```env
APP_VARIANT=local
NEXT_PUBLIC_APP_VARIANT=local
ATTENDANCE_MODE=dry_run
NEXT_PUBLIC_ATTENDANCE_MODE=dry_run
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=vgu_attendance_web
OWNER_ID=me
AES_KEY_BASE64=PASTE_32_BYTE_BASE64_KEY_HERE
APP_TOKEN=change-this-long-random-token
NEXT_PUBLIC_APP_TOKEN=change-this-long-random-token
MOODLE_ALLOWED_HOST=moodle.vgu.edu.vn
NEXT_PUBLIC_MOODLE_ALLOWED_HOST=moodle.vgu.edu.vn
```

`NEXT_PUBLIC_APP_TOKEN` is visible to the browser. For a real public deployment, replace this simple token with proper authentication.

`ALLOW_REMOTE_VAULT_MANAGEMENT=true` can enable `/add` from non-localhost while `APP_VARIANT=local`, but keep it disabled for the hosted deployment.

## Camera note

Live camera in browsers requires HTTPS or localhost. For testing from a phone, deploy over HTTPS or use an HTTPS tunnel such as ngrok/cloudflared.

## Routes

### `/add`

Available only in `APP_VARIANT=local`.

Saves one encrypted sandbox account at a time:

```json
{
  "sandboxId": "student-01",
  "displayName": "Student 01",
  "moodleBaseUrl": "https://moodle.vgu.edu.vn",
  "username": "...",
  "password": "..."
}
```

The server encrypts it and stores only ciphertext in MongoDB.

### `/scan`

Available in both variants.

- Starts live camera immediately.
- Supports image upload.
- Validates QR host against `NEXT_PUBLIC_MOODLE_ALLOWED_HOST`.
- In `NEXT_PUBLIC_ATTENDANCE_MODE=dry_run`, sends QR URL to `/api/attendance/dry-run`.
- Dry-run creates one result per saved sandbox and logs a batch audit record. It does not decrypt passwords, log in to App, or submit attendance.
- In `NEXT_PUBLIC_ATTENDANCE_MODE=live`, sends QR URL to `/api/attendance/check` and uses the older single-account App submit flow.

## Important App selector note

App themes/plugins can render attendance pages differently. The generic auto-submit logic is in:

```text
lib/moodleClient.ts
```

If the App returns `opened_no_form` or `form_submit_failed`, check the debug sample returned on `/scan` and adjust `buildAttendanceForm()` or `looksAccepted()`.

## API

- `POST /api/vault`
- `GET /api/vault/status`
- `DELETE /api/vault/delete`
- `POST /api/moodle/warmup`
- `POST /api/attendance/check`
- `POST /api/attendance/dry-run`
- `GET /api/logs`
- `GET /api/health`

In hosted mode, `POST /api/attendance/dry-run` and `GET /api/health` remain available by default. `POST /api/attendance/check` is server-blocked unless `ATTENDANCE_MODE=live`.
