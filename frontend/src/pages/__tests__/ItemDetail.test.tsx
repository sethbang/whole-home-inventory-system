import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import type { NavigateFunction } from 'react-router-dom';
import ItemDetail from '../ItemDetail';
import { items, ebay, images } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import type { Item, EbayCategoryResponse } from '../../api/client';

// Mock the API client modules
vi.mock('../../api/client', () => ({
  items: {
    get: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getCategories: vi.fn(),
    getLocations: vi.fn(),
  },
  images: {
    upload: vi.fn(),
    delete: vi.fn(),
  },
  ebay: {
    getCategories: vi.fn(),
    updateFields: vi.fn(),
  },
  facebook: {
    getCategories: vi.fn().mockResolvedValue({
      categories: ['Tools', 'Electronics', 'Miscellaneous'],
    }),
    updateFields: vi.fn(),
    copyPasteBlock: vi.fn(),
    downloadImagesZip: vi.fn(),
  },
}));

vi.mock('../../components/CameraCapture', () => ({
  __esModule: true,
  default: ({ onDone }: { onDone: (files: File[]) => void; onClose: () => void }) => (
    <div data-testid="photo-camera">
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

const mockItem: Item = {
  id: '123',
  owner_id: 'owner-1',
  name: 'Test Item',
  category: 'Electronics',
  location: 'Office',
  brand: 'Test Brand',
  model_number: 'TEST123',
  serial_number: 'SN123',
  purchase_date: '2023-01-01T00:00:00Z',
  purchase_price: 100,
  current_value: 80,
  warranty_expiration: '2024-01-01T00:00:00Z',
  notes: 'Test notes',
  custom_fields: {
    ebay: {
      category_id: 'ebay123',
      condition: 'NEW',
      listing_format: 'FIXED_PRICE',
    },
  },
  created_at: '2023-01-01T00:00:00Z',
  updated_at: '2023-01-01T00:00:00Z',
  images: [],
};

const mockCategories = ['Electronics', 'Furniture', 'Kitchen'];
const mockLocations = ['Office', 'Living Room', 'Garage'];

const mockEbayCategoryResponse: EbayCategoryResponse = {
  categories: [
    {
      id: 'ebay123',
      name: 'Electronics',
      subcategories: [
        { id: 'ebay456', name: 'Computers' },
      ],
    },
  ],
  suggested_category: {
    id: 'ebay123',
    name: 'Electronics',
  },
};

describe('ItemDetail', () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();

    // Setup default mock responses
    (items.get as ReturnType<typeof vi.fn>).mockResolvedValue(mockItem);
    (items.getCategories as ReturnType<typeof vi.fn>).mockResolvedValue(mockCategories);
    (items.getLocations as ReturnType<typeof vi.fn>).mockResolvedValue(mockLocations);
    (ebay.getCategories as ReturnType<typeof vi.fn>).mockResolvedValue(mockEbayCategoryResponse);
  });

  const renderComponent = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/items/123']}>
          <Routes>
            <Route path="/items/:id" element={<ItemDetail />} />
            <Route path="/" element={<div>Home</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  it('keeps unsaved edits when the item refetches', async () => {
    // Regression: the form was reset to server values on every refetch, so
    // uploading a photo or refreshing the price wiped edits in progress.
    renderComponent();
    await waitFor(() => {
      expect(screen.getByLabelText(/^name$/i)).toHaveValue('Test Item');
    });

    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'My edit' },
    });

    (items.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...mockItem,
      name: 'Server name',
      notes: 'Server notes',
    });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    });

    // Untouched fields pick up the new server values; the edit survives.
    await waitFor(() => {
      expect(screen.getByLabelText(/^notes$/i)).toHaveValue('Server notes');
    });
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('My edit');
  });

  it('keeps unsaved marketplace-field edits when the item refetches', async () => {
    // eBay / Facebook / custom fields live inside custom_fields and are
    // written with setValue, not a registered input.
    renderComponent();
    await waitFor(() => {
      expect(screen.getByLabelText(/listing format/i)).toHaveValue('FIXED_PRICE');
    });

    fireEvent.change(screen.getByLabelText(/listing format/i), {
      target: { value: 'AUCTION' },
    });

    (items.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...mockItem,
      notes: 'Server notes',
    });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/^notes$/i)).toHaveValue('Server notes');
    });
    expect(screen.getByLabelText(/listing format/i)).toHaveValue('AUCTION');
  });

  it('loads every field fresh when moving to a different item', async () => {
    let navigate!: NavigateFunction;
    const NavCapture = () => {
      navigate = useNavigate();
      return null;
    };
    (items.get as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) =>
      id === '456' ? { ...mockItem, id: '456', name: 'Other Item' } : mockItem,
    );

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/items/123']}>
          <NavCapture />
          <Routes>
            <Route path="/items/:id" element={<ItemDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(screen.getByLabelText(/^name$/i)).toHaveValue('Test Item');
    });
    fireEvent.change(screen.getByLabelText(/^name$/i), {
      target: { value: 'Unsaved edit on 123' },
    });

    await act(async () => {
      navigate('/items/456');
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/^name$/i)).toHaveValue('Other Item');
    });
  });

  it('ignores a second Save while the update is in flight', async () => {
    (items.update as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    renderComponent();
    await waitFor(() => {
      expect(screen.getByLabelText(/^name$/i)).toHaveValue('Test Item');
    });
    const save = screen.getByRole('button', { name: /^save$/i });
    fireEvent.click(save);
    await waitFor(() => expect(items.update).toHaveBeenCalledTimes(1));

    expect(save).toBeDisabled();
    fireEvent.click(save);
    await new Promise((r) => setTimeout(r, 20));
    expect(items.update).toHaveBeenCalledTimes(1);
  });

  it('shows a notice handed over by the page that navigated here', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter
          initialEntries={[
            { pathname: '/items/123', state: { notice: "Item saved, but 1 photo didn't upload." } },
          ]}
        >
          <Routes>
            <Route path="/items/:id" element={<ItemDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/1 photo didn't upload/i)).toBeInTheDocument();
  });

  it('uploads every photo from one camera session', async () => {
    queryClient.setQueryData(queryKeys.items.lists(), []);
    (images.upload as ReturnType<typeof vi.fn>).mockResolvedValue({});
    renderComponent();
    fireEvent.click(await screen.findByRole('button', { name: /take photo/i }));
    await act(async () => {
      fireEvent.click(await screen.findByText('stub-done-two'));
    });
    expect(screen.queryByTestId('photo-camera')).toBeNull();
    await waitFor(() => expect(images.upload).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(queryKeys.items.lists())?.isInvalidated,
      ).toBe(true),
    );
    expect(screen.queryByText(/didn't upload/i)).toBeNull();
  });

  it('says how many photos failed to upload', async () => {
    (images.upload as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('boom'));
    renderComponent();
    fireEvent.click(await screen.findByRole('button', { name: /take photo/i }));
    await act(async () => {
      fireEvent.click(await screen.findByText('stub-done-two'));
    });
    expect(
      await screen.findByText("1 of 2 photos didn't upload."),
    ).toBeInTheDocument();
  });

  it('shows that camera photos are uploading', async () => {
    const finishers: Array<() => void> = [];
    (images.upload as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise<void>((r) => finishers.push(r)),
    );
    renderComponent();
    fireEvent.click(await screen.findByRole('button', { name: /take photo/i }));
    await act(async () => {
      fireEvent.click(await screen.findByText('stub-done-two'));
    });
    expect(screen.getByText(/uploading 2 photos/i)).toBeInTheDocument();
    await act(async () => {
      finishers.forEach((f) => f());
    });
    expect(screen.queryByText(/uploading/i)).toBeNull();
  });

  it('has a labelled Take Photo button that is not hidden on wider screens', async () => {
    renderComponent();
    const button = await screen.findByRole('button', { name: /take photo/i });
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).not.toMatch(/(^|\s)sm:hidden(\s|$)/);
  });

  it('loads and displays item details', async () => {
    renderComponent();

    // Wait for item data to load
    await waitFor(() => {
      expect(screen.getByText('Edit Item: Test Item')).toBeInTheDocument();
    });

    // Check if form fields are populated
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('Test Item');
    
    // Use getByRole to find the category select element
    const categorySelect = screen.getByRole('combobox', { name: /^category$/i });
    expect(categorySelect).toHaveValue('Electronics');
    
    // Use getByRole to find the location select element
    const locationSelect = screen.getByRole('combobox', { name: /^location$/i });
    expect(locationSelect).toHaveValue('Office');
  });

  it('displays eBay fields section', async () => {
    renderComponent();

    // v2.3: the per-integration panels live under a "Marketplace
    // Integrations" tab group. eBay is the default-selected tab so its
    // fields render on first paint.
    await waitFor(() => {
      expect(screen.getByText('Marketplace Integrations')).toBeInTheDocument();
    });

    expect(screen.getByLabelText(/listing format/i)).toHaveValue('FIXED_PRICE');
    expect(screen.getByLabelText(/condition/i)).toHaveValue('NEW');
  });

  it('handles eBay category lookup', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Look Up')).toBeInTheDocument();
    });

    // Click the category lookup button
    await act(async () => {
      fireEvent.click(screen.getByText('Look Up'));
    });

    // Wait for the API call and state updates
    await waitFor(() => {
      expect(ebay.getCategories).toHaveBeenCalledWith('123');
    });

    // Wait for the category to be updated
    await waitFor(() => {
      const categoryInput = screen.getByPlaceholderText('eBay Category ID');
      expect(categoryInput).toHaveValue('ebay123');
    });
  });

  it('updates eBay fields', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByLabelText(/listing format/i)).toBeInTheDocument();
    });

    // Change listing format
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/listing format/i), {
        target: { value: 'AUCTION' }
      });
    });

    // Verify the API was called with updated fields
    await waitFor(() => {
      expect(ebay.updateFields).toHaveBeenCalledWith('123', expect.objectContaining({
        listing_format: 'AUCTION'
      }));
    });
  });

  it('saves item with eBay fields', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Save')).toBeInTheDocument();
    });

    // Update some fields
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^name$/i), {
        target: { value: 'Updated Item' }
      });

      fireEvent.change(screen.getByLabelText(/listing format/i), {
        target: { value: 'AUCTION' }
      });

      // Submit the form
      fireEvent.click(screen.getByText('Save'));
    });

    // Verify the API was called with all updates
    await waitFor(() => {
      expect(items.update).toHaveBeenCalledWith('123', expect.objectContaining({
        name: 'Updated Item',
        custom_fields: expect.objectContaining({
          ebay: expect.objectContaining({
            listing_format: 'AUCTION'
          })
        })
      }));
    });
  });

  it('invalidates the items list cache after a successful save', async () => {
    // Regression: editing an item used to invalidate only items.detail,
    // leaving Dashboard/Browse showing stale cards until a manual refetch.
    queryClient.setQueryData(queryKeys.items.lists(), []);
    (items.update as ReturnType<typeof vi.fn>).mockResolvedValue(mockItem);

    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Save')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });

    await waitFor(() => {
      expect(items.update).toHaveBeenCalled();
    });
    expect(
      queryClient.getQueryState(queryKeys.items.lists())?.isInvalidated,
    ).toBe(true);
  });

  it('deletes the item and invalidates the items list cache', async () => {
    // Delete must clear Dashboard/Browse cards immediately — assert the
    // items.lists() query is marked invalidated after a successful delete.
    queryClient.setQueryData(queryKeys.items.lists(), []);
    (items.delete as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    const confirmSpy = vi
      .spyOn(window, 'confirm')
      .mockReturnValue(true);

    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Delete Item')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Delete Item'));
    });

    await waitFor(() => {
      expect(items.delete).toHaveBeenCalledWith('123');
    });
    expect(
      queryClient.getQueryState(queryKeys.items.lists())?.isInvalidated,
    ).toBe(true);

    confirmSpy.mockRestore();
  });

  it('does not delete the item when the confirm dialog is cancelled', async () => {
    const confirmSpy = vi
      .spyOn(window, 'confirm')
      .mockReturnValue(false);

    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Delete Item')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Delete Item'));
    });

    expect(items.delete).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('uploads a selected image and invalidates the items cache', async () => {
    // Thumbnails surface on list cards, so a successful upload must
    // invalidate the items namespace.
    queryClient.setQueryData(queryKeys.items.lists(), []);
    (images.upload as ReturnType<typeof vi.fn>).mockResolvedValue({});

    renderComponent();
    await waitFor(() => {
      expect(screen.getByLabelText(/add images/i)).toBeInTheDocument();
    });

    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    const input = screen.getByLabelText(/add images/i) as HTMLInputElement;

    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(images.upload).toHaveBeenCalledWith('123', file);
    });
    expect(
      queryClient.getQueryState(queryKeys.items.lists())?.isInvalidated,
    ).toBe(true);
  });

  it('deletes an image after confirmation', async () => {
    (items.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...mockItem,
      images: [
        {
          id: 'img-1',
          item_id: '123',
          file_path: 'uploads/img-1.jpg',
          thumbnail_path: null,
          created_at: '2023-01-01T00:00:00Z',
        },
      ],
    });
    (images.delete as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    const confirmSpy = vi
      .spyOn(window, 'confirm')
      .mockReturnValue(true);

    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Current Images')).toBeInTheDocument();
    });

    const deleteButton = screen.getByRole('button', {
      name: /delete image/i,
    });

    await act(async () => {
      fireEvent.click(deleteButton);
    });

    await waitFor(() => {
      expect(images.delete).toHaveBeenCalledWith('img-1');
    });

    confirmSpy.mockRestore();
  });
});