import { fireEvent, render, screen } from '@testing-library/react';

import CameraPaused from '../CameraPaused';

describe('CameraPaused', () => {
  it('shows the heading, message and steps, and runs its buttons', () => {
    const onRetry = vi.fn();
    render(
      <CameraPaused
        heading="Camera access is off"
        message="Camera access was denied."
        steps={['Open Settings', 'Allow the camera']}
        actions={[{ kind: 'button', label: 'Try again', onClick: onRetry, primary: true }]}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Camera access is off' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Camera access was denied.')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Open Settings',
      'Allow the camera',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('leaves out the list when there are no steps', () => {
    render(<CameraPaused heading="h" message="No camera." actions={[]} />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('can show a button as unavailable', () => {
    const onClick = vi.fn();
    render(
      <CameraPaused
        heading="h"
        message="m"
        actions={[{ kind: 'button', label: 'Take another photo', onClick, disabled: true }]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Take another photo' })).toBeDisabled();
  });

  it('offers the photo library as a multi-file picker', () => {
    const onChoose = vi.fn();
    render(
      <CameraPaused
        heading="h"
        message="m"
        actions={[{ kind: 'library', label: 'Choose from library', onChoose }]}
      />,
    );
    const input = screen.getByLabelText('Choose from library') as HTMLInputElement;
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', 'image/*');
    // The library picker must not jump straight to the camera.
    expect(input).not.toHaveAttribute('capture');
    expect(input.multiple).toBe(true);
    const a = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [a, b] } });
    expect(onChoose).toHaveBeenCalledWith([a, b]);
  });
});
