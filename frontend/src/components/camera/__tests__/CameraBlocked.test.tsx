import { fireEvent, render, screen } from '@testing-library/react';

import CameraBlocked from '../CameraBlocked';

describe('CameraBlocked', () => {
  it('lists the steps and retries', () => {
    const onRetry = vi.fn();
    render(
      <CameraBlocked
        message="Camera access was denied."
        steps={['Open Settings', 'Allow the camera']}
        onRetry={onRetry}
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
    render(<CameraBlocked message="No camera." steps={[]} onRetry={() => {}} />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('offers the photo library only when asked', () => {
    const { rerender } = render(
      <CameraBlocked message="m" steps={[]} onRetry={() => {}} />,
    );
    expect(
      screen.queryByLabelText('Choose a photo instead'),
    ).not.toBeInTheDocument();

    const onChoosePhotos = vi.fn();
    rerender(
      <CameraBlocked
        message="m"
        steps={[]}
        onRetry={() => {}}
        onChoosePhotos={onChoosePhotos}
      />,
    );
    const input = screen.getByLabelText(
      'Choose a photo instead',
    ) as HTMLInputElement;
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', 'image/*');
    expect(input.multiple).toBe(true);
    const a = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [a, b] } });
    expect(onChoosePhotos).toHaveBeenCalledWith([a, b]);
  });
});
