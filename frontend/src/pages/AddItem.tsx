import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CameraIcon, PhotoIcon, QrCodeIcon } from '@heroicons/react/24/outline';

import CameraCapture from '../components/CameraCapture';
import ItemFormFields from '../components/ItemFormFields';
import PendingPhotos from '../components/PendingPhotos';
import { SectionErrorBoundary } from '../components/ErrorBoundary';
import PriceEstimateCard from '../components/PriceEstimateCard';
import VisionIdentifyButton from '../components/VisionIdentifyButton';
import VisionSuggestionPanel from '../components/VisionSuggestionPanel';
import { useDevMode } from '../contexts/useDevMode';
import { items, images } from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { queryKeys } from '../api/queryKeys';
import type { VisionResult, VisionSuggestion } from '../api/types';
import { useVisionPricingChain } from '../hooks/useVisionPricingChain';
import {
  type AddItemFormValues,
  type AddItemSubmitValues,
  addItemDefaults,
  addItemSchema,
} from './AddItem.schema';

// Lazy-loaded: @zxing/* bundles are ~400 KB gzipped and only needed when
// the user opens the scanner.
const BarcodeScanner = lazy(() => import('../components/BarcodeScanner'));

export default function AddItem() {
  const navigate = useNavigate();
  const { isDevMode } = useDevMode();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [scanningStatus, setScanningStatus] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<VisionResult | null>(null);
  // Track which form fields were populated by vision so we can render
  // "AI" chips until the user edits them. The set is keyed by the
  // RHF field name (not the vision suggestion key) — same string on
  // both sides thanks to the 1:1 mapping in the accept handler.
  const [aiFields, setAiFields] = useState<Set<string>>(() => new Set());
  // Vision → pricing chain. After the user applies suggestions we
  // fire a metadata-based pricing lookup so the "current value"
  // input gets a suggested value too. The chain (mutation + job poll +
  // stale-response guard) lives in this hook.
  const { priceEnvelope, isPricing, estimateFromMetadata } =
    useVisionPricingChain();

  // Warm the autocomplete caches on mount — loader also preloads them but
  // these hooks give React Query a live subscription.
  useQuery({
    queryKey: queryKeys.items.categories(),
    queryFn: items.getCategories,
  });
  useQuery({
    queryKey: queryKeys.items.locations(),
    queryFn: items.getLocations,
  });

  const {
    register,
    handleSubmit,
    setValue,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<AddItemFormValues, unknown, AddItemSubmitValues>({
    resolver: zodResolver(addItemSchema),
    defaultValues: addItemDefaults,
  });

  // Clear the "AI" chip on any field the user manually edits —
  // keeps the badge honest. ``watch(callback)`` fires once per
  // user-initiated change without re-rendering.
  useEffect(() => {
    const subscription = watch((_, { name, type }) => {
      if (type !== 'change' || !name) return;
      setAiFields((prev) => {
        if (!prev.has(name)) return prev;
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  const uploadImageMutation = useMutation({
    mutationFn: async ({ itemId, file }: { itemId: string; file: File }) =>
      images.upload(itemId, file),
  });

  const createItemMutation = useMutation({
    mutationFn: async (params: {
      values: AddItemSubmitValues | Record<string, never>;
      isDev: boolean;
    }) => {
      const { values, isDev } = params;
      const item = await items.create(values, isDev);

      // Upload each photo on its own so one failure doesn't hide the rest.
      const results = await Promise.allSettled(
        selectedFiles.map((file) =>
          uploadImageMutation.mutateAsync({ itemId: item.id, file }),
        ),
      );
      const failedUploads = results.filter((r) => r.status === 'rejected').length;
      return { item, failedUploads };
    },
    onSuccess: ({ item, failedUploads }) => {
      // This page unmounts on navigate, so report failures on the next one.
      const notice =
        failedUploads > 0
          ? `Item saved, but ${failedUploads} photo${failedUploads === 1 ? '' : 's'} didn't upload. You can add ${failedUploads === 1 ? 'it' : 'them'} below.`
          : undefined;
      navigate(`/items/${item.id}`, notice ? { state: { notice } } : undefined);
    },
    onError: (err) => {
      setServerError(apiErrorMessage(err, 'Failed to create item'));
    },
  });

  // isSubmitting alone ends when the handler returns, before the request
  // finishes; the mutation's pending state covers the round-trip.
  const isSaving = isSubmitting || createItemMutation.isPending;

  const onSubmit = (values: AddItemSubmitValues) => {
    setServerError(null);
    createItemMutation.mutate({ values, isDev: false });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files ? Array.from(event.target.files) : [];
    // Add to (not replace) photos already taken with the camera, and clear
    // the input so picking the same file again still fires a change.
    setSelectedFiles((prev) => [...prev, ...picked]);
    event.target.value = '';
  };

  return (
    <div>
      <div className="md:flex md:items-center md:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold leading-7 text-fg sm:truncate sm:text-3xl sm:tracking-tight">
            Add New Item
          </h2>
        </div>
        <div className="mt-4 flex md:ml-4 md:mt-0">
          {isDevMode && (
            <button
              type="button"
              onClick={() =>
                createItemMutation.mutate({ values: {}, isDev: true })
              }
              className="ml-3 inline-flex items-center rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-primary-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Quick Add (Dev)
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-8 space-y-8" noValidate>
        {serverError && (
          <div role="alert" className="rounded-md bg-danger-subtle p-4">
            <div className="text-sm text-danger">{serverError}</div>
          </div>
        )}

        <section
          aria-labelledby="quick-capture-heading"
          className="rounded-lg border border-line bg-surface-raised p-4 shadow-sm"
        >
          <h3 id="quick-capture-heading" className="text-base font-semibold text-fg">
            Quick capture
          </h3>
          <p className="mt-1 text-sm text-muted">
            Scan a barcode and take photos; photos are added when you save. Identify with AI
            asks for its own photo and fills in the details below.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowScanner(true)}
              className="inline-flex items-center px-3 py-2 border border-line-strong shadow-sm text-sm font-medium rounded-md text-muted bg-surface-raised hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary"
            >
              <QrCodeIcon className="h-5 w-5 mr-2" />
              Scan Barcode
            </button>
            <button
              type="button"
              onClick={() => setShowCamera(true)}
              className="inline-flex items-center px-3 py-2 border border-line-strong shadow-sm text-sm font-medium rounded-md text-muted bg-surface-raised hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary"
            >
              <CameraIcon className="h-5 w-5 mr-2" />
              Take Photo
            </button>
            <label
              htmlFor="images"
              className="inline-flex items-center px-3 py-2 border border-line-strong shadow-sm text-sm font-medium rounded-md text-muted bg-surface-raised hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary cursor-pointer focus-within:ring-2 focus-within:ring-primary"
            >
              <PhotoIcon className="h-5 w-5 mr-2" />
              Choose photos
              <input
                type="file"
                id="images"
                multiple
                accept="image/*"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
            <SectionErrorBoundary label="vision identify">
              <VisionIdentifyButton
                onResult={setVisionResult}
                maxFiles={4}
              />
            </SectionErrorBoundary>
          </div>

          {scanningStatus && (
            <p role="status" className="mt-3 rounded-md bg-primary-subtle p-3 text-sm text-primary">
              {scanningStatus}
            </p>
          )}

          <PendingPhotos
            files={selectedFiles}
            onRemove={(index) =>
              setSelectedFiles((prev) => prev.filter((_, i) => i !== index))
            }
          />

              {visionResult && (
                <SectionErrorBoundary
                  label="vision suggestion panel"
                  resetKey={visionResult.queried_at}
                >
                  <div className="mt-4">
                    <VisionSuggestionPanel
                    suggestion={visionResult.suggestion}
                    provider={visionResult.provider}
                    model={visionResult.model}
                    onApply={(accepted: Partial<VisionSuggestion>) => {
                      // Map vision fields onto form fields. Only keys
                      // that line up exactly get applied; the rest
                      // (suggested_tags, item_specifics) land in
                      // custom_fields.user_defined in a later
                      // iteration.
                      const touched = new Set<string>(aiFields);
                      const apply = (formField: string, value: unknown) => {
                        if (value === null || value === undefined || value === '') return;
                        setValue(formField as keyof AddItemFormValues, value as never);
                        touched.add(formField);
                      };
                      apply('name', accepted.name);
                      apply('brand', accepted.brand);
                      apply('model_number', accepted.model_number);
                      apply('category', accepted.category);
                      apply('serial_number', accepted.serial_number);
                      apply('notes', accepted.description);
                      setAiFields(touched);
                      setVisionResult(null);
                      // Chain into pricing. If the accepted payload
                      // doesn't have enough identity (brand +
                      // model_number), skip — pricing needs them.
                      if (accepted.brand && accepted.model_number) {
                        estimateFromMetadata({
                          brand: accepted.brand,
                          model_number: accepted.model_number,
                          name: accepted.name ?? undefined,
                          condition: accepted.condition ?? undefined,
                          year: accepted.year ?? undefined,
                        });
                      }
                    }}
                      onDismiss={() => setVisionResult(null)}
                    />
                  </div>
                </SectionErrorBoundary>
              )}

              {aiFields.size > 0 && (
                <div
                  className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-primary-subtle px-3 py-2 text-xs text-primary"
                  role="status"
                  aria-live="polite"
                >
                  <span className="font-semibold">AI filled:</span>
                  {Array.from(aiFields).map((field) => (
                    <span
                      key={field}
                      className="rounded bg-primary px-1.5 py-0.5 text-white"
                    >
                      {field}
                    </span>
                  ))}
                  <span className="text-[11px] text-primary">
                    (chips clear as you edit each field)
                  </span>
                </div>
              )}

              {isPricing && !priceEnvelope && (
                <p className="mt-3 text-xs text-muted">
                  Looking up resale value from vision metadata…
                </p>
              )}

              {priceEnvelope && (
                <div className="mt-4">
                  <PriceEstimateCard
                    envelope={priceEnvelope}
                    refreshing={isPricing}
                    onApplyMedian={(median) => {
                      setValue('current_value', String(median.toFixed(2)));
                      setAiFields((prev) => {
                        const next = new Set(prev);
                        next.add('current_value');
                        return next;
                      });
                    }}
                  />
                </div>
              )}

              {showScanner && (
                <Suspense
                  fallback={
                    <div className="mt-2 text-sm text-subtle">
                      Loading scanner…
                    </div>
                  }
                >
                  <BarcodeScanner
                    onBarcodeScan={async (barcode: string) => {
                      // The digits go in straight away; the lookup only
                      // checks whether you already own this item.
                      setValue('barcode', barcode, { shouldDirty: true });
                      setScanningStatus(`Scanned ${barcode}. Checking your inventory…`);
                      try {
                        const item = await items.lookupBarcode(barcode);
                        if (item) {
                          setValue('name', item.name ?? '');
                          setValue('brand', item.brand ?? '');
                          setValue('model_number', item.model_number ?? '');
                          setValue('serial_number', item.serial_number ?? '');
                          setScanningStatus(
                            `Scanned ${barcode}. You already have "${item.name}" with this barcode; its details were copied in.`,
                          );
                        } else {
                          setScanningStatus(
                            `Scanned ${barcode}. Not in your inventory yet; fill in the details or use Identify with AI.`,
                          );
                        }
                      } catch (err) {
                        setScanningStatus(
                          apiErrorMessage(
                            err,
                            `Scanned ${barcode}, but checking your inventory failed.`,
                          ),
                        );
                      }
                    }}
                    // Closing keeps the scan result message visible.
                    onClose={() => setShowScanner(false)}
                  />
                </Suspense>
              )}

          {showCamera && (
            <CameraCapture
              onDone={(files) => {
                setSelectedFiles((prev) => [...prev, ...files]);
                setShowCamera(false);
              }}
              onClose={() => setShowCamera(false)}
            />
          )}
        </section>

        <div className="space-y-8 divide-y divide-line">
          <div className="grid grid-cols-1 gap-y-6 sm:grid-cols-6 sm:gap-x-6">
            <ItemFormFields
              register={register}
              errors={errors}
              control={control}
            />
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
