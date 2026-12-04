# AI Time Entry Assistant Plan (`AdminTimeEntryPage`)

A practical, site-ready **AI Vision Assistant** embedded directly inside `frontend/src/pages/AdminTimeEntryPage.tsx` so computer operators can snap or paste photos of paper **Manpower Sheets** and **Running Charts** and populate the **Sheet Grid** in seconds.

---

## 1. Document Types & What AI Extracts

| Paper Sheet | Target Grid Tab | Extracted Fields |
|---|---|---|
| **Manpower Sheet** | **Labor** (`AdminLaborGrid`) | Employee Name / EPF / Code, Present / Absent, `In Time` (`HH:MM`), `Out Time` (`HH:MM`), Activity Code(s) + Hours split, Remarks |
| **Running Chart** | **Operators** & **Equipment** (`AdminOperatorGrid` + `AdminEquipmentGrid`) | Equipment Code / Machine Name, Operator Name / EPF, Operator `In` / `Out`, Start & End Meter/Mileage readings, Worked Qty (`Hrs` / `Days` / `EX.hrs` / `km` / `m2`), Activity Code(s) + Utilization split |

---

## 2. User Experience Flow (Inside `AdminTimeEntryPage`)

1. **Single Trigger Button in Command Bar**
   - Add an **`AI Scan Sheet`** button next to `Quick Roster` inside `frontend/src/features/admin-time-entry/components/SupervisorCommandBar.tsx`.
   - Automatically disabled when no supervisor is selected or when the day is locked (`Submitted` / `Approved`).

2. **Capture / Upload Step (Fastest Paths for Site Admins)**
   - **Sheet Mode**: `Auto-Detect` | `Manpower Sheet (Labor)` | `Running Chart (Operator & Equipment)`
   - **Multi-Image Input**:
     - Drag & drop or file picker (JPG, PNG, WEBP, HEIC — supports multiple pages if a Manpower sheet spans 2–3 pages)
     - **`Ctrl+V` Clipboard Paste** (so admins can copy a photo straight from WhatsApp Web and paste it in 1 second)
   - **Optional Admin Instruction Box**: Plain text hint, e.g. *"All workers did C-102 except Sunil (C-105)"* or *"Ignore crossed-out rows"*.

3. **Side-by-Side Review & Diff Preview (Before Touching the Grid)**
   - **Left Pane**: Zoomable & rotatable original sheet photo(s).
   - **Right Pane**: Extracted rows with color-coded match confidence:
     - **Green (Exact Match)**: Matched EPF / Equipment Code / Activity Code cleanly.
     - **Amber (Fuzzy Match)**: Matched by partial name (e.g. `"K. Sunil"` → `"Kamal Sunil"`); 1-click dropdown to confirm or swap.
     - **Red (Unmatched)**: Worker/machine not on this supervisor's roster; 1-click **"Add from Site Pool"** or **"Skip"**.
   - **Sanity Warnings**: Flags `Out <= In`, invalid `24h` time, or missing activity code before applying.

4. **1-Click Apply to Sheet Grid**
   - **Apply Mode**:
     - `Fill Blank Rows Only` *(default — protects already-typed rows)*
     - `Overwrite Matching Rows`
   - Populates `frontend/src/features/admin-time-entry/hooks/useAdminTimeEntryWorkspace.ts` state (`updateLaborers`, `updateOperators`, `updateEquipment`), triggers auto-save draft, and drops the admin straight into the **Sheet Grid** for final verification and **Save Draft / Submit & Lock / Submit & Approve**.

---

## 3. Technical Architecture (Frontend + Backend)

### Frontend (`frontend/`)
- `src/features/admin-time-entry/components/AiScanModal.tsx`: Capture/paste, zoom/rotate image viewer, editable review table, apply options.
- `src/features/admin-time-entry/utils/aiRosterMatcher.ts`: Client-side fuzzy matching + confidence scoring against `ws.laborers`, `ws.operators`, `ws.equipment`, site pools, and `ws.activityOptions`.
- `src/features/admin-time-entry/services/aiTimeEntryService.ts`: Multipart upload call to `POST /api/admin/time-entry/ai-extract`.

### Backend (`backend/`)
- **Package**: Install `@google/genai` (Gemini Multimodal Vision with Structured JSON Schema; `multer` is already installed in `backend/package.json`).
- **Endpoint**: `POST /api/admin/time-entry/ai-extract` (`admin` / `super_admin` auth guard, `multer` memory upload, max 5 images / 10MB each).
- **Context-Aware Prompting**:
  - Pass the supervisor's current roster names/codes, project site pool names/codes, and valid activity codes in the system prompt (no salary/rate data) so the Vision model maps messy site handwriting directly to real project identifiers.
  - Enforce a strict JSON response schema (`sheetType`, `laborRows[]`, `operatorRows[]`, `equipmentRows[]`, `warnings[]`).
- **Environment**: Configure `GEMINI_API_KEY` in `backend/.env`.

---

## 4. Phased Implementation Order

1. **Phase A — Frontend AI Review UI & Roster Matcher**: Build `AiScanModal.tsx` + `aiRosterMatcher.ts` + `AI Scan Sheet` button in `SupervisorCommandBar.tsx` + Grid Apply integration (with a sample test mode so you can verify the UX immediately).
2. **Phase B — Backend Vision AI Endpoint**: Add `@google/genai`, `POST /api/admin/time-entry/ai-extract`, structured JSON extraction for **Manpower Sheets** & **Running Charts**, and wire it to the frontend.
