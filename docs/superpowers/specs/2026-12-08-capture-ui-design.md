# Camera and scanner redesign (PR 2): design

Date: 2026-12-08. Status: awaiting approval.

## Why

PR #76 made the camera and scanner work. Using them on a phone still feels
rough:

- the camera view is a small 4:3 box inside a window;
- the square scan frame suits QR codes, not the wide barcodes on products;
- the flashlight button's text ("Light on") reads backwards from its state;
- nothing shows that a photo was taken;
- the camera closes after every photo.

The goal is a capture experience that feels like a phone's own camera, so
that scanning and photographing an item is quick. That matters because
Quick capture is meant to fill in most of an item.

## Decisions (made by the user on the mockup)

1. **Layout A, full screen.** On phones the camera fills the screen and the
   controls float over the picture. (Layout B, a sheet over the page, was
   rejected: its camera view is about 30% smaller.)
2. **The camera stays open for several photos**, with a strip of shots and
   a Done button.
3. **Camera screens stay dark in both themes.**

The mockup is the visual reference: screens A1 to A4.

## Goals

- **Shared full-screen shell for both dialogs.**
  - Full screen below the `sm` breakpoint. On wider screens, a centred dark
    window around the same layout.
  - Top bar: close (×) on the left, the title in the middle, a round
    flashlight toggle on the right.
  - The flashlight toggle only appears when the camera supports it. It is
    yellow and filled when on, and has `aria-pressed`.
  - Controls sit on dark gradients, so they stay readable over any scene.
  - The shell is `fixed inset-0`, which needs no viewport change.
    `viewport-fit=cover` is left out of this PR because it is site-wide: it
    would push every page's header under the notch. Without it the iPhone
    status bar stays opaque above the camera; the phone check confirms this
    looks right. The bottom controls still pad with
    `env(safe-area-inset-bottom)`, which is 0 today and protects us if
    cover is ever turned on.
  - The controls must stay reachable in landscape too.
- **Scanner.**
  - A wide frame with corner brackets, and everything outside it dimmed.
  - A sweeping line, which stays still when `prefers-reduced-motion` is set.
  - On success: the frame turns green with a check mark, the scanned number
    shows in a result card, and the phone gives a short vibration where the
    browser supports it.
  - It auto-closes after about 0.9 s, as now.
  - The frame is guidance only. Decoding still reads the whole picture, as
    today.
- **Camera.**
  - A large round shutter in the middle and a Done button on the right.
  - Each photo flashes the screen briefly and drops into a thumbnail strip
    above the shutter. Each thumbnail has a × to remove it.
  - A photo count sits on the left.
  - **What you see is what you get.** The full-screen preview uses
    `object-cover`, so on a tall phone it crops the sides of the camera
    frame. Today `handleCapture` saves the whole frame (`videoWidth` by
    `videoHeight`). The capture will crop to the region the preview shows,
    so the saved photo matches what was framed.
  - The strip revokes its thumbnail object URLs, as `PendingPhotos` does.
  - Done hands back every kept photo at once. The camera's callback changes
    from `onCapture(file)` per photo to `onDone(files)`:
    - Add Item adds the photos to its pending photos.
    - The edit page uploads them. The image upload route has no rate limit
      (`rate_limit.py` has no default limits, and `routers/images.py` has
      no decorator), so parallel uploads are fine. If any fail, the edit
      page says how many ("2 of 5 photos didn't upload"), as Add Item does.
      It replaces today's single "Failed to upload image" message, which
      would be overwritten by each failure.
- **"No camera access" screen.** It replaces the current error text inside
  the dialog:
  - It keeps the existing device-specific steps (iPhone app, Chrome on iOS,
    Safari, other).
  - It offers **Try again** (asks for the camera again) and **Choose a photo
    instead** (opens the photo library).
  - In the camera, chosen photos join the strip. In the scanner, this
    button is left out; the barcode field can be typed into instead.
  - This screen follows the Day / Night theme. The live camera screens are
    always dark.
- **Proper dialog behaviour** for both:
  - `role="dialog"`, `aria-modal`, and labelled by its title;
  - Escape closes it;
  - focus moves into the dialog, stays there, and returns to the button
    that opened it;
  - the page behind does not scroll.
- **Backdrop check.** On wide screens, check that the dim backdrop behind
  the window is actually applied. `bg-opacity-75` may not work under
  Tailwind v4; if it doesn't, use `bg-overlay/75`.

## Non-goals

- Identify with AI using the captured photos, and looking up product
  details from a barcode (PR 3).
- Switching to the front camera, zoom, or choosing between webcams.
- Any change to how barcodes are decoded, or to upload size limits.

## Anti-goals

These would count as failures even if everything else works:

- Losing photos the user meant to keep.
- Controls hidden under the notch or the home bar.
- A dialog that can't be closed with the keyboard.
- Undoing PR #76's fixes:
  - buttons must not submit the form;
  - the camera must stop when the dialog closes;
  - the scanner must still close itself after a scan.

## My calls (correct any of these)

- **× with photos taken.** If the strip has photos, × asks "Discard 2
  photos?" with Discard and Keep shooting. This prompt is drawn inside the
  dialog; it is not a browser `confirm()` popup. Escape, and a click on the
  backdrop on wide screens, go through the same prompt. Focus stays inside
  the prompt while it shows. With no photos, × just closes. Done is the
  only way to keep photos.
- **Done with no photos** behaves like ×.
- **Photo limit:** 10 per session. The shutter turns off at 10, with a note.
  This keeps the uploads after a save reasonable.
- **Flashlight** turns off when the dialog closes. It already does, because
  the camera stream stops.
- **Fake-camera test script** goes into the repo at
  `frontend/scripts/fake-camera.js`. TESTING.md will describe it, so later
  browser checks can reuse it.

## Left to the builder

- The exact component split. A shared `CameraShell` plus the two dialogs is
  the expected shape.
- The class names and the exact sizes, within the mockup.
- How the focus trap is built: small and hand-written, with no new
  dependency unless there is a strong reason.

## Testing

- Write each test first and watch it fail, as in PR 1.
- Unit tests for:
  - multi-shot (take, remove, Done returns the kept files);
  - the discard confirmation;
  - the 10-photo limit;
  - Escape and focus return;
  - the success state and auto-close;
  - the capture crop matching the preview's aspect ratio;
  - the edit page's "N of M didn't upload" message;
  - the flashlight `aria-pressed`;
  - the blocked screen's two actions;
  - Add Item and the edit page handling `onDone`.
- A browser check at phone size, portrait and landscape, with the fake
  camera, plus screenshots.
- A phone check by the user before pushing.
- Bump the test counts in CLAUDE.md and TESTING.md. Add changelog entries.
