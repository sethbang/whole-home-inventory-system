import type React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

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
        <CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />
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
    render(<CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />);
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
    render(<CameraCapture onCapture={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /flashlight/i })).toBeNull();
  });
});
