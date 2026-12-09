import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';

import ShotStrip from '../ShotStrip';

describe('ShotStrip', () => {
  let live: Set<string>;
  beforeEach(() => {
    live = new Set();
    let n = 0;
    globalThis.URL.createObjectURL = vi.fn(() => {
      const url = `blob:t-${++n}`;
      live.add(url);
      return url;
    });
    globalThis.URL.revokeObjectURL = vi.fn((url: string) => {
      live.delete(url);
    });
  });

  const files = [new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')];

  it('shows thumbnails whose URLs are still valid when it mounts with photos', () => {
    // StrictMode runs effects twice on mount; a thumbnail URL revoked by
    // the first cleanup would show as a broken image.
    render(
      <StrictMode>
        <ShotStrip files={files} onRemove={() => {}} />
      </StrictMode>,
    );
    const imgs = screen.getAllByRole('img');
    expect(imgs).toHaveLength(2);
    for (const img of imgs) {
      expect(live.has(img.getAttribute('src')!)).toBe(true);
    }
  });

  it('releases every thumbnail URL when it goes away', () => {
    const { unmount } = render(<ShotStrip files={files} onRemove={() => {}} />);
    unmount();
    expect(live.size).toBe(0);
  });
});
