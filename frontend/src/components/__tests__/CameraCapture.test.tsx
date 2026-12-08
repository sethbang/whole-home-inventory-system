import { act, render, screen } from '@testing-library/react';

import CameraCapture from '../CameraCapture';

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

    const { unmount } = render(<CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />);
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

    const { unmount } = render(<CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />);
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

    render(<CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(play.mock.calls.length).toBeLessThanOrEqual(50);
    // and says so instead of leaving a black preview.
    expect(screen.getByText(/couldn't start the camera preview/i)).toBeInTheDocument();
  });
});
