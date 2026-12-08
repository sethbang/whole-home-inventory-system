import { act, render } from '@testing-library/react';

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
    const props = { onCapture: vi.fn(), onClose: vi.fn() };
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
      <BarcodeScanner onCapture={vi.fn()} onClose={vi.fn()} onBarcodeScan={onScan} />,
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
      <BarcodeScanner onCapture={vi.fn()} onClose={vi.fn()} onBarcodeScan={vi.fn()} />,
    );
    unmount();
    await act(async () => {
      resolve(stream);
    });

    expect(track.stop).toHaveBeenCalled();
  });
});
