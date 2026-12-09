import { fireEvent, render, screen } from '@testing-library/react';

import TorchButton from '../TorchButton';

describe('TorchButton', () => {
  it('reports its state to assistive tech', () => {
    const { rerender } = render(<TorchButton on={false} onToggle={() => {}} />);
    let button = screen.getByRole('button', { name: 'Turn on flashlight' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    rerender(<TorchButton on onToggle={() => {}} />);
    button = screen.getByRole('button', { name: 'Turn off flashlight' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  it('is an icon-only button that never submits a form', () => {
    const onToggle = vi.fn();
    render(<TorchButton on={false} onToggle={onToggle} />);
    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('type', 'button');
    // The round toggle shows its state by colour, not by "Light on" text,
    // which read backwards from the state.
    expect(button).toHaveTextContent('');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
