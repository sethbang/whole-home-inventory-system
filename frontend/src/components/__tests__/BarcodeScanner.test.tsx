import type React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

import BarcodeScanner from '../BarcodeScanner';

// Fake zxing reader. Like the real one, reset() stops result delivery
// (it stops the stream and the decode loop), so a scanner that resets its
// reader without starting a new decode stops scanning for good.
const reader = vi.hoisted(() => ({
  callback: null as null | ((result: { getText(): string } | null) => void),
  active: false,
  instances: 0,
  emit(text: string) {
    if (this.active && this.callback) {
      this.callback({ getText: () => text });
    }
  },
}));

vi.mock('@zxing/library', () => {
  class BrowserMultiFormatReader {
    constructor() {
      reader.instances += 1;
    }
    private start(cb: typeof reader.callback) {
      reader.callback = cb;
      reader.active = true;
      return new Promise(() => {});
    }
    decodeFromStream(_s: unknown, _v: unknown, cb: typeof reader.callback) {
      return this.start(cb);
    }
    decodeFromVideoDevice(_d: unknown, _v: unknown, cb: typeof reader.callback) {
      return this.start(cb);
    }
    reset() {
      reader.active = false;
    }
  }
  return { BrowserMultiFormatReader };
});

function fakeStream() {
  const track = { stop: vi.fn() };
  return {
    track,
    stream: {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
  };
}

function stubGetUserMedia(impl: () => Promise<MediaStream>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(impl) },
  });
}

describe('BarcodeScanner', () => {
  beforeEach(() => {
    reader.callback = null;
    reader.active = false;
    reader.instances = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps scanning after a scan and a parent re-render', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));

    const first = vi.fn();
    const props = { onClose: vi.fn() };
    const { rerender } = render(<BarcodeScanner {...props} onBarcodeScan={first} />);
    await act(async () => {});

    act(() => reader.emit('A'));
    expect(first).toHaveBeenCalledWith('A');

    // AddItem passes a new inline onBarcodeScan on every render.
    const second = vi.fn();
    rerender(<BarcodeScanner {...props} onBarcodeScan={second} />);
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });

    act(() => reader.emit('B'));
    expect(second).toHaveBeenCalledWith('B');
  });

  it('ignores results during the pause after a scan and repeats of the same code', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));

    const onScan = vi.fn();
    render(
      <BarcodeScanner onClose={vi.fn()} onBarcodeScan={onScan} />,
    );
    await act(async () => {});

    act(() => reader.emit('A'));
    act(() => reader.emit('B')); // still paused
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    act(() => reader.emit('A')); // same code as last scan
    act(() => reader.emit('B'));

    expect(onScan.mock.calls).toEqual([['A'], ['B']]);
  });

  it('stops a camera stream that arrives after the scanner closed', async () => {
    const { stream, track } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    stubGetUserMedia(() => new Promise<MediaStream>((r) => (resolve = r)));

    const { unmount } = render(
      <BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />,
    );
    unmount();
    await act(async () => {
      resolve(stream);
    });

    expect(track.stop).toHaveBeenCalled();
  });

  it('never submits the form it is rendered inside', async () => {
    // Regression: the dialog's buttons had no type, so inside the item
    // form "Take Photo" and the close button submitted it (saving the
    // item early, or bouncing the edit page to the dashboard).
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />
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

  it('closes itself shortly after a successful scan', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const onClose = vi.fn();
    const onScan = vi.fn();
    render(<BarcodeScanner onClose={onClose} onBarcodeScan={onScan} />);
    await act(async () => {});

    act(() => reader.emit('A'));
    expect(onScan).toHaveBeenCalledWith('A');
    // The confirmation shows first, so the user sees the scan landed.
    expect(screen.getByText(/code scanned/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not fire the auto-close after the scanner is already gone', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const onClose = vi.fn();
    const { unmount } = render(
      <BarcodeScanner onClose={onClose} onBarcodeScan={vi.fn()} />,
    );
    await act(async () => {});
    act(() => reader.emit('A'));
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(onClose).not.toHaveBeenCalled();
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
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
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
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /flashlight/i })).toBeNull();
  });
  it('shows the scanned number and a success state before closing', async () => {
    vi.useFakeTimers();
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
    await act(async () => {});

    expect(
      screen.getByRole('dialog', { name: 'Scan barcode' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Line up the barcode inside the frame'),
    ).toBeInTheDocument();

    act(() => reader.emit('0123456789012'));
    expect(screen.getByRole('status')).toHaveTextContent('0123456789012');
  });

  it('vibrates on a successful scan where supported', async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: vibrate,
    });
    const { stream } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
    await act(async () => {});

    act(() => reader.emit('A'));
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(60);
    delete (navigator as { vibrate?: unknown }).vibrate;
  });

  it('shows the blocked screen when camera access is refused and retries', async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
      .mockResolvedValue(stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
    await act(async () => {});

    expect(
      screen.getByRole('heading', { name: 'Camera access is off' }),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole('heading', { name: 'Camera access is off' }),
    ).not.toBeInTheDocument();
  });

  it('offers no photo-library fallback', async () => {
    stubGetUserMedia(() =>
      Promise.reject(new DOMException('no', 'NotAllowedError')),
    );
    render(<BarcodeScanner onClose={vi.fn()} onBarcodeScan={vi.fn()} />);
    await act(async () => {});
    expect(screen.getByText('Camera access is off')).toBeInTheDocument();
    expect(
      screen.queryByText('Choose a photo instead'),
    ).not.toBeInTheDocument();
  });

  it('closes on Escape and stops the camera', async () => {
    const { stream, track } = fakeStream();
    stubGetUserMedia(() => Promise.resolve(stream));
    const onClose = vi.fn();
    render(<BarcodeScanner onClose={onClose} onBarcodeScan={vi.fn()} />);
    await act(async () => {});
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalled();
  });
});
