import type React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

import CameraCapture, { MAX_SHOTS } from '../CameraCapture';
import { coverCrop } from '../../lib/coverCrop';

function fakeStream() {
  const track = { stop: vi.fn() };
  return {
    track,
    stream: { getTracks: () => [track] } as unknown as MediaStream,
  };
}

function stubGetUserMedia(impl: () => Promise<MediaStream>) {
  const getUserMedia = vi.fn(impl);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  return getUserMedia;
}

describe('CameraCapture', () => {
  beforeEach(() => {
    // jsdom has no matchMedia; CameraCapture checks it for iOS PWA mode.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('stops a camera stream that arrives after the dialog closed', async () => {
    const { stream, track } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    stubGetUserMedia(() => new Promise<MediaStream>((r) => (resolve = r)));

    const { unmount } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    unmount();
    await act(async () => {
      resolve(stream);
    });

    expect(track.stop).toHaveBeenCalled();
  });

  it('stops retrying video playback after the dialog closed', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValue(new Error('NotAllowedError'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const { unmount } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    unmount();
    const callsAtUnmount = play.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(play.mock.calls.length).toBe(callsAtUnmount);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up retrying video playback after a bounded number of tries', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValue(new Error('NotAllowedError'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(play.mock.calls.length).toBeLessThanOrEqual(50);
    // and says so instead of leaving a black preview.
    expect(screen.getByText(/couldn't start the camera preview/i)).toBeInTheDocument();
  });

  it('asks every device for a 1920x1080 camera picture', async () => {
    // Photos are cropped to the preview, so a small default stream (often
    // 640x480 off iOS) would save tiny photos.
    const { stream } = fakeStream();
    const getUserMedia = stubGetUserMedia(() => Promise.resolve(stream));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});

    expect(getUserMedia).toHaveBeenCalledWith({
      video: expect.objectContaining({
        facingMode: 'environment',
        width: expect.objectContaining({ ideal: 1920 }),
        height: expect.objectContaining({ ideal: 1080 }),
      }),
    });
  });

  it('turns the camera off when the preview never starts', async () => {
    // The blocked screen says the camera is off; the camera light and the
    // flashlight button must agree.
    vi.useFakeTimers();
    const { stream, track } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      new Error('NotAllowedError'),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(screen.getByText(/couldn't start the camera preview/i)).toBeInTheDocument();
    expect(track.stop).toHaveBeenCalled();
  });

  it('never submits the form it is rendered inside', async () => {
    // Regression: the dialog's buttons had no type, so inside the item
    // form "Take Photo" and the close button submitted it (saving the
    // item early, or bouncing the edit page to the dashboard).
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <CameraCapture onDone={vi.fn()} onClose={vi.fn()} />
      </form>,
    );
    await act(async () => {});

    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).toHaveAttribute('type', 'button');
      fireEvent.click(button);
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('offers a flashlight toggle when the camera supports one', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = {
      stop: vi.fn(),
      getCapabilities: () => ({ torch: true }),
      applyConstraints,
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream;
    stubGetUserMedia(() => Promise.resolve(stream));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});

    const on = await screen.findByRole('button', { name: /turn on flashlight/i });
    await act(async () => {
      fireEvent.click(on);
    });
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: true }] });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /turn off flashlight/i }));
    });
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: false }] });
  });

  it('shows no flashlight toggle when the camera has none', async () => {
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /flashlight/i })).toBeNull();
  });
  describe('multi-shot', () => {
    // A camera whose captures we control: each toBlob callback waits in
    // `pending` until flushed, like the real async encoder.
    function setupCamera({
      videoW = 1920,
      videoH = 1080,
      boxW = 390,
      boxH = 844,
    } = {}) {
      const { stream, track } = fakeStream();
      const getUserMedia = stubGetUserMedia(() => Promise.resolve(stream));
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      const size = { videoW, videoH };
      Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
        configurable: true,
        get: () => size.videoW,
      });
      Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
        configurable: true,
        get: () => size.videoH,
      });
      Object.defineProperty(HTMLVideoElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => boxW,
      });
      Object.defineProperty(HTMLVideoElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => boxH,
      });
      const drawImage = vi.fn();
      const canvasSizes: Array<[number, number]> = [];
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        function (this: HTMLCanvasElement) {
          canvasSizes.push([this.width, this.height]);
          return { drawImage } as unknown as CanvasRenderingContext2D;
        } as unknown as HTMLCanvasElement['getContext'],
      );
      const pending: Array<(b: Blob | null) => void> = [];
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        (cb: BlobCallback) => {
          pending.push(cb);
        },
      );
      let n = 0;
      globalThis.URL.createObjectURL = vi.fn(() => `blob:shot-${++n}`);
      globalThis.URL.revokeObjectURL = vi.fn();
      const flush = (blob: Blob | null = new Blob(['x'], { type: 'image/jpeg' })) => {
        act(() => {
          pending.splice(0).forEach((cb) => cb(blob));
        });
      };
      return { size, drawImage, canvasSizes, pending, flush, getUserMedia, track };
    }

    async function open() {
      const onDone = vi.fn<(files: File[]) => void>();
      const onClose = vi.fn<() => void>();
      render(<CameraCapture onDone={onDone} onClose={onClose} />);
      await act(async () => {});
      const video = document.querySelector('video')!;
      fireEvent(video, new Event('loadedmetadata'));
      return { onDone, onClose };
    }

    const shutter = () => screen.getByRole('button', { name: 'Take photo' });
    const done = () => screen.getByRole('button', { name: 'Done' });

    it('keeps several photos and hands them all back on Done', async () => {
      const cam = setupCamera();
      const { onDone, onClose } = await open();
      expect(screen.getByRole('dialog', { name: 'Take photos' })).toBeInTheDocument();

      for (let i = 0; i < 3; i++) {
        fireEvent.click(shutter());
        cam.flush();
      }
      expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(3);
      expect(onDone).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Remove photo 2' }));
      fireEvent.click(done());
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone.mock.calls[0][0]).toHaveLength(2);
      expect(cam.track.stop).toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('draws only the part of the frame the preview shows', async () => {
      const cam = setupCamera();
      await open();
      fireEvent.click(shutter());
      const r = coverCrop(1920, 1080, 390, 844);
      expect(cam.drawImage).toHaveBeenCalledWith(
        expect.anything(),
        r.sx,
        r.sy,
        r.sw,
        r.sh,
        0,
        0,
        r.sw,
        r.sh,
      );
      expect(cam.canvasSizes[cam.canvasSizes.length - 1]).toEqual([r.sw, r.sh]);
    });

    it('stops at 10 photos', async () => {
      const cam = setupCamera();
      const { onDone } = await open();
      expect(MAX_SHOTS).toBe(10);
      // 12 quick taps while the encoder is still busy.
      for (let i = 0; i < 12; i++) fireEvent.click(shutter());
      expect(cam.pending).toHaveLength(10);
      cam.flush();
      expect(shutter()).toBeDisabled();
      expect(
        screen.getByText('10 photos is the limit. Tap Done to add them.'),
      ).toBeInTheDocument();
      fireEvent.click(done());
      expect(onDone.mock.calls[0][0]).toHaveLength(10);
    });

    it('counts finished captures before the next render', async () => {
      const cam = setupCamera();
      const { onDone } = await open();
      for (let i = 0; i < 10; i++) fireEvent.click(shutter());
      const btn = shutter();
      act(() => {
        cam.pending.splice(0).forEach((cb) => cb(new Blob(['x'])));
        btn.click(); // same act: no re-render in between
      });
      expect(cam.pending).toHaveLength(0);
      fireEvent.click(done());
      expect(onDone.mock.calls[0][0]).toHaveLength(10);
    });

    it('does nothing until the preview has a size', async () => {
      const cam = setupCamera({ videoW: 0, videoH: 0 });
      await open();
      expect(shutter()).toBeDisabled();
      fireEvent.click(shutter());
      expect(cam.pending).toHaveLength(0);
      cam.size.videoW = 1920;
      cam.size.videoH = 1080;
      fireEvent(document.querySelector('video')!, new Event('loadedmetadata'));
      expect(shutter()).toBeEnabled();
    });

    it('keeps a photo taken just before Done', async () => {
      const cam = setupCamera();
      const { onDone } = await open();
      fireEvent.click(shutter());
      fireEvent.click(done());
      expect(onDone).not.toHaveBeenCalled();
      cam.flush();
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone.mock.calls[0][0]).toHaveLength(1);
    });

    it('a failed capture frees its slot', async () => {
      const cam = setupCamera();
      await open();
      for (let i = 0; i < 10; i++) fireEvent.click(shutter());
      cam.flush(null);
      expect(screen.queryAllByRole('button', { name: /^Remove photo/ })).toHaveLength(0);
      expect(shutter()).toBeEnabled();
    });

    it('names each photo uniquely', async () => {
      const cam = setupCamera();
      const { onDone } = await open();
      fireEvent.click(shutter());
      fireEvent.click(shutter());
      cam.flush();
      fireEvent.click(done());
      const [a, b] = onDone.mock.calls[0][0] as File[];
      expect(a.name).not.toBe(b.name);
    });

    it('asks before discarding photos', async () => {
      const cam = setupCamera();
      const { onDone, onClose } = await open();
      fireEvent.click(shutter());
      fireEvent.click(shutter());
      cam.flush();

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      const prompt = screen.getByRole('alertdialog', { name: 'Discard 2 photos?' });
      expect(prompt).toBeInTheDocument();
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Keep shooting' }),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Keep shooting' }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDone).not.toHaveBeenCalled();
    });

    it('counts a capture still in progress as a photo to discard', async () => {
      setupCamera();
      await open();
      fireEvent.click(shutter());
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(
        screen.getByRole('alertdialog', { name: 'Discard 1 photo?' }),
      ).toBeInTheDocument();
    });

    it('ignores a capture that finishes after Discard', async () => {
      const cam = setupCamera();
      const { onDone, onClose } = await open();
      fireEvent.click(shutter());
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      cam.flush();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDone).not.toHaveBeenCalled();
    });

    it('Escape goes through the discard prompt, and Escape again keeps shooting', async () => {
      const cam = setupCamera();
      const { onClose } = await open();
      fireEvent.click(shutter());
      cam.flush();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Take photos' })).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('keeps Tab inside the discard prompt', async () => {
      const cam = setupCamera();
      await open();
      fireEvent.click(shutter());
      cam.flush();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      const keep = screen.getByRole('button', { name: 'Keep shooting' });
      const discard = screen.getByRole('button', { name: 'Discard' });
      // Last button in the prompt wraps to the first.
      const last = [keep, discard].find(
        (b) => b.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_PRECEDING,
      ) ?? discard;
      last.focus();
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    });

    it('closes straight away with no photos', async () => {
      setupCamera();
      const { onDone, onClose } = await open();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalledTimes(1);
      fireEvent.click(done());
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(onDone).not.toHaveBeenCalled();
    });

    it('adds library photos from the blocked screen', async () => {
      stubGetUserMedia(() =>
        Promise.reject(new DOMException('no', 'NotAllowedError')),
      );
      let n = 0;
      globalThis.URL.createObjectURL = vi.fn(() => `blob:lib-${++n}`);
      globalThis.URL.revokeObjectURL = vi.fn();
      const onDone = vi.fn();
      render(<CameraCapture onDone={onDone} onClose={vi.fn()} />);
      await act(async () => {});
      expect(screen.getByText('Camera access is off')).toBeInTheDocument();
      const files = [1, 2].map((i) => new File([`${i}`], `${i}.jpg`, { type: 'image/jpeg' }));
      fireEvent.change(screen.getByLabelText('Choose from library'), {
        target: { files },
      });
      expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(2);
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledWith(files);
    });

    it('caps library photos at the limit', async () => {
      stubGetUserMedia(() =>
        Promise.reject(new DOMException('no', 'NotAllowedError')),
      );
      let n = 0;
      globalThis.URL.createObjectURL = vi.fn(() => `blob:lib-${++n}`);
      globalThis.URL.revokeObjectURL = vi.fn();
      render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      const files = Array.from({ length: 12 }, (_, i) => new File([`${i}`], `${i}.jpg`));
      fireEvent.change(screen.getByLabelText('Choose from library'), {
        target: { files },
      });
      expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(10);
      expect(
        screen.getByText('10 photos is the limit. Tap Done to add them.'),
      ).toBeInTheDocument();
    });

    it('asks for the camera again on Try again and waits for a new preview', async () => {
      const { stream } = fakeStream();
      const getUserMedia = vi
        .fn()
        .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
        .mockResolvedValue(stream);
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      });
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Camera access is off')).not.toBeInTheDocument();
      expect(shutter()).toBeDisabled();
    });
  });

  describe('phone camera', () => {
    // A touch screen: `capture` opens the phone's own camera there.
    function touchScreen(touch = true) {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: vi.fn((query: string) => ({
          matches: touch && query === '(pointer: coarse)',
        })),
      });
    }

    function liveCamera() {
      const { stream, track } = fakeStream();
      const getUserMedia = stubGetUserMedia(() => Promise.resolve(stream));
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
      let n = 0;
      globalThis.URL.createObjectURL = vi.fn(() => `blob:phone-${++n}`);
      globalThis.URL.revokeObjectURL = vi.fn();
      const openCamera = vi
        .spyOn(HTMLInputElement.prototype, 'click')
        .mockImplementation(() => {});
      return { track, getUserMedia, openCamera };
    }

    const captureInput = (container: HTMLElement) =>
      container.querySelector('input[capture]') as HTMLInputElement;

    it('is offered on touch screens only', async () => {
      touchScreen(false);
      liveCamera();
      const { unmount } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      expect(screen.queryByRole('button', { name: 'Use phone camera' })).toBeNull();
      unmount();

      touchScreen();
      render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      expect(screen.getByRole('button', { name: 'Use phone camera' })).toBeInTheDocument();
    });

    it("turns WHIS's camera off and opens the phone camera", async () => {
      touchScreen();
      const { track, openCamera } = liveCamera();
      const { container } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});

      fireEvent.click(screen.getByRole('button', { name: 'Use phone camera' }));

      expect(track.stop).toHaveBeenCalled();
      const input = captureInput(container);
      expect(input).toHaveAttribute('capture', 'environment');
      expect(input).toHaveAttribute('accept', 'image/*');
      expect(input.multiple).toBe(false);
      expect(openCamera.mock.contexts).toContain(input);
      // Backing out of the phone camera lands here with nothing taken.
      expect(
        screen.getByRole('heading', { name: "Using your phone's camera" }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Back to WHIS camera' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    });

    it('adds each phone-camera photo to the session', async () => {
      touchScreen();
      liveCamera();
      const onDone = vi.fn();
      const { container } = render(<CameraCapture onDone={onDone} onClose={vi.fn()} />);
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: 'Use phone camera' }));

      const a = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
      fireEvent.change(captureInput(container), { target: { files: [a] } });
      fireEvent.click(screen.getByRole('button', { name: 'Take another photo' }));
      const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
      fireEvent.change(captureInput(container), { target: { files: [b] } });

      expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(2);
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledWith([a, b]);
    });

    it('goes back to the WHIS camera', async () => {
      touchScreen();
      const { getUserMedia } = liveCamera();
      render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: 'Use phone camera' }));

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Back to WHIS camera' }));
      });

      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('heading', { name: "Using your phone's camera" })).toBeNull();
      expect(screen.getByRole('button', { name: 'Take photo' })).toBeInTheDocument();
    });

    it('stops offering the phone camera at the limit', async () => {
      touchScreen();
      liveCamera();
      const { container } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: 'Use phone camera' }));
      const files = Array.from({ length: 10 }, (_, i) => new File([`${i}`], `${i}.jpg`));
      fireEvent.change(screen.getByLabelText('Choose from library'), { target: { files } });

      expect(screen.getByRole('button', { name: 'Take another photo' })).toBeDisabled();
      expect(captureInput(container)).toBeDisabled();
    });

    it('keeps Tab inside the dialog past the hidden phone-camera input', async () => {
      // The input is focusable by selector but not in the Tab order; if it
      // counted as the last stop, Tab from the real last control escaped.
      stubGetUserMedia(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
      render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});

      const last = screen.getByLabelText('Choose from library');
      last.focus();
      fireEvent.keyDown(document, { key: 'Tab' });

      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    });

    it('offers the phone camera on the camera-off screen', async () => {
      touchScreen();
      stubGetUserMedia(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
      const openCamera = vi
        .spyOn(HTMLInputElement.prototype, 'click')
        .mockImplementation(() => {});
      const { container } = render(<CameraCapture onDone={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});

      fireEvent.click(screen.getByRole('button', { name: 'Take photo with phone camera' }));
      expect(openCamera.mock.contexts).toContain(captureInput(container));
    });
  });
});
