# APS Fabrication - Simple Quotation Generator (demo)

React + TypeScript + Vite + Tailwind | Node.js + Express | MongoDB Atlas (Mongoose) | jsPDF + AutoTable | username + password login (admin and user)

Workflow: **Customer details -> choose a material (10 samples) -> specifications, quantity, rate -> automatic totals -> PDF preview -> download.**
Quotations, materials, finishes and settings are stored in MongoDB (Atlas). The app asks for a username and password first (two accounts: an admin, and a normal user who can do everything except delete quotations). After each save the PDF, a JSON copy of the quotation and its pictures are stored in **Google Drive** (your own account). Saved quotations are never changed: editing one saves a new revision (400 -> 400_1, 400_2, ...).

## 1. Install and run on Windows

Install **Node.js LTS** (20.19 or newer, https://nodejs.org).

**1. Secrets file.** Copy `backend\.env.example` to `backend\.env` and fill in both values:

```
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/aps?retryWrites=true&w=majority
ADMIN_USERNAME=<admin login name>
ADMIN_PASSWORD=<admin password>
USER_USERNAME=<normal user login name>
USER_PASSWORD=<normal user password>
```

* `MONGODB_URI`: in Atlas, **Connect > Drivers**. Put a database name (e.g. `aps`) after `.net/`. In **Network Access**, allow the IP address of this computer (and of Render, see below).
* `ADMIN_*` / `USER_*`: two accounts. The **admin** can do everything; the **user** can do everything except delete quotations (with their Drive files). Both can add and remove materials and finishes. Use two different usernames and long passwords. If any of the four is missing, or both usernames are the same, every login is refused. Changing any of them later logs every open browser out.
* `backend/.env` is listed in `.gitignore` and must never be committed or shared. The server never prints the connection string or sends it to the browser.

**Google Drive (PDFs, JSON copies, pictures).** The app uses your own Google account with the narrow permission *drive.file* (it can only see the files it created). The quotations themselves live in Drive, so without these settings (or while Drive cannot be reached) quotations cannot be saved; the app says so clearly.

1. In https://console.cloud.google.com create a project, then **APIs & Services > Library > Google Drive API > Enable**.
2. **OAuth consent screen**: User type *External*, fill in the app name and your email, add the scope `.../auth/drive.file`, then **Publish app** (status *In production*). While it stays in *Testing*, Google expires the refresh token after 7 days.
3. **Credentials > Create credentials > OAuth client ID**, type **Web application**, authorised redirect URI `http://localhost:4000/oauth2callback`. Put the ID and secret in `backend\.env`:

```
GOOGLE_CLIENT_ID=<client ID>
GOOGLE_CLIENT_SECRET=<client secret>
GOOGLE_REFRESH_TOKEN=
GOOGLE_ACCOUNT_EMAIL=<the one Google account that stores the quotations>
GOOGLE_DRIVE_FOLDER_ID=
```

   **Account lock:** `GOOGLE_ACCOUNT_EMAIL` is required. Drive is used only when the account behind the refresh token is exactly this account (upper/lower case and spaces are ignored). The server checks it before its first Drive call; with any other account every Drive upload, read and delete is refused, so quotations cannot be saved until it is fixed.
4. Stop the APS server (the next step uses port 4000), then run `cd backend; node scripts/get-drive-token.js`, open the printed link and allow access. The refresh token is printed only in the terminal: copy it into `GOOGLE_REFRESH_TOKEN`. If you sign in with a different account than `GOOGLE_ACCOUNT_EMAIL`, no token is printed (the access is revoked again): run the script again and choose the right account.
5. Check it: `node scripts/test-storage.js` first checks the account (shown masked, e.g. `ab***@gmail.com`), then uploads, reads back, replaces and deletes a small test file and prints PASS or FAIL. Leave `GOOGLE_DRIVE_FOLDER_ID` empty: a folder **APS Quotations** is created once and used (the script prints its ID; a folder you made yourself in Drive cannot be used with drive.file).

The Google values are read only from the environment: they are never sent to the browser, written to Drive or logged.

**2. Install and start.** Double-click **`setup.bat`** (installs packages and builds the app), then **`start.bat`**, and open http://localhost:4000. The server stops with a clear message if `MONGODB_URI` is missing or the database cannot be reached.

On the first start the default materials, the 5 default finishes and the default company settings are created in MongoDB (only when those collections are empty).

Manual equivalent (PowerShell):

```powershell
cd backend ; npm install
cd ..\frontend ; npm install ; npm run build
cd ..\backend ; npm start          # http://localhost:4000
```

Developer mode: `cd backend; npm run dev` and, in another window, `cd frontend; npm run dev` (http://localhost:5173).

**Deploying on Render.** `render.yaml` builds the frontend and runs `node backend/src/server.js`. In the Render dashboard, open **Environment** and add `MONGODB_URI`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `USER_USERNAME`, `USER_PASSWORD`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_ACCOUNT_EMAIL` and, if you set one, `GOOGLE_DRIVE_FOLDER_ID` (the values are never kept in the repository). In Atlas Network Access allow Render's outbound IP addresses (or 0.0.0.0/0 together with a strong database password).

**Tests.** `cd backend; npm test`. Tests that need no database always run. The database tests run only when `TEST_MONGODB_URI` points to a **separate, disposable** database (they delete everything in it), e.g. `$env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27017/aps_test"; npm test`. Otherwise they are skipped. Google Drive is replaced by an in-memory stand-in in the tests; `node scripts/test-storage.js` is the live Drive check.

**Quotations, revisions and Drive.**
* **Where the data is.** Google Drive holds each quotation: `Q-<number>.json` (all its data), `Q-<number>.pdf` and its pictures (JPEG/PNG/WebP, max 2 MB each). MongoDB keeps only what the list and the search need: number, company (customer) name, project name, date, creation time, revision link, PDF status, the total (quotations made in the app) and the Drive file IDs.
* **Saving** reserves the number in MongoDB, then uploads the pictures and `Q-<number>.json` to Drive. If Drive fails, the uploaded files and the record are removed again and the app shows the reason: nothing half-saved remains. The browser then builds the PDF and uploads it: you see **Saved to Drive**, or **Quotation saved, PDF upload pending** with a **Retry** button (also on the quotation page as **Upload to Drive**).
* **Add quotation** (All Quotations) adds an existing quotation file from your computer (max 10 MB): PDF, Word (`.docx`, `.doc`), PowerPoint (`.pptx`, `.ppt`) or Excel (`.xlsx`, `.xls`). Macro files (`.docm`, `.pptm`, `.xlsm`) and all other types are refused. The server checks the extension **and** the file's first bytes (`%PDF`, the ZIP header for .docx/.pptx/.xlsx, the OLE header for .doc/.ppt/.xls), never the browser's MIME type, and refuses Office files that contain macros.
  For a PDF, `.docx` or `.pptx` the browser reads the text (the file is not sent anywhere for this) and suggests the quotation number (after "Ref.No:"), the company (the first line under "To,") and the project (the first line under "PROJECT ADDRESS"). `.doc`, `.ppt`, `.xls` and `.xlsx` are not read: type the details. Check them and press **Save**. The file (as `Q-<number>.<its extension>`, with its own content type) and a small `Q-<number>.json` go to Drive; MongoDB keeps its kind (`pdf`, `word`, `ppt`, `excel`). The list shows an **Uploaded PDF / Word / PPT / Excel** label and no amount. A PDF opens in the browser. A Word, PowerPoint or Excel file opens as a **PDF preview** made by Google Drive: on upload the server makes a temporary Google Docs/Slides/Sheets copy, exports it as PDF, saves that as `Q-<number>-preview.pdf` and always deletes the temporary copy (no extra software on the server, same `drive.file` access and account lock). If that fails or takes over 60 seconds, the upload is still saved and the page says "Preview not available, download the original"; the admin can press **Create preview** to try again (files added before previews existed work the same way). **Download original** gives the original file (served only as an attachment, with `X-Content-Type-Options: nosniff`). It can be (by the admin) deleted with all its Drive files (original, preview, JSON copy), not edited; **Restore from Drive** finds the original and the preview again. Scanned PDFs without text: type the details yourself.
* **List and search.** All Quotations shows the newest first. With a search term (start of the quotation number, or part of the company or project name) the results are in number order: 1, 1_1, 2, 3, 10, 11 and 400, 400_1, 400_2, 400_10. **Load more** pages through long lists without repeats or gaps.
* **Edit** never changes the quotation you opened: **Save as new revision (400_1)** creates a new quotation with its own number, PDF, JSON and picture copies. Editing 400 again gives 400_2; editing 400_1 gives the next free number of 400. Quotation numbers are unique.
* **Delete** (admin only) moves every Drive file of the quotation (PDF, JSON copy, pictures) to the Drive trash (recoverable for 30 days), then deletes its MongoDB record. A file already gone from Drive counts as deleted; if Drive cannot be reached, nothing is deleted. Other revisions are separate quotations and stay.
* **All Quotations > Restore from Drive** re-creates quotations (also added PDFs) that are missing in MongoDB from the JSON copies in Drive.
* **Search** (All Quotations) finds the quotation number (from its start), the company, the project, the subject line and every item's title (anywhere in the text, case ignored). Results are in number order (1, 1_1, 2, 10); a result found by an item title or the subject says so ("Matched: Item 2 - GUTTER", "Matched: Subject"). For this MongoDB keeps the subject and the item titles of quotations made in the app (no prices or other content). Quotations saved before that get them once with `cd backend ; node scripts/backfill-search-fields.js` (dry run: only counts and reports) and then `node scripts/backfill-search-fields.js --apply`. It reads each quotation's JSON copy in Drive, never deletes anything and skips added files.

## 2. The PDF

Built in the browser with jsPDF + AutoTable from the saved quotation, following your three reference PDFs (VA091, VA096, JA520): on the first page only the centred logo, "GST NO : ..." at the left and the rule (the GST number is editable in Settings; default 29ANDPA0238J1ZA), then Ref.No / Date, To, Account Details, PROJECT ADDRESS, SUBJECT line, yellow table (Sl. No | Description of the works | Qty | Rate | Amount), GRAND TOTAL, Rupees in words, Notes, "Yours faithfully" with signature, the address/email/contact footer on the last page only (blocks that would reach into it move to a new last page), "Page 1 of 2 PTO" labels on every page, and a very light APS-logo watermark (greyscale copy of `backend/assets/aps-logo.png`, about 8% opacity, embedded once) behind every page. The form preview, the PDF uploaded to Google Drive and "Open PDF" all use the same code (`frontend/src/lib/pdf.ts`). Long quotations flow onto extra pages; pictures/sketches can be added to any item like in your JA520 and VA096 quotations.

Each item prints: optional work title, "Using Materials:" with the material and the Grade / Thickness / Size / Finish you typed plus extra description lines, the pictures, and an optional "Specification:" paragraph. Unit `Ls` is a lump sum: the amount is the value you enter.
* **Size** is a list of rows a), b), c) ... (after z: aa), ab) ...; at most 40). Enter adds the next row, Backspace in an empty row removes it, x removes a row. Empty rows are not saved. One row prints as `Size: 10X10`, several as `Size: a) 10X10, b) 50x50`. A quotation saved with the old single size text shows it in row a) unchanged.
* **Quantity** is text with a unit box beside it (same unit list); the PDF's Qty column shows both (`475 kgs`). A plain number is calculated as below; any other quantity (`2 sets`) cannot be, so the amount is typed by hand and counted in the totals (the server checks it: digits with up to 2 decimals).

* Amount = Quantity x Rate when the quantity is a plain number (decimal-safe integer maths); the typed amount otherwise. Subtotal and Grand Total are recalculated by the server on every save.
* **GST**: your printed quotations show no GST row, only the note "18%GST extra". So the default GST % is **0** (identical to your PDFs). Enter a GST % to print Subtotal, GST and Grand Total rows.
* Saved quotations keep a frozen copy of the company, bank, logo and signature details, so editing Settings later does not change old quotations (they refresh when you edit and save that quotation).

## 3. Please check these details (taken from your documents, not invented)

* **IFSC code**: your PDFs show `SBIN0004932` (JA520) and `SBIN007989` (VA091, VA096). I pre-filled the first (valid format). Confirm with your bank and fix it in Settings.
* **Phone numbers** in the footer come from VA091/VA096. JA520 uses a different contact line (Chennai/Bangalore); edit it in Settings when needed.
* **Signature**: the signature image from your sample PDF is pre-loaded in Settings and prints under "Yours faithfully". Untick "Print signature" or remove it if it should not print automatically.
* **Materials:** the box starts with sample materials (no prices; each has the unit used in your quotations). In a quotation, type in the Material name box to search by material name, grade or work title (results in A-Z order). Click **+** to save a new material (with the grade and work title typed in that item); click **-** next to a saved material to remove it from the list. Saved quotations are not affected by removing a material.
* The form calls the number **Quotation number**; the printed PDF keeps the label "Ref.No:" exactly as in your reference PDFs.

## 4. Security

* **Login:** two accounts from the `ADMIN_USERNAME`/`ADMIN_PASSWORD` and `USER_USERNAME`/`USER_PASSWORD` environment variables (never in the code or the browser), compared in constant time. A correct login returns a signed token (HMAC-SHA256, valid 12 hours, with the role "admin" or "user" inside the signed part) that the browser keeps in `sessionStorage` (cleared when the tab closes) and sends with every request. Every `/api` route except `/api/health` and `/api/login` answers 401 without a valid token, and the app shows the login page again. **Logout** forgets the token. Login attempts are limited to 10 per 15 minutes per IP address. `GET /api/me` returns the username and role. Deleting a quotation (made in the app, a revision or an added PDF; and any other `DELETE` request except materials and finishes) answers 403 for the normal user; the app also hides those delete buttons for them. Both roles may add and remove materials and finishes. If an account variable is missing, the server refuses all data requests.
* **Database:** the connection string comes only from `MONGODB_URI`; error messages and logs hide it.
* Helmet security headers, CORS limited to same-origin (optional `CORS_ORIGIN` env var for the dev server), rate limits (general and for write calls), server-side validation of every field and image, request-size limit. Money is kept as decimal strings and calculated with integer maths (never floating point).

## 5. What was tested, and what was not

Tested here (Linux sandbox):
* Frontend type-check and production build.
* Backend tests without a database: validation, money maths, security headers, login gate (two accounts, role in the token, tampered/expired tokens, rate limit, missing account variables, 403 on every quotation delete route for the normal user, materials and finishes open to both).
* Backend tests against a real local MongoDB: seeding, create / read / search / edit / delete, concurrent writes, settings snapshot, materials and finishes (including duplicate protection under concurrent requests); the migration script (run twice: second run skips everything).
* Not yet tested against MongoDB **Atlas** itself (needs your `backend/.env`).
* The complete screen flow in a real browser (Chromium) against the real server: create, live totals, picture upload, PDF preview, save, download, edit, list, validation message, delete, phone-width layout. No console errors.
* The PDF engine: your three quotations were re-created from their data and compared page by page with your originals; totals match (4,32,275 / 9,30,500 / 7,45,750).

**Not tested:**
* Windows (`setup.bat` / `start.bat`), and Firefox, Safari or Edge. The PDF inside Chrome's own viewer (the headless test browser shows the preview frame blank).
* Fonts: jsPDF's built-in Helvetica/Times are used instead of Calibri/Arial, so the look is very close but not pixel-identical.

## 6. Deploying on Vercel (optional)

`vercel.json` serves the frontend and runs the Express API as a serverless function (`api/index.js`). Set `MONGODB_URI`, the four `ADMIN_*`/`USER_*` values and the `GOOGLE_*` values in the Vercel project's Environment Variables. With MongoDB the data is now permanent on Vercel too. Not tested: the Vercel deployment itself.
