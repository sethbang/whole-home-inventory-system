import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import AddItem from '../AddItem';
import { items, images } from '../../api/client';
import { ApiError } from '../../api/errors';

vi.mock('../../api/client', () => ({
  items: {
    create: vi.fn(),
    getCategories: vi.fn().mockResolvedValue([]),
    getLocations: vi.fn().mockResolvedValue([]),
    lookupBarcode: vi.fn(),
  },
  images: {
    upload: vi.fn(),
  },
}));

vi.mock('../../contexts/useDevMode', () => ({
  useDevMode: () => ({ isDevMode: false }),
}));

// The camera dialogs touch getUserMedia; stub them with buttons that
// fire their callbacks the way a real scan / capture would.
vi.mock('../../components/BarcodeScanner', () => ({
  __esModule: true,
  default: ({
    onBarcodeScan,
    onClose,
  }: {
    onBarcodeScan: (code: string) => void;
    onClose: () => void;
  }) => (
    <div data-testid="barcode-scanner">
      <button
        type="button"
        onClick={() => {
          onBarcodeScan('0123456789012');
          onClose(); // the real scanner closes itself after a scan
        }}
      >
        stub-scan
      </button>
    </div>
  ),
}));

vi.mock('../../components/CameraCapture', () => ({
  __esModule: true,
  // Like the real camera, Done hands back every kept photo at once and
  // leaves closing to the page.
  default: ({ onDone }: { onDone: (files: File[]) => void; onClose: () => void }) => (
    <div data-testid="photo-camera">
      <button
        type="button"
        onClick={() =>
          onDone([new File([new Uint8Array([9])], 'shot.jpg', { type: 'image/jpeg' })])
        }
      >
        stub-shutter
      </button>
      <button
        type="button"
        onClick={() =>
          onDone([
            new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }),
            new File([new Uint8Array([2])], 'b.jpg', { type: 'image/jpeg' }),
          ])
        }
      >
        stub-done-two
      </button>
    </div>
  ),
}));

beforeAll(() => {
  // jsdom has no object URLs; thumbnails only need a string.
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
  URL.revokeObjectURL = vi.fn();
});

const renderAddItem = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AddItem />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AddItem form', () => {
  it('shows validation errors for required fields on empty submit', async () => {
    renderAddItem();
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/name is required/i)).toBeInTheDocument();
    expect(screen.getByText(/category is required/i)).toBeInTheDocument();
    expect(screen.getByText(/location is required/i)).toBeInTheDocument();
    expect(items.create).not.toHaveBeenCalled();
  });

  it('submits a valid item with coerced number/date fields', async () => {
    (items.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new-1' });

    renderAddItem();
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Drill' },
    });
    fireEvent.change(screen.getByLabelText(/^category$/i), {
      target: { value: 'Tools' },
    });
    fireEvent.change(screen.getByLabelText(/^location$/i), {
      target: { value: 'Garage' },
    });
    fireEvent.change(screen.getByLabelText(/purchase price/i), {
      target: { value: '99.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(items.create).toHaveBeenCalledTimes(1));
    const [payload] = (items.create as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(payload.name).toBe('Drill');
    expect(payload.category).toBe('Tools');
    expect(payload.location).toBe('Garage');
    // optionalFloat transform: '99.50' -> 99.5
    expect(payload.purchase_price).toBe(99.5);
    // Empty date fields transform to undefined (not empty strings).
    expect(payload.purchase_date).toBeUndefined();
  });

  it('ignores a second Save while the item is still being created', async () => {
    // Regression: Save was only disabled while RHF validated, not while the
    // create request was in flight, so a double tap made duplicate items.
    (items.create as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    renderAddItem();
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Drill' },
    });
    fireEvent.change(screen.getByLabelText(/^category$/i), {
      target: { value: 'Tools' },
    });
    fireEvent.change(screen.getByLabelText(/^location$/i), {
      target: { value: 'Garage' },
    });
    const save = screen.getByRole('button', { name: /^save$/i });
    fireEvent.click(save);
    await waitFor(() => expect(items.create).toHaveBeenCalledTimes(1));

    expect(save).toBeDisabled();
    fireEvent.click(save);
    await new Promise((r) => setTimeout(r, 20));
    expect(items.create).toHaveBeenCalledTimes(1);
  });

  it('surfaces ApiError server detail as a server banner', async () => {
    (items.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new ApiError(400, 'Name is already in use'),
    );

    renderAddItem();
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Drill' },
    });
    fireEvent.change(screen.getByLabelText(/^category$/i), {
      target: { value: 'Tools' },
    });
    fireEvent.change(screen.getByLabelText(/^location$/i), {
      target: { value: 'Garage' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/name is already in use/i);
  });

  it('rejects a negative purchase price at validation', async () => {
    renderAddItem();
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Drill' },
    });
    fireEvent.change(screen.getByLabelText(/^category$/i), {
      target: { value: 'Tools' },
    });
    fireEvent.change(screen.getByLabelText(/^location$/i), {
      target: { value: 'Garage' },
    });
    fireEvent.change(screen.getByLabelText(/purchase price/i), {
      target: { value: '-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(
      await screen.findByText(/must be a non-negative number/i),
    ).toBeInTheDocument();
    expect(items.create).not.toHaveBeenCalled();
  });

  it('uploads selected images after item creation', async () => {
    (items.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new-2' });
    (images.upload as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'img-1' });

    renderAddItem();
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Drill' },
    });
    fireEvent.change(screen.getByLabelText(/^category$/i), {
      target: { value: 'Tools' },
    });
    fireEvent.change(screen.getByLabelText(/^location$/i), {
      target: { value: 'Garage' },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', {
      type: 'image/png',
    });
    const fileInput = screen.getByLabelText(/choose photos/i) as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() =>
      expect(images.upload).toHaveBeenCalledWith('new-2', file),
    );
  });

  it('puts the capture tools above the item fields', () => {
    renderAddItem();
    const scan = screen.getByRole('button', { name: /scan barcode/i });
    const name = screen.getByLabelText(/^name$/i);
    expect(
      scan.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('Take Photo opens the photo camera, not the barcode scanner', async () => {
    renderAddItem();
    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    expect(await screen.findByTestId('photo-camera')).toBeInTheDocument();
    expect(screen.queryByTestId('barcode-scanner')).toBeNull();
  });

  it('shows captured photos and lets you remove one before saving', async () => {
    (items.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new-3' });
    (images.upload as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'img' });
    renderAddItem();

    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    fireEvent.click(await screen.findByText('stub-shutter'));
    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    fireEvent.click(await screen.findByText('stub-shutter'));

    const list = screen.getByRole('list', { name: /photos to add/i });
    expect(within(list).getAllByRole('img')).toHaveLength(2);
    fireEvent.click(within(list).getByRole('button', { name: /remove photo 1/i }));
    expect(within(list).getAllByRole('img')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Drill' } });
    fireEvent.change(screen.getByLabelText(/^category$/i), { target: { value: 'Tools' } });
    fireEvent.change(screen.getByLabelText(/^location$/i), { target: { value: 'Garage' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(images.upload).toHaveBeenCalledTimes(1));
  });

  it('adds every photo from one camera session', async () => {
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:thumb-${++n}`);
    renderAddItem();
    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    fireEvent.click(await screen.findByText('stub-done-two'));
    expect(screen.queryByTestId('photo-camera')).toBeNull();
    const list = screen.getByRole('list', { name: /photos to add/i });
    expect(within(list).getAllByRole('img')).toHaveLength(2);
    URL.createObjectURL = vi.fn(() => 'blob:thumb');
  });

  it('adds library photos to camera photos instead of replacing them', async () => {
    renderAddItem();
    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    fireEvent.click(await screen.findByText('stub-shutter'));

    const picked = new File([new Uint8Array([1])], 'lib.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(/choose photos/i), {
      target: { files: [picked] },
    });

    const list = screen.getByRole('list', { name: /photos to add/i });
    expect(within(list).getAllByRole('img')).toHaveLength(2);
  });

  it('fills the barcode and keeps the lookup result visible after the scanner closes', async () => {
    (items.lookupBarcode as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    renderAddItem();
    fireEvent.click(screen.getByRole('button', { name: /scan barcode/i }));
    fireEvent.click(await screen.findByText('stub-scan'));

    expect(await screen.findByText(/0123456789012/)).toBeInTheDocument();
    expect(screen.getByLabelText(/barcode/i)).toHaveValue('0123456789012');
    expect(screen.queryByTestId('barcode-scanner')).toBeNull();
  });

  it('reports photos that failed to upload on the new item page', async () => {
    (items.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'new-4' });
    (images.upload as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    const Landing = () => {
      const location = useLocation();
      return <div>landed: {(location.state as { notice?: string } | null)?.notice}</div>;
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/items/new']}>
          <Routes>
            <Route path="/items/new" element={<AddItem />} />
            <Route path="/items/:id" element={<Landing />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /take photo/i }));
    fireEvent.click(await screen.findByText('stub-shutter'));
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Drill' } });
    fireEvent.change(screen.getByLabelText(/^category$/i), { target: { value: 'Tools' } });
    fireEvent.change(screen.getByLabelText(/^location$/i), { target: { value: 'Garage' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/landed: .*1 photo.*didn't upload/i)).toBeInTheDocument();
  });
});
