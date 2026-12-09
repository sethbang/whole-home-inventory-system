import { fireEvent, render, screen } from '@testing-library/react';

import CameraShell from '../CameraShell';

const noTorch = { supported: false, on: false, toggle: () => {} };

function Shell(props: {
  onRequestClose?: () => void;
  torch?: typeof noTorch;
}) {
  return (
    <CameraShell
      title="Scan barcode"
      onRequestClose={props.onRequestClose ?? (() => {})}
      torch={props.torch ?? noTorch}
      footer={<button type="button">Done</button>}
    >
      <video />
    </CameraShell>
  );
}

describe('CameraShell', () => {
  it('is a labelled modal dialog', () => {
    render(<Shell />);
    const dialog = screen.getByRole('dialog', { name: 'Scan barcode' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('Escape and the close button both ask to close', () => {
    const onRequestClose = vi.fn();
    render(<Shell onRequestClose={onRequestClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onRequestClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onRequestClose).toHaveBeenCalledTimes(2);
  });

  it('moves focus inside and back to the opener on unmount', () => {
    function Page({ open }: { open: boolean }) {
      return (
        <>
          <button type="button">Open camera</button>
          {open && <Shell />}
        </>
      );
    }
    const { rerender } = render(<Page open={false} />);
    const opener = screen.getByRole('button', { name: 'Open camera' });
    opener.focus();
    rerender(<Page open />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(
      true,
    );
    rerender(<Page open={false} />);
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab inside the dialog', () => {
    render(<Shell />);
    const close = screen.getByRole('button', { name: 'Close' });
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(done);
  });

  it('locks page scroll while open and restores it, every time', () => {
    document.body.style.overflow = 'auto';
    for (let i = 0; i < 2; i++) {
      const { unmount } = render(<Shell />);
      expect(document.body.style.overflow).toBe('hidden');
      unmount();
      expect(document.body.style.overflow).toBe('auto');
    }
    document.body.style.overflow = '';
  });

  it('shows the flashlight only when supported', () => {
    const { rerender } = render(<Shell />);
    expect(
      screen.queryByRole('button', { name: /flashlight/ }),
    ).not.toBeInTheDocument();
    rerender(<Shell torch={{ supported: true, on: false, toggle: () => {} }} />);
    expect(
      screen.getByRole('button', { name: 'Turn on flashlight' }),
    ).toBeInTheDocument();
  });

  it('does not move focus when re-rendered with a new callback', () => {
    const { rerender } = render(<Shell onRequestClose={() => {}} />);
    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    rerender(<Shell onRequestClose={() => {}} />);
    expect(document.activeElement).toBe(done);
  });

  it('Escape and Tab still work when focus has fallen to the page', () => {
    const onRequestClose = vi.fn();
    render(<Shell onRequestClose={onRequestClose} />);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(
      screen.getByRole('dialog').contains(document.activeElement),
    ).toBe(true);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a backdrop click but not on clicks inside the window', () => {
    const onRequestClose = vi.fn();
    render(<Shell onRequestClose={onRequestClose} />);
    fireEvent.click(screen.getByRole('heading', { name: 'Scan barcode' }));
    expect(onRequestClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('camera-backdrop'));
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it('ignores a long press instead of selecting text or opening a menu', () => {
    // Holding the shutter selected the "N photos" label on iPhone.
    render(<Shell />);
    const done = screen.getByRole('button', { name: 'Done' });
    // fireEvent returns false when the default action was prevented.
    expect(fireEvent.contextMenu(done)).toBe(false);
    expect(screen.getByRole('dialog')).toHaveClass('select-none');
  });

  it('puts the top bar first, so focus starts on Close', () => {
    render(
      <CameraShell
        title="Take photos"
        onRequestClose={() => {}}
        torch={noTorch}
      >
        <button type="button">Try again</button>
      </CameraShell>,
    );
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Close' }),
    );
  });

  it('follows the page theme in the top bar when asked', () => {
    const { rerender } = render(<Shell />);
    expect(screen.getByRole('heading')).toHaveClass('text-white');
    rerender(
      <CameraShell
        title="Scan barcode"
        onRequestClose={() => {}}
        torch={noTorch}
        themed
      >
        <div />
      </CameraShell>,
    );
    expect(screen.getByRole('heading')).toHaveClass('text-fg');
    expect(screen.getByRole('heading')).not.toHaveClass('text-white');
  });
});
