/* global window, navigator, document, performance, requestAnimationFrame */
/**
 * Fake camera for browser checks of the scanner and the camera dialogs.
 *
 * Use it as a page init script so it runs before the app:
 *   - chrome-devtools MCP: new_page / navigate_page with `initScript` set
 *     to this file's contents;
 *   - Playwright: page.addInitScript({ path: 'scripts/fake-camera.js' }).
 *
 * It replaces navigator.mediaDevices.getUserMedia with a 1280x720 canvas
 * stream (a moving gradient so frames change), and exposes window.__cam:
 *   - calls:       how many times getUserMedia was called
 *   - tracks:      every video track handed out (check readyState after close)
 *   - showCode:    set true to draw the QR code for "WHIS-CODE-A", which the
 *                  scanner decodes; false shows only the gradient
 *   - torchCalls:  every applyConstraints() argument (flashlight on/off)
 *   - deny:        set true before opening a dialog to simulate a refused
 *                  camera (NotAllowedError), for the "Camera access is off"
 *                  screen
 * Tracks report getCapabilities() -> { torch: true }, so the flashlight
 * button shows.
 *
 * See TESTING.md, "Browser checks with a fake camera".
 */
(function () {
  // QR matrix for "WHIS-CODE-A" (29x29, quiet zone included), generated
  // with @zxing/library's QRCodeWriter.
  var CODE = [
    '00000000000000000000000000000',
    '00000000000000000000000000000',
    '00000000000000000000000000000',
    '00000000000000000000000000000',
    '00001111111000101011111110000',
    '00001000001010101010000010000',
    '00001011101010110010111010000',
    '00001011101000001010111010000',
    '00001011101011111010111010000',
    '00001000001011100010000010000',
    '00001111111010101011111110000',
    '00000000000010000000000000000',
    '00001101001100111011101100000',
    '00001011010011110111100000000',
    '00001010001010110110000110000',
    '00001000010101001110101000000',
    '00001011001000010011001000000',
    '00000000000011000110101100000',
    '00001111111011111010001110000',
    '00001000001001100011101000000',
    '00001011101000001110111010000',
    '00001011101011100111100110000',
    '00001011101000010110101010000',
    '00001000001011111001000010000',
    '00001111111011000100110000000',
    '00000000000000000000000000000',
    '00000000000000000000000000000',
    '00000000000000000000000000000',
    '00000000000000000000000000000'
  ];

  var cam = { calls: 0, tracks: [], showCode: false, torchCalls: [], deny: false };
  window.__cam = cam;

  function draw(ctx, w, h) {
    var t = performance.now() / 1000;
    var g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'hsl(' + ((t * 20) % 360) + ',35%,35%)');
    g.addColorStop(1, 'hsl(' + ((t * 20 + 120) % 360) + ',35%,20%)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    if (!cam.showCode) return;
    var n = CODE.length;
    var cell = Math.floor((h * 0.6) / n);
    var size = cell * n;
    var x0 = Math.floor((w - size) / 2);
    var y0 = Math.floor((h - size) / 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x0 - cell * 2, y0 - cell * 2, size + cell * 4, size + cell * 4);
    ctx.fillStyle = '#000';
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (CODE[y].charAt(x) === '1') {
          ctx.fillRect(x0 + x * cell, y0 + y * cell, cell, cell);
        }
      }
    }
  }

  function makeStream() {
    var canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    var ctx = canvas.getContext('2d');
    var running = true;
    (function loop() {
      if (!running) return;
      draw(ctx, canvas.width, canvas.height);
      requestAnimationFrame(loop);
    })();
    var stream = canvas.captureStream(15);
    stream.getVideoTracks().forEach(function (track) {
      track.getCapabilities = function () {
        return { torch: true };
      };
      track.applyConstraints = function (c) {
        cam.torchCalls.push(c);
        return Promise.resolve();
      };
      var stop = track.stop.bind(track);
      track.stop = function () {
        running = false;
        stop();
      };
      cam.tracks.push(track);
    });
    return stream;
  }

  if (!navigator.mediaDevices) {
    Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
  }
  navigator.mediaDevices.getUserMedia = function () {
    cam.calls++;
    if (cam.deny) {
      return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    }
    return Promise.resolve(makeStream());
  };
})();
