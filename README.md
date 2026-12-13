# APS Fabrication - Simple Quotation Generator (demo)

React + TypeScript + Vite + Tailwind | Node.js + Express | saved to a local file (no database) | jsPDF + AutoTable

Workflow: **Customer details -> choose a material (10 samples) -> specifications, quantity, rate -> automatic totals -> PDF preview -> download.**
No login (demo mode). Quotations are saved in a file on this computer (`backend/data/db.json`); you can view, edit, delete and re-download them.

## 1. Install and run on Windows

Install **Node.js LTS** (20.19 or newer, https://nodejs.org). Then double-click **`setup.bat`** (installs packages and builds the app), and afterwards **`start.bat`**. Open http://localhost:4000

The 10 sample materials and default company settings are created automatically on the first start. **Backup:** copy the `backend\data` folder. If that file is deleted, the saved quotations are gone. Data lives only on this one computer.

Manual equivalent (PowerShell):

```powershell
cd backend ; npm install
cd ..\frontend ; npm install ; npm run build
cd ..\backend ; npm start          # http://localhost:4000
```

Developer mode: `cd backend; npm run dev` and, in another window, `cd frontend; npm run dev` (http://localhost:5173).

## 2. The PDF

Built in the browser with jsPDF + AutoTable from the saved quotation, following your three reference PDFs (VA091, VA096, JA520): centred logo and rule, Ref.No / Date, To, Account Details, PROJECT ADDRESS, SUBJECT line, yellow table (Sl. No | Description of the works | Qty | Rate | Amount), GRAND TOTAL, Rupees in words, Notes, "Yours faithfully" with signature, address/email/contact footer on every page, and "Page 1 of 2 PTO" labels. Long quotations flow onto extra pages; pictures/sketches can be added to any item like in your JA520 and VA096 quotations.

Each item prints: optional work title, "Using Materials:" with the material and the Grade / Thickness / Size / Finish you typed plus extra description lines, the pictures, and an optional "Specification:" paragraph. Unit `Ls` is a lump sum: the amount is the value you enter.

* Amount = Quantity x Rate (decimal-safe integer maths). Subtotal and Grand Total are recalculated by the server on every save.
* **GST**: your printed quotations show no GST row, only the note "18%GST extra". So the default GST % is **0** (identical to your PDFs). Enter a GST % to print Subtotal, GST and Grand Total rows.
* Saved quotations keep a frozen copy of the company, bank, logo and signature details, so editing Settings later does not change old quotations (they refresh when you edit and save that quotation).

## 3. Please check these details (taken from your documents, not invented)

* **IFSC code**: your PDFs show `SBIN0004932` (JA520) and `SBIN007989` (VA091, VA096). I pre-filled the first (valid format). Confirm with your bank and fix it in Settings.
* **Phone numbers** in the footer come from VA091/VA096. JA520 uses a different contact line (Chennai/Bangalore); edit it in Settings when needed.
* **Signature**: the signature image from your sample PDF is pre-loaded in Settings and prints under "Yours faithfully". Untick "Print signature" or remove it if it should not print automatically.
* **Materials:** the box starts with 10 sample materials (no prices or specifications). In a quotation, type in the Material name box to search by material name, grade or work title (results in A-Z order). Click **+** to save a new material (with the grade and work title typed in that item); click **-** next to a saved material to remove it from the list. Saved quotations are not affected by removing a material.
* The form calls the number **Quotation number**; the printed PDF keeps the label "Ref.No:" exactly as in your reference PDFs.

## 4. Security

No database and no credentials. Helmet, CORS limited to same-origin (optional `CORS_ORIGIN` env var for the dev server), rate limits (general and for write calls), server-side validation of every field and image, request-size limit, atomic file writes. There is no login, so run it only in a private demo environment and do not expose the port publicly.

## 5. What was tested, and what was not

Tested here (Linux sandbox):
* Frontend type-check and production build.
* 5 automated backend tests: validation, money maths, security headers, and a full create / read / search / edit / delete / concurrent-write / settings-snapshot cycle against the real file storage.
* The complete screen flow in a real browser (Chromium) against the real server: create, live totals, picture upload, PDF preview, save, download, edit, list, validation message, delete, phone-width layout. No console errors.
* The PDF engine: your three quotations were re-created from their data and compared page by page with your originals; totals match (4,32,275 / 9,30,500 / 7,45,750).

**Not tested:**
* Windows (`setup.bat` / `start.bat`), and Firefox, Safari or Edge. The PDF inside Chrome's own viewer (the headless test browser shows the preview frame blank).
* Fonts: jsPDF's built-in Helvetica/Times are used instead of Calibri/Arial, so the look is very close but not pixel-identical.

## 6. Deploying on Vercel (demo only)

`vercel.json` defines two services: `backend` (Express, public at `/api/*`) and `frontend` (Vite, everything else). There are no service-to-service calls, so no bindings are needed. Locally you can still use `start.bat`.

**Storage warning:** on Vercel the app writes quotations to `/tmp`, which is temporary and not shared between instances. Saved quotations can disappear or differ between requests. This is acceptable for a demo only; a real deployment needs a database (the only file to change is `backend/src/store.js`).

Not tested: the Vercel deployment itself (`vercel dev` / `vercel deploy` was not run).
