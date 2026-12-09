# Camera and Scanner Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Rebuild the photo camera and barcode scanner as full-screen, dark, phone-style dialogs.
- The camera stays open for up to 10 photos and saves exactly what the preview shows.

**Architecture:**
- **Shared pieces.**
  - `CameraShell`: dialog semantics, Escape, focus trap, scroll lock, top bar, dark full-screen layout.
  - `CameraBlocked`: the "no camera access" screen.
  - A pure `coverCrop` helper.
- **The two dialogs keep their own stream code**, which already has tested liveness handling.
- **Retry** is a counter in each dialog's open-camera effect deps.
- **The camera's callback changes from `onCapture(file)` to `onDone(files)`.**

**Tech Stack:** React 19, TypeScript, Tailwind v4 (Night/Day tokens in `src/index.css`), Vitest + Testing Library (jsdom), `@zxing/library`.

**Spec:** `docs/superpowers/specs/2026-12-08-capture-ui-design.md`. Visual reference: the mockup, screens A1 to A4 (layout A).

## Global Constraints

- **Breakpoints:** full screen by default; a centred dark window only when the viewport is at least 640px wide **and** 600px tall (a custom `win:` variant). A landscape phone (844×390) stays full screen.
- **Touch:** shell controls use `touch-manipulation`, so rapid shutter taps don't zoom on iOS.
- **Order of work:** Task 1, 2, 6, 3, 4, 5, 7. The fake camera comes before the dialogs so each gets a browser look (portrait and landscape) as it lands.
- **Theme:** live camera screens are always dark in both themes. Only `CameraBlocked` follows the Day/Night tokens.
- **Viewport:** no `viewport-fit=cover`. The shell is `fixed inset-0` and is never sized with `100vh`. Bottom controls pad with `env(safe-area-inset-bottom)`.
- **Buttons:** every `<button>` has an explicit `type`. The ESLint rule enforces it.
- **Discard prompt:** drawn inside the dialog. Never `window.confirm`.
- **Photo limit:** `MAX_SHOTS = 10`.
- **Scanner auto-close:** stays at `CLOSE_AFTER_SCAN_MS = 900`, with vibration `navigator.vibrate?.(60)`.
- **Motion:** the sweep line uses `motion-safe:` so it is still under `prefers-reduced-motion`.
- **Dependencies:** none new.
- **PR #76 behaviour kept:**
  - the stream stops on close and on unmount;
  - a late stream is stopped;
  - play retries are bounded;
  - scan pause and dedupe still apply.
- **Copy (exact):**
  - Dialog titles: "Scan barcode" and "Take photos".
  - Close label: "Close".
  - Flashlight labels: "Turn on flashlight" / "Turn off flashlight".
  - Shutter label: "Take photo".
  - Scan hint: "Line up the barcode inside the frame".
  - Discard prompt: "Discard N photo(s)?", with buttons "Discard" and "Keep shooting".
  - Limit note: "10 photos is the limit. Tap Done to add them."
  - Blocked screen: title "Camera access is off"; buttons "Try again" and "Choose a photo instead".
  - Edit-page upload failure: "N of M photos didn't upload."

## Review Focus

These are the failures a person is most likely to hit that the spec implies but doesn't spell out. Each one gets a test in the task named. Items 6 and 7 came from the advisor's plan review.

1. **Escape while the discard prompt is open** cancels the prompt ("Keep shooting") rather than closing the dialog. Task 4.
2. **Tapping the shutter before the video has a size** (`videoWidth === 0`) does nothing; the shutter is disabled until the preview is ready. No empty files. Task 4.
3. **Rapid shutter taps near the limit** never produce an 11th photo, even though `toBlob` is async. Task 4.
4. **Opening and closing a dialog repeatedly** restores body scroll and returns focus to the opener every time. Task 2.
5. **Rotating to landscape:** the shutter, Done and × stay on screen, and the dialog stays full screen. Browser looks after Tasks 3 and 4, and Task 7.
6. **Shutter then a quick Done** still hands back the last photo, even though `toBlob` hasn't called back yet. Task 4.
7. **Removing a thumbnail with the keyboard** drops focus to `body`; Escape and Tab still work. Task 2.

---

### Task 1: `coverCrop` helper

**Files:**
- Create: `frontend/src/lib/coverCrop.ts`
- Test: `frontend/src/lib/__tests__/coverCrop.test.ts`

**Interfaces:**
- Produces:
  - `coverCrop(srcW: number, srcH: number, boxW: number, boxH: number): { sx: number; sy: number; sw: number; sh: number }`.
    - It returns the source rectangle that `object-fit: cover` shows in a `boxW`×`boxH` box, centred, in integers, clamped to the source bounds.

- [ ] **Step 1: Write the failing tests**
  - `'crops the sides of a landscape frame shown in a tall box'`: `coverCrop(1920, 1080, 390, 844)` → `sh === 1080`, `sy === 0`, `sw === Math.round(1080 * 390 / 844)` (499), `sx === Math.round((1920 - 499) / 2)`.
  - `'crops top and bottom of a tall frame shown in a wide box'`: `coverCrop(1080, 1920, 800, 600)` → `sw === 1080`, `sx === 0`, `sh === 810`, `sy === 555`.
  - `'returns the whole frame when the aspect ratios match'`: `coverCrop(1600, 1200, 400, 300)` → `{ sx: 0, sy: 0, sw: 1600, sh: 1200 }`.
  - `'returns the whole frame when the box has no size'`: box `0×0` → whole frame.
- [ ] **Step 2:** Run `npm test -- src/lib/__tests__/coverCrop.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `coverCrop` in `frontend/src/lib/coverCrop.ts`.**
- [ ] **Step 4:** Run the same command. Expected: 4 passed.
- [ ] **Step 5: Commit.** `feat(frontend): coverCrop helper for preview-matched captures`

### Task 2: `CameraShell`, round `TorchButton`, `CameraBlocked`

**Files:**
- Create:
  - `frontend/src/components/camera/CameraShell.tsx`
  - `frontend/src/components/camera/CameraBlocked.tsx`
  - `frontend/src/hooks/useDialogFocus.ts`
- Modify: `frontend/src/components/TorchButton.tsx` (becomes a round icon toggle)
- Test:
  - `frontend/src/components/camera/__tests__/CameraShell.test.tsx`
  - `frontend/src/components/camera/__tests__/CameraBlocked.test.tsx`
  - `frontend/src/components/__tests__/TorchButton.test.tsx`

**Interfaces:**
- Produces:
  - `useDialogFocus(ref: RefObject<HTMLElement | null>, onEscape: () => void): void`.
    - On mount: remembers `document.activeElement`, focuses the first focusable element inside `ref`, and sets `document.body.style.overflow = 'hidden'`.
    - While open: Tab and Shift+Tab cycle inside `ref`; Escape calls `onEscape`.
    - On unmount: restores the previous overflow value and focus.
    - The effect is mount-only: `onEscape` lives in a ref, so a re-render never re-runs it (no focus steal, no wrong opener).
    - The keydown listener is on `document`, so Escape and Tab work even when focus has fallen to `body`.
    - Focusable elements are queried at keypress time (the shutter enables late; the strip changes).
    - Used again by the discard prompt: focus moves to "Keep shooting", Tab stays in the prompt, and focus returns when it closes.
  - `CameraShell(props: { title: string; onRequestClose: () => void; torch: { supported: boolean; on: boolean; toggle: () => void }; footer?: ReactNode; overlay?: ReactNode; children: ReactNode })`.
    - Root is `role="dialog"`, `aria-modal="true"`, and `aria-labelledby` its `<h2>` title.
    - The top bar has × (`aria-label="Close"`) calling `onRequestClose`, the title, and `TorchButton` when `torch.supported`.
    - `children` is the viewfinder layer.
    - `footer` sits in the bottom gradient bar.
    - `overlay` is drawn above everything (used for the discard prompt).
    - A click on the backdrop in window mode calls `onRequestClose`, only when `event.target === event.currentTarget`.
    - `onRequestClose` is the single path for ×, Escape and backdrop clicks. The dialog decides whether to prompt.
  - `TorchButton(props: { on: boolean; onToggle: () => void })`: the same props as today.
  - `CameraBlocked(props: { message: string; steps: string[]; onRetry: () => void; onChoosePhotos?: (files: File[]) => void })`.
    - Shows the "Camera access is off" title, the message and the steps as an `<ol>`.
    - "Try again" calls `onRetry`.
    - "Choose a photo instead" appears only when `onChoosePhotos` is given. It is a `<label>` wrapping an `sr-only` `<input type="file" accept="image/*" multiple>`.
    - Uses theme tokens.

- [ ] **Step 1: Write the failing tests**
  - `CameraShell`:
    - `'is a labelled modal dialog'`: `getByRole('dialog', { name: 'Scan barcode' })` has `aria-modal="true"`.
    - `'Escape and the close button both ask to close'`: `onRequestClose` is called once for each.
    - `'moves focus inside and back to the opener on unmount'`: render an opener button, focus it, mount the shell (focus is inside the dialog), unmount (focus is back on the opener).
    - `'keeps Tab inside the dialog'`: Tab from the last focusable element lands on the first.
    - `'locks page scroll while open and restores it, every time'`: mount and unmount twice. Afterwards `document.body.style.overflow` equals its original value (Review Focus 4).
    - `'shows the flashlight only when supported'`.
    - `'does not move focus when re-rendered with a new callback'`: focus a control inside, rerender with a new `onRequestClose`; focus stays put.
    - `'Escape and Tab still work when focus has fallen to the page'`: blur to `body`; Escape calls `onRequestClose`, Tab lands inside the dialog (Review Focus 7).
    - `'ignores clicks inside the window'`: a click on the title does not call `onRequestClose`.
  - `TorchButton`:
    - `'reports its state to assistive tech'`: `aria-pressed` is `"false"` and the label is "Turn on flashlight"; after `on` it is `"true"` and "Turn off flashlight".
    - It has `type="button"`.
  - `CameraBlocked`:
    - `'lists the steps and retries'`: steps render as list items, and clicking "Try again" calls `onRetry`.
    - `'offers the photo library only when asked'`: there is no "Choose a photo instead" without `onChoosePhotos`. With it, changing the input calls `onChoosePhotos` with the files.
- [ ] **Step 2:** Run `npm test -- src/components/camera src/components/__tests__/TorchButton.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the three components and the hook.**
  - Follow the mockup screens A1 to A4: a `bg-black/60` top gradient, round `rgba` buttons, and a bottom gradient with `pb-[max(1.5rem,env(safe-area-inset-bottom))]`.
  - Define the `win:` custom variant in `src/index.css` (min-width 640px and min-height 600px; check the Tailwind v4 `@custom-variant` syntax in Context7). In window mode: `win:p-6`, a backdrop of `bg-overlay/75`, and an inner frame of `win:max-w-lg win:h-[min(80dvh,720px)] win:rounded-2xl`.
  - The torch is yellow when on (`bg-amber-200 text-gray-900`). Raw colours are acceptable here only because the camera chrome is always dark; add a one-line comment saying so.
- [ ] **Step 4:** Run the same command. Expected: all pass.
- [ ] **Step 5: Commit.** `feat(frontend): camera dialog shell, round flashlight toggle, blocked screen`

### Task 3: Scanner on the shell

**Files:**
- Create: `frontend/src/lib/cameraErrors.ts`
- Modify: `frontend/src/components/BarcodeScanner.tsx`
- Test:
  - `frontend/src/components/__tests__/BarcodeScanner.test.tsx`
  - `frontend/src/lib/__tests__/cameraErrors.test.ts`

**Interfaces:**
- Consumes: `CameraShell`, `CameraBlocked` (without `onChoosePhotos`), `useTorch`.
- Produces:
  - unchanged props `{ onBarcodeScan(code: string): void; onClose(): void }`.
  - `describeCameraError(err: unknown, env: { userAgent: string; standalone: boolean }): { message: string; steps: string[] }`.
    - It covers the four cases today's `CameraCapture.startCamera` distinguishes: iOS installed app, Chrome on iOS, Safari, and other.
    - The steps are the existing instructions, split into list items.
    - Non-permission errors give the existing "Unable to access camera…" message with `steps: []`.

- [ ] **Step 1: Write the failing tests** (keep every existing test passing)
  - `cameraErrors`:
    - `'gives iPhone installed-app steps for a refusal'`: the steps include "Open iOS Settings" and "Scroll down to WHIS".
    - `'gives Chrome-on-iPhone steps'`.
    - `'gives a stepless message for a missing camera'`.
  - `'shows the scanned number and a success state before closing'`: after `reader.emit('0123456789012')`, a `role="status"` region contains "0123456789012".
  - `'vibrates on a successful scan where supported'`: with `navigator.vibrate` stubbed, it is called with `60` once.
  - `'shows the blocked screen when camera access is refused and retries'`:
    - `getUserMedia` rejects with a `NotAllowedError`; "Camera access is off" shows.
    - Make `getUserMedia` resolve, click "Try again": `getUserMedia` is called a second time and the blocked screen is gone.
  - `'offers no photo-library fallback'`: there is no "Choose a photo instead".
  - Existing flashlight tests: the button's accessible names are now "Turn on flashlight" / "Turn off flashlight". Update the selectors if needed.
- [ ] **Step 2:** Run `npm test -- src/components/__tests__/BarcodeScanner.test.tsx src/lib/__tests__/cameraErrors.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Render inside `CameraShell` with the title "Scan barcode".
  - The viewfinder is a full-bleed `<video>`, plus the frame: 236×128, corner brackets, `shadow-[0_0_0_999px_rgba(0,0,0,.48)]`, and a `motion-safe:animate-[...]` sweep line.
  - Store the scanned code in state for the success card. The frame and check mark turn green.
  - Add a `retryKey` state to the open-camera effect deps. "Try again" increments it.
  - Map refusal to `CameraBlocked` through `describeCameraError`.
- [ ] **Step 4:** Run the same command. Expected: all pass. Then a quick browser look with the fake camera, portrait and landscape.
- [ ] **Step 5: Commit.** `feat(frontend): full-screen scanner with wide frame and success state`

### Task 4: Multi-shot camera

**Files:**
- Create: `frontend/src/components/camera/ShotStrip.tsx`
- Modify: `frontend/src/components/CameraCapture.tsx`
- Test: `frontend/src/components/__tests__/CameraCapture.test.tsx`

**Interfaces:**
- Consumes: `coverCrop`, `CameraShell`, `CameraBlocked`, `useTorch`, `describeCameraError` (Task 3).
- Produces:
  - `ShotStrip(props: { files: File[]; onRemove: (index: number) => void })`: thumbnails with "Remove photo N" buttons. It revokes its object URLs.
  - `CameraCapture` props become `{ onDone: (files: File[]) => void; onClose: () => void }`. `MAX_SHOTS = 10` is exported.

- [ ] **Step 1: Write the failing tests**
  - `CameraCapture` (stub `HTMLCanvasElement.prototype.getContext` / `toBlob`; set `videoWidth`/`videoHeight` and `clientWidth`/`clientHeight` on the video):
    - `'keeps several photos and hands them all back on Done'`: tap "Take photo" 3 times, remove photo 2, click Done → `onDone` is called once with 2 files.
    - `'draws only the part of the frame the preview shows'`: `drawImage` is called with the `coverCrop(1920,1080,390,844)` source rectangle.
    - `'stops at 10 photos'`: after 10 taps the shutter is disabled and "10 photos is the limit" shows. 12 synchronous taps with deferred `toBlob` callbacks still give `onDone` 10 files (Review Focus 3).
    - `'does nothing until the preview has a size'`: with `videoWidth = 0` the shutter is disabled and `toBlob` is never called (Review Focus 2).
    - `'asks before discarding photos'`:
      - With 2 photos, × shows "Discard 2 photos?".
      - "Keep shooting" hides the prompt and keeps the photos.
      - × then "Discard" calls `onClose`, and `onDone` is never called.
    - `'Escape goes through the discard prompt, and Escape again keeps shooting'`: with photos, Escape shows the prompt; Escape again hides it; the dialog is still open (Review Focus 1).
    - `'closes straight away with no photos'`: × calls `onClose` without a prompt. Done with no photos also calls `onClose`.
    - `'adds library photos from the blocked screen'`: after a refusal, choosing 2 files puts 2 thumbnails in the strip, and Done hands them back.
    - `'caps library photos at the limit'`: choosing 12 files gives 10 thumbnails and the limit note.
    - `'keeps a photo taken just before Done'`: tap the shutter, click Done before the `toBlob` callback fires, then fire it; `onDone` gets 1 file (Review Focus 6).
    - `'a failed capture frees its slot'`: `toBlob` calls back with `null`; the shutter is enabled again and no file is added.
  - Keep the existing liveness, bounded retry, never-submits and flashlight tests, adapted to the new props.
- [ ] **Step 2:** Run `npm test -- src/components/__tests__/CameraCapture.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `shots` state; plus a pending count kept in both a ref (for the synchronous limit check) and state (for rendering), so taps still in `toBlob` count toward `MAX_SHOTS`. A `null` blob decrements it too.
  - Done while captures are pending waits for them (a `doneRequested` flag that fires `onDone` once pending reaches 0). The discard prompt counts pending shots.
  - The shutter is disabled while `shots.length + pending >= MAX_SHOTS` or `video.videoWidth === 0`. Track readiness with `onLoadedMetadata`.
  - The capture draws `coverCrop(videoWidth, videoHeight, clientWidth, clientHeight)` into the canvas.
  - A 120 ms white flash on each shot.
  - The discard prompt is an `overlay` with `role="alertdialog"`. Escape while it is open hides it: `onRequestClose` hides the prompt when it is showing.
  - `retryKey` in the effect deps, as in Task 3.
  - The camera stays open after a capture. Remove the `stopCamera(); onClose()` from `handleCapture`.
  - Done calls `stopCamera(); onDone(shots)`.
  - While blocked, the strip and Done still render under `CameraBlocked`. Library picks are capped at the remaining slots, and the input's value is reset after each change.
- [ ] **Step 4:** Run the same command. Expected: all pass. `tsc` fails until Task 5 (the pages still pass `onCapture`); that is expected. Then a quick browser look, portrait and landscape.
- [ ] **Step 5: Commit.** `feat(frontend): multi-shot camera with preview-matched crop and discard prompt`

### Task 5: Wire the pages to `onDone`

**Files:**
- Modify:
  - `frontend/src/pages/AddItem.tsx` (the `<CameraCapture>` block)
  - `frontend/src/pages/ItemDetail.tsx:168-177`, `:411-418`
- Test:
  - `frontend/src/pages/__tests__/AddItem.test.tsx` (the `CameraCapture` stub calls `onDone([file])`)
  - `frontend/src/pages/__tests__/ItemDetail.test.tsx`

**Interfaces:**
- Consumes: `CameraCapture`'s `onDone(files)`.

- [ ] **Step 1: Write the failing tests**
  - AddItem: update the stub to call `onDone([shot1, shot2])`. Then `'adds every photo from one camera session'`: 2 thumbnails in "Photos to add".
  - ItemDetail (stub `CameraCapture` the same way):
    - `'uploads every photo from one camera session'`: `images.upload` is called twice.
    - `'says how many photos failed to upload'`: one upload rejects → "1 of 2 photos didn't upload." shows.
- [ ] **Step 2:** Run `npm test -- src/pages/__tests__/AddItem.test.tsx src/pages/__tests__/ItemDetail.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - AddItem: `onDone={(files) => { setSelectedFiles((p) => [...p, ...files]); setShowCamera(false); }}`.
  - ItemDetail: a `uploadCameraPhotos(files: File[])` that uses `Promise.allSettled(files.map((f) => images.upload(id!, f)))`, invalidates `queryKeys.items.all` once (as `uploadImageMutation.onSuccess` does), and sets `serverError` to the exact copy when any fail. It has its own in-progress state, shown the way the single upload shows its pending state.
  - The single-file `uploadImageMutation` stays for the file input.
- [ ] **Step 4:** Run the same command, then the full `npm test` and `npm run build`. Expected: all pass; the build succeeds.
- [ ] **Step 5: Commit.** `feat(frontend): pages take every photo from a camera session`

### Task 6: Fake camera in the repo

**Files:**
- Create: `frontend/scripts/fake-camera.js`
- Modify: `TESTING.md` (a "Browser checks with a fake camera" section)

**Interfaces:**
- Produces: a self-contained IIFE for use as a page init script (chrome-devtools `initScript`, or Playwright `addInitScript`).
  - It replaces `navigator.mediaDevices.getUserMedia` with a canvas `captureStream(15)`.
  - It exposes `window.__cam = { tracks, calls, showCode, torchCalls }`.
  - When `showCode` is true it draws the QR matrix for `WHIS-CODE-A`.
  - Tracks report `getCapabilities() → { torch: true }`, and record `applyConstraints` calls in `torchCalls`.

- [ ] **Step 1:** Write the script, taking the matrix from `WHIS-CODE-A` in the scratchpad's `qr/codes.json` (confirmed present 2026-12-08). Document its use and the throwaway-stack recipe (backend on 27183, Vite on 5174, scratch SQLite) in TESTING.md.
- [ ] **Step 2:** `node --check frontend/scripts/fake-camera.js`. Expected: no output. Lint passes: `npm run lint` gives 0 errors. If eslint covers `scripts/`, add a `/* global window, navigator, document */` header.
- [ ] **Step 3: Commit.** `test: keep the fake-camera browser script in the repo`

### Task 7: Verify, document, review

**Files:**
- Modify: `CHANGELOG.md` (`[Unreleased]`), `CLAUDE.md` and `TESTING.md` (the frontend test count)

- [ ] **Step 1: Gates.** `npm run lint` (0 errors, warnings ≤ 12), `npm test` (all pass, and note the new count), `npm run build` (succeeds).
- [ ] **Step 2: Browser check** (the full pass; Tasks 3 and 4 already had quick looks).
  - Use the throwaway stack and `scripts/fake-camera.js`, at `390x844x3,mobile,touch`, and again in landscape (`844x390x3,mobile,touch,landscape`).
  - Scanner: scan, see the success state, auto-close, barcode filled.
  - Camera: take 3, remove 1, Done gives 2 thumbnails, Save gives 2 images. On the edit page, Done uploads.
  - Escape and × with photos show the prompt.
  - Shutter, Done and × are visible in landscape.
  - Body scroll is restored after closing.
  - Take screenshots of A1 to A4 for the user.
- [ ] **Step 3: Docs.** Add CHANGELOG `### Changed` / `### Added` entries in the user's terms, and update the test counts.
- [ ] **Step 4: Commit.** `docs: changelog and test count for the capture redesign`
- [ ] **Step 5:** Advisor pre-push review. Then ask the user for a phone check before asking to push. At the phone check, confirm the saved photos' resolution is acceptable now that they are cropped.
