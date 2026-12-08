import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CameraIcon } from '@heroicons/react/24/outline';

import ItemFormFields from '../components/ItemFormFields';
import CameraCapture from '../components/CameraCapture';
import ImageGallery from '../components/ImageGallery';
import { EbayFieldsData } from '../components/EbayFields';
import MarketplacePanels from '../components/MarketplacePanels';
import PriceEstimateCard from '../components/PriceEstimateCard';
import { items, images, ebay, facebook } from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { isJobReference, useJobPoll } from '../api/jobs';
import { pricing } from '../api/pricing';
import { queryKeys } from '../api/queryKeys';
import type { EbayCategoryResponse } from '../api/client';
import type { FbFieldsData, PriceEstimateEnvelope } from '../api/types';
import {
  type AddItemFormValues,
  type AddItemSubmitValues,
  addItemDefaults,
  addItemSchema,
} from './AddItem.schema';

export default function ItemDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  // Set by Add Item when some photos failed to upload after the item saved.
  const handoverNotice = (useLocation().state as { notice?: string } | null)?.notice;
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [priceEnvelope, setPriceEnvelope] =
    useState<PriceEstimateEnvelope | null>(null);
  const [priceJobId, setPriceJobId] = useState<string | null>(null);

  const { data: item, isLoading } = useQuery({
    queryKey: queryKeys.items.detail(id!),
    queryFn: () => items.get(id!),
    enabled: !!id,
  });

  const { data: categories = [] } = useQuery({
    queryKey: queryKeys.items.categories(),
    queryFn: items.getCategories,
  });

  const { data: locations = [] } = useQuery({
    queryKey: queryKeys.items.locations(),
    queryFn: items.getLocations,
  });

  const { data: fbCategoriesData } = useQuery({
    queryKey: queryKeys.facebook.categories(),
    queryFn: facebook.getCategories,
  });
  const fbCategories = fbCategoriesData?.categories ?? [];

  // v3.1: pricing estimate + refresh. estimate() respects the cache;
  // refresh() forces a fresh provider round-trip.
  const estimatePrice = useMutation({
    mutationFn: () => pricing.estimate({ item_id: id }),
    onSuccess: (response) => {
      setServerError(null);
      if (isJobReference(response)) {
        setPriceJobId(response.job_id);
      } else {
        setPriceEnvelope(response as PriceEstimateEnvelope);
      }
    },
    onError: (err) => setServerError(apiErrorMessage(err, 'Pricing lookup failed')),
  });

  const refreshPrice = useMutation({
    mutationFn: () => pricing.refresh(id!),
    onSuccess: (response) => {
      setServerError(null);
      if (isJobReference(response)) {
        setPriceJobId(response.job_id);
      } else {
        setPriceEnvelope(response as PriceEstimateEnvelope);
      }
    },
    onError: (err) =>
      setServerError(apiErrorMessage(err, 'Pricing refresh failed')),
  });

  const priceJob = useJobPoll(priceJobId);
  useEffect(() => {
    if (!priceJobId || !priceJob.data) return;
    const { status, result, error } = priceJob.data;
    if (status === 'complete' && result) {
      setPriceJobId(null);
      setPriceEnvelope(result as unknown as PriceEstimateEnvelope);
      // Item pricing columns changed server-side — invalidate the item
      // query so the parent re-fetches and re-renders.
      queryClient.invalidateQueries({ queryKey: queryKeys.items.detail(id!) });
    } else if (status === 'failed' || status === 'not_found') {
      setPriceJobId(null);
      setServerError(error ?? 'Pricing job failed');
    }
  }, [priceJob.data, priceJobId, id, queryClient]);

  const pricingBusy =
    estimatePrice.isPending || refreshPrice.isPending || priceJobId !== null;

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<AddItemFormValues, unknown, AddItemSubmitValues>({
    resolver: zodResolver(addItemSchema),
    defaultValues: addItemDefaults,
  });

  // Populate the form when an item loads. Later refetches of the same item
  // (after an image upload, a price refresh, a marketplace-field save) only
  // update fields the user hasn't touched, so edits in progress survive.
  // Programmatic edits must pass `shouldDirty: true` to setValue for this.
  // Moving to a different item loads every field fresh.
  const seededItemIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!item) return;
    const sameItem = seededItemIdRef.current === item.id;
    seededItemIdRef.current = item.id;
    reset({
      name: item.name ?? '',
      category: item.category ?? '',
      location: item.location ?? '',
      brand: item.brand ?? '',
      model_number: item.model_number ?? '',
      serial_number: item.serial_number ?? '',
      barcode: item.barcode ?? '',
      purchase_date: item.purchase_date
        ? format(new Date(item.purchase_date), 'yyyy-MM-dd')
        : '',
      purchase_price: item.purchase_price?.toString() ?? '',
      current_value: item.current_value?.toString() ?? '',
      warranty_expiration: item.warranty_expiration
        ? format(new Date(item.warranty_expiration), 'yyyy-MM-dd')
        : '',
      notes: item.notes ?? '',
      custom_fields: (item.custom_fields ?? {}) as Record<string, unknown>,
    }, { keepDirtyValues: sameItem });
  }, [item, reset]);

  const updateItemMutation = useMutation({
    mutationFn: async (values: AddItemSubmitValues) => items.update(id!, values),
    onSuccess: () => {
      // Invalidate the whole items namespace (detail + list + category /
      // location facets) so Dashboard and Browse don't render stale cards.
      queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
      navigate('/');
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to update item'));
    },
  });

  const uploadImageMutation = useMutation({
    mutationFn: async (file: File) => images.upload(id!, file),
    onSuccess: () => {
      // Thumbnails surface on list cards — invalidate lists too.
      queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to upload image'));
    },
  });

  // Photos from one camera session upload together. The upload route has
  // no rate limit, so they go in parallel; failures are counted rather than
  // each overwriting the last error.
  const [cameraUploads, setCameraUploads] = useState(0);
  const uploadCameraPhotos = async (files: File[]) => {
    if (!id || files.length === 0) return;
    setCameraUploads((n) => n + files.length);
    const results = await Promise.allSettled(
      files.map((file) => images.upload(id, file)),
    );
    setCameraUploads((n) => n - files.length);
    // Thumbnails surface on list cards — invalidate lists too.
    queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) {
      setServerError(
        `${failed} of ${files.length} photo${files.length === 1 ? '' : 's'} didn't upload.`,
      );
    }
  };

  const deleteImageMutation = useMutation({
    mutationFn: (imageId: string) => images.delete(imageId),
    onSuccess: () => {
      // Thumbnails surface on list cards — invalidate lists too.
      queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to delete image'));
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: () => items.delete(id!),
    onSuccess: () => {
      // A deleted item must vanish from Dashboard/Browse immediately, not
      // linger as a ghost card until the next refetch.
      queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
      navigate('/');
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to delete item'));
    },
  });

  const updateEbayFieldsMutation = useMutation({
    mutationFn: async (fields: EbayFieldsData) => ebay.updateFields(id!, fields),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.items.detail(id!) });
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to update eBay fields'));
    },
  });

  const updateFbFieldsMutation = useMutation({
    mutationFn: async (fields: FbFieldsData) => facebook.updateFields(id!, fields),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.items.detail(id!) });
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to update Facebook fields'));
    },
  });

  const lookupEbayCategoryMutation = useMutation({
    mutationFn: async () => ebay.getCategories(id),
    onSuccess: (data: EbayCategoryResponse) => {
      if (data.suggested_category) {
        const current = (watch('custom_fields') ?? {}) as Record<string, unknown>;
        const ebayFields = (current.ebay ?? {}) as Record<string, unknown>;
        setValue('custom_fields', {
          ...current,
          ebay: { ...ebayFields, category_id: data.suggested_category.id },
        }, { shouldDirty: true });
      }
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to lookup eBay category'));
    },
  });

  // isSubmitting alone ends when the handler returns, before the request
  // finishes; the mutation's pending state covers the round-trip.
  const isSaving = isSubmitting || updateItemMutation.isPending;

  const onSubmit = (values: AddItemSubmitValues) => {
    setServerError(null);
    updateItemMutation.mutate(values);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      Array.from(event.target.files).forEach((file) => {
        uploadImageMutation.mutate(file);
      });
      event.target.value = '';
    }
  };

  const handleDeleteImage = async (imageId: string) => {
    if (window.confirm('Are you sure you want to delete this image?')) {
      deleteImageMutation.mutate(imageId);
    }
  };

  const handleDeleteItem = async () => {
    if (
      window.confirm(
        'Are you sure you want to delete this item? This action cannot be undone.',
      )
    ) {
      deleteItemMutation.mutate();
    }
  };

  const handleEbayFieldsChange = (fields: EbayFieldsData) => {
    const current = (watch('custom_fields') ?? {}) as Record<string, unknown>;
    setValue('custom_fields', { ...current, ebay: fields }, { shouldDirty: true });
    updateEbayFieldsMutation.mutate(fields);
  };

  const handleFbFieldsChange = (fields: FbFieldsData) => {
    const current = (watch('custom_fields') ?? {}) as Record<string, unknown>;
    setValue('custom_fields', { ...current, facebook: fields }, {
      shouldDirty: true,
    });
    updateFbFieldsMutation.mutate(fields);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
      </div>
    );
  }

  const customFieldsValue = watch('custom_fields') ?? {};
  const ebayFieldsValue = (customFieldsValue as Record<string, unknown>)
    .ebay as EbayFieldsData | undefined;
  const fbFieldsValue = (customFieldsValue as Record<string, unknown>)
    .facebook as FbFieldsData | undefined;

  return (
    <div>
      <div className="md:flex md:items-center md:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold leading-7 text-fg sm:truncate sm:text-3xl sm:tracking-tight">
            Edit Item: {item?.name}
          </h2>
        </div>
        <div className="mt-4 flex md:ml-4 md:mt-0">
          <button
            type="button"
            onClick={handleDeleteItem}
            className="ml-3 inline-flex items-center rounded-md bg-danger px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-danger"
          >
            Delete Item
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-8" noValidate>
        {serverError && (
          <div role="alert" className="rounded-md bg-danger-subtle p-4">
            <div className="text-sm text-danger">{serverError}</div>
          </div>
        )}
        {handoverNotice && (
          <div role="status" className="rounded-md bg-warning-subtle p-4">
            <div className="text-sm text-warning">{handoverNotice}</div>
          </div>
        )}

        <div className="space-y-8 divide-y divide-line">
          {item?.images && item.images.length > 0 && (
            <div className="pt-8">
              <h3 className="text-lg font-medium leading-6 text-fg">
                Current Images
              </h3>
              <div className="mt-4">
                <ImageGallery images={item.images} onDelete={handleDeleteImage} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-y-6 sm:grid-cols-6 sm:gap-x-6">
            <ItemFormFields
              register={register}
              errors={errors}
              control={control}
              categories={categories}
              locations={locations}
              currentValueExtra={
                <>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => estimatePrice.mutate()}
                      disabled={pricingBusy}
                      className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary-subtle px-3 py-1 text-xs font-medium text-primary hover:bg-primary-subtle-hover disabled:opacity-60"
                    >
                      {pricingBusy ? 'Checking…' : 'Estimate value with AI'}
                    </button>
                  </div>
                  {priceEnvelope && (
                    <div className="mt-3">
                      <PriceEstimateCard
                        envelope={priceEnvelope}
                        refreshing={
                          refreshPrice.isPending || priceJobId !== null
                        }
                        onRefresh={() => refreshPrice.mutate()}
                        onApplyMedian={(median) => {
                          setValue(
                            'current_value',
                            String(median.toFixed(2)),
                            { shouldDirty: true },
                          );
                        }}
                      />
                    </div>
                  )}
                </>
              }
            />

            <div className="sm:col-span-6">
              <div>
                <label htmlFor="images" className="block text-sm font-medium text-muted">
                  Add Images
                </label>
                <div className="mt-1 flex items-center gap-4">
                  <input
                    type="file"
                    id="images"
                    multiple
                    accept="image/*"
                    onChange={handleFileChange}
                    className="block w-full text-sm text-subtle file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-primary-subtle file:text-primary-hover hover:file:bg-primary-subtle-hover"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCamera(true)}
                    className="inline-flex shrink-0 items-center px-3 py-2 border border-line-strong shadow-sm text-sm font-medium rounded-md text-muted bg-surface-raised hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary"
                  >
                    <CameraIcon className="h-5 w-5 mr-2" />
                    Take Photo
                  </button>
                </div>
              </div>

              {showCamera && (
                <CameraCapture
                  onDone={(files) => {
                    setShowCamera(false);
                    void uploadCameraPhotos(files);
                  }}
                  onClose={() => setShowCamera(false)}
                />
              )}
              {cameraUploads > 0 && (
                <p role="status" className="mt-2 text-sm text-muted">
                  Uploading {cameraUploads} photo{cameraUploads === 1 ? '' : 's'}…
                </p>
              )}
            </div>

            {id && (
              <MarketplacePanels
                itemId={id}
                ebayFields={ebayFieldsValue ?? {}}
                fbFields={fbFieldsValue ?? {}}
                fbCategories={fbCategories}
                onEbayChange={handleEbayFieldsChange}
                onFbChange={handleFbFieldsChange}
                onEbayCategoryLookup={() => lookupEbayCategoryMutation.mutate()}
              />
            )}
          </div>
        </div>

        <div className="pt-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="rounded-md border border-line-strong bg-surface-raised py-2 px-4 text-sm font-medium text-muted shadow-sm hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="ml-3 inline-flex justify-center rounded-md border border-transparent bg-primary py-2 px-4 text-sm font-medium text-white shadow-sm hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
