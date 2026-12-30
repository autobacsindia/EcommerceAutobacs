'use client';

import { type StockStatus, getStockStatus } from '@/lib/stock';
import { useState, useEffect } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { safeProductsReturn } from '@/lib/adminProductsReturn';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { adminKeys } from '@/hooks/queries/keys';
import apiClient from '@/lib/api';
import OldLinkTarget from '@/components/admin/OldLinkTarget';
import { API_ENDPOINTS } from '@/lib/constants';
import { revalidateHome } from '@/lib/revalidateHome';
import { parseApiResponse, errorMessage } from '@/lib/multipartResponse';
import { uploadImagesToCloudinary } from '@/lib/cloudinaryUpload';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'react-hot-toast';
import ImageUploader, { CloudinaryImage, GalleryItem, existingImageKey } from '@/components/ui/ImageUploader';
import RichTextEditor from '@/components/ui/RichTextEditor';
import SeoScorePanel from '@/components/ui/SeoScorePanel';
import SeoReviewControl from '@/components/admin/SeoReviewControl';
import type { SeoReview } from '@/lib/seoReview';
import FestivalOfferSettingPanel from '@/components/admin/FestivalOfferSettingPanel';
import TradePricePanel from '@/components/admin/TradePricePanel';
import type { FestivalOfferSetting, FestivalVariantSetting } from '@/lib/festival/festivalOffer';
import { LinkedSupplierCredit } from '@/components/payments/CreditLinks';
import SeoPanel, { EMPTY_SEO, toSeoFormValue, type SeoFormValue } from '@/components/admin/SeoPanel';
import VariantsEditor, { serializeVariants, emptyVariant, type EditorVariant } from '@/components/admin/VariantsEditor';
import CategoryMultiSelect, { type CategoryOption } from '@/components/admin/CategoryMultiSelect';
import { generateSlug } from '@/lib/utils';
import { usePanel } from '@/lib/usePanel';
import PreOrderField from '@/components/admin/PreOrderField';
import ShippingSizeFields from '@/components/admin/ShippingSizeFields';
import VehicleFitYearsEditor from '@/components/admin/VehicleFitYearsEditor';
import { fitYearInputError, toFitYearInputs, toFitYearPayload, type FitYearInput, type VehicleFitYear } from '@/lib/vehicleFitYears';
import { EMPTY_SHIPPING_SIZE, firstShippingSizeError, shippingSizeToForm, shippingSizeToPayload, type ShippingSize, type ShippingSizeForm } from '@/lib/shippingSize';
import { EMPTY_LISTED_SIZE, firstListedSizeError, listedSizeToForm, listedSizeToPayload, shippingClassToChoice, type ListedSize, type ListedSizeForm, type ShippingClass, type ShippingClassChoice, type ShippingClassSource } from '@/lib/shippingClass';
import { DateTimeField } from '@/components/ui/DateField';

type Category = CategoryOption;

interface Vehicle {
  _id: string;
  make: string;
  model: string;
  // Deactivated vehicles are still returned so a product that already carries
  // one keeps showing it (flagged) instead of silently holding a fitment the
  // editor cannot see.
  isActive?: boolean;
}

interface Brand {
  _id: string;
  name: string;
  slug?: string;
}

interface Product {
  _id: string;
  name: string;
  seoReview?: SeoReview | null;
  slug?: string;
  description: string;
  shortDescription: string;
  price: number;
  originalPrice: number;
  saleEndsAt?: string | null;
  category?: string; // Keep for backward compatibility if needed, but we'll use categories
  categories?: string[] | Category[];
  brand: string;
  stock: StockStatus;
  sku: string;
  isFeatured: boolean;
  isOfferFeatured?: boolean;
  offerStartDate?: string;
  offerEndDate?: string;
  isActive: boolean;
  images: { url: string; public_id: string; alt: string; isPrimary: boolean }[];
  features?: string[];
  whyChoose?: string[];
  packageContents?: string[];
  specifications?: Array<{ key: string; value: string }>;
  compatibleVehicles?: Vehicle[];
  vehicleFitYears?: VehicleFitYear[];
  tags?: string[];
  seo?: Partial<SeoFormValue>;
  returnPolicy?: {
    returnable?: boolean;
    cancellable?: boolean;
    nonReturnReason?: 'electrical' | 'custom' | 'imported' | 'installed' | null;
  };
  preOrder?: { enabled?: boolean } | null;
  shippingSize?: ShippingSize | null;
  listedSize?: ListedSize | null;
  shippingClass?: ShippingClass | null;
  shippingClassSource?: ShippingClassSource | null;
  packingFee?: number | null;
}

/** Stable empty gallery — an inline `[]` would be a fresh prop every render. */
const NO_IMAGES: CloudinaryImage[] = [];

/** Stored UTC instant → the viewer's wall-clock string a datetime-local input takes. */
const toLocalInput = (iso?: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function EditProductPage() {
  const { base: panelBase } = usePanel();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useParams();
  // The list view this product was opened from — saving goes back there, not to page 1.
  const returnTo = safeProductsReturn(useSearchParams().get('returnTo'), panelBase);
  const productId = params.id as string;
  const [festivalOfferSetting, setFestivalOfferSetting] = useState<FestivalOfferSetting | null>(null);
  const [festivalOfferVariantSettings, setFestivalOfferVariantSettings] = useState<FestivalVariantSetting[] | null>(null);
  
  const [categories, setCategories] = useState<Category[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  // Set when the API hit its row cap — the list on screen is NOT the full set,
  // and a missing vehicle would otherwise look like one that was never created.
  const [vehiclesTruncated, setVehiclesTruncated] = useState(false);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // Where the old URL goes while the product is switched off (redirect table).
  const [oldLinkTarget, setOldLinkTarget] = useState<string | null>(null);
  const [oldLinkDirty, setOldLinkDirty] = useState(false);
  
  // Category Multi-select state
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  // Tags state
  const [tagsInput, setTagsInput] = useState('');

  // Permalink / slug state
  const [slug, setSlug] = useState('');
  const [isEditingSlug, setIsEditingSlug] = useState(false);
  const [editingSlugValue, setEditingSlugValue] = useState('');
  const [slugCustomized, setSlugCustomized] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    shortDescription: '',
    price: '',
    originalPrice: '',
    saleEndsAt: '',
    // category: '', // Removed in favor of selectedCategories
    brand: '',
    stock: '',
    sku: '',
    isFeatured: false,
    isFastMoving: false,
    isOfferFeatured: false,
    offerStartDate: '',
    offerEndDate: '',
    isActive: true,
    // Return / cancellation eligibility (signed policy). Defaults keep the product
    // returnable + cancellable; flip for electrical / custom / imported / installed.
    returnable: true,
    cancellable: true,
    nonReturnReason: '',
    preOrder: false,
  });
  
  const [shippingSize, setShippingSize] = useState<ShippingSizeForm>(EMPTY_SHIPPING_SIZE);
  const [listedSize, setListedSize] = useState<ListedSizeForm>(EMPTY_LISTED_SIZE);
  const [shippingClass, setShippingClass] = useState<ShippingClassChoice>('');
  // ₹ per unit to pack this product; '' = use the size-class rate (Delivery fees page).
  const [packingFee, setPackingFee] = useState('');
  const [newImageFiles, setNewImageFiles] = useState<File[]>([]);
  const [existingImages, setExistingImages] = useState<CloudinaryImage[]>([]);
  // The full gallery (saved + pending) in the admin's chosen display order, and
  // the key of the image they marked primary. Submitted as `imageOrder` /
  // `primaryImage` so the server persists the arrangement it is shown here.
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [primaryKey, setPrimaryKey] = useState<string | null>(null);
  // Track pending deletions — applied atomically on submit (avoids race conditions)
  const [pendingDeletes, setPendingDeletes] = useState<string[]>([]);
  // Replace mode: when true, existing gallery is wiped and replaced by new uploads
  const [replaceMode, setReplaceMode] = useState(false);
  const [features, setFeatures] = useState<string[]>([]);
  const [whyChoose, setWhyChoose] = useState<string[]>([]);
  const [packageContents, setPackageContents] = useState<string[]>([]);
  const [specifications, setSpecifications] = useState<{ key: string; value: string }[]>([]);
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [fitYears, setFitYears] = useState<Record<string, FitYearInput>>({});
  const [seo, setSeo] = useState<SeoFormValue>(EMPTY_SEO);
  // Variable-product authoring (hydrated from the product below).
  const [productType, setProductType] = useState<'simple' | 'variable'>('simple');
  /**
   * Gallery images the admin chose to KEEP even if the model using them is
   * deleted. Sent as `adoptImages`; the server clears their `variantOwned` flag.
   * Additive only — this list can never cause a deletion, only prevent one.
   */
  const [keptImageKeys, setKeptImageKeys] = useState<string[]>([]);
  const [attributeName, setAttributeName] = useState('models');
  const [variants, setVariants] = useState<EditorVariant[]>([emptyVariant()]);
  // Pre-order is offered only while something is on backorder.
  const onBackorder = productType === 'variable'
    ? variants.some((v) => v.stock === 'backorder')
    : formData.stock === 'backorder';

  useEffect(() => {
    fetchCategories();
    fetchVehicles();
    fetchBrands();
    if (productId) {
      fetchProduct();
    }
  }, [productId]);

  const fetchBrands = async () => {
    try {
      const response = await apiClient.get<{ data?: Brand[]; brands?: Brand[] }>('/brands?make=false&active=true&limit=500');
      const list = response.data || response.brands || [];
      setBrands([...list].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (err) {
      console.error('Failed to fetch brands:', err);
    }
  };

  const fetchCategories = async () => {
    try {
      // Admin picker — see the note in the create page. Critically, an inactive
      // category the product is already tagged with must still appear here, or
      // saving the form would silently drop it from the product.
      const response = await apiClient.get('/categories/admin/all?counts=false') as { data?: Category[]; categories?: Category[] };
      const fetchedCategories = response.data || response.categories || [];
      console.log('Fetched categories:', fetchedCategories.length);
      setCategories(fetchedCategories);
    } catch (err) {
      console.error('Failed to fetch categories:', err);
    }
  };

  const fetchVehicles = async () => {
    try {
      // Admin-scoped, uncached. NOT the public '/vehicles' — that one is served
      // with `public, max-age=...`, and browsers key their HTTP cache on the URL
      // alone (cookies are not part of it), so an authenticated admin fetch gets
      // handed the storefront's stale copy straight from disk and a
      // just-created vehicle is missing from this list.
      const response = await apiClient.get<{ vehicles: Vehicle[]; truncated?: boolean }>(
        API_ENDPOINTS.VEHICLES_ADMIN_LIST,
      );
      setVehicles(response.vehicles || []);
      setVehiclesTruncated(Boolean(response.truncated));
    } catch (err) {
      console.error('Failed to fetch vehicles:', err);
    }
  };

  const fetchProduct = async () => {
    try {
      console.log('Product ID:', productId);
        
      // Use admin-fetch endpoint — bypasses the public SEO redirect and includes inactive products
      const response = await fetch(`/api/v1/products/${productId}/admin-fetch`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
      });
        
      if (!response.ok) {
        const errorText = await response.text();
        console.error('Error response:', response.status, errorText);
        throw new Error(`HTTP error! status: ${response.status}`);
      }
            
      const data = await response.json();
      console.log('Raw API response:', data);
            
      // Try multiple ways to extract product data
      let productData;
      if (data?.product) {
        productData = data.product;
        console.log('Using data.product');
      } else if (data?.data) {
        productData = data.data;
        console.log('Using data.data');
      } else if (data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length > 0) {
        productData = data;
        console.log('Using raw data object');
      } else {
        console.error('Unexpected API response format:', data);
        throw new Error('API returned unexpected response format');
      }
            
      if (!productData) {
        console.error('Product not found. Response:', data);
        alert('Product not found or may have been deleted');
        return;
      }
        
      console.log('Product loaded:', productData.name);
      console.log('Product price:', productData.price);
      console.log('Product categories:', productData.categories);
      console.log('Product full data:', productData);
      setProduct(productData);
      if (productData.isActive === false) {
        apiClient.get<{ redirectTo?: string | null }>(`/products/${productId}/redirect`)
          .then((r) => setOldLinkTarget(r?.redirectTo ?? null))
          .catch(() => { /* optional: the picker just starts empty */ });
      }
      setSlug(productData.slug || generateSlug(productData.name || ''));
      // Normalise to CloudinaryImage shape (old images may have no public_id)
      const imgs: CloudinaryImage[] = (productData.images || []).map((img: any) => ({
        url:       img?.url || '',
        public_id: img?.public_id || '',
        alt:       img?.alt || '',
        isPrimary: img?.isPrimary || false,
      }));
      setExistingImages(imgs);
      // Seed the primary marker from the stored gallery so the ★ starts on the
      // image the storefront is actually using (falling back to the first).
      const storedPrimary = imgs.find((i) => i.isPrimary) || imgs[0];
      setPrimaryKey(storedPrimary ? existingImageKey(storedPrimary) : null);
      setFeatures(productData.features || []);
      setWhyChoose(productData.whyChoose || []);
      setPackageContents(productData.packageContents || []);
      // Migrated products can carry spec rows missing a key or value (both are
      // optional in the schema). Coerce to a safe {key,value} shape so inputs stay
      // controlled and the submit-time trim() never hits undefined.
      setSpecifications(
        (productData.specifications || [])
          .filter((s: any) => s && typeof s === 'object')
          .map((s: any) => ({ key: s.key ?? '', value: s.value ?? '' }))
      );

      if (productData.compatibleVehicles && Array.isArray(productData.compatibleVehicles)) {
        // Handle both populated (objects) and unpopulated (strings) arrays
        const vehicleIds = productData.compatibleVehicles.map((v: any) => 
          typeof v === 'object' ? v._id : v
        );
        setSelectedVehicles(vehicleIds);
      }
      setFitYears(toFitYearInputs(productData.vehicleFitYears));
          
      // Populate form with product data
      setFormData({
        name: productData.name || '',
        description: productData.description || '',
        shortDescription: productData.shortDescription || '',
        price: productData.price?.toString() || '',
        originalPrice: productData.originalPrice?.toString() || '',
        saleEndsAt: toLocalInput(productData.saleEndsAt),
        brand: productData.brand || '',
        // Normalize legacy numeric stock (e.g. 999) to a valid status so the
        // dropdown shows a real option and saving sends a valid enum value.
        stock: getStockStatus(productData),
        sku: productData.sku || '',
        isFeatured: productData.isFeatured || false,
        isFastMoving: productData.isFastMoving || false,
        isOfferFeatured: productData.isOfferFeatured || false,
        offerStartDate: toLocalInput(productData.offerStartDate),
        offerEndDate: toLocalInput(productData.offerEndDate),
        isActive: productData.isActive !== undefined ? productData.isActive : true,
        returnable: productData.returnPolicy?.returnable !== false,
        cancellable: productData.returnPolicy?.cancellable !== false,
        nonReturnReason: productData.returnPolicy?.nonReturnReason || '',
        preOrder: productData.preOrder?.enabled === true,
      });
  
      // Handle categories
      if (productData.categories && Array.isArray(productData.categories)) {
        const categoryIds = productData.categories.map((c: any) => 
          typeof c === 'object' ? c._id : c
        );
        setSelectedCategories(categoryIds);
      } else if (productData.category) {
        // Fallback for single category
        const catId = typeof productData.category === 'object' ? productData.category._id : productData.category;
        setSelectedCategories([catId]);
      } else {
        setSelectedCategories([]);
      }
  
      // Handle tags
      if (productData.tags && Array.isArray(productData.tags)) {
        setTagsInput(productData.tags.join(', '));
      }

      // Hydrate SEO overrides (blank fields fall back to computed defaults)
      setSeo(toSeoFormValue(productData.seo));
      setFestivalOfferSetting(productData.festivalOfferSetting ?? null);
      setFestivalOfferVariantSettings(productData.festivalOfferVariantSettings ?? null);
      setShippingSize(shippingSizeToForm(productData.shippingSize));
      setListedSize(listedSizeToForm(productData.listedSize));
      setShippingClass(shippingClassToChoice(productData.shippingClass, productData.shippingClassSource));
      setPackingFee(typeof productData.packingFee === 'number' ? String(productData.packingFee) : '');

      // Hydrate variable-product models (if any) so edits preserve variant _ids
      // AND their WooCommerce linkage — see EditorVariant.wpVariationId. A field
      // missing here is silently destroyed on the next save, because the form
      // submits what it holds, not a patch.
      if (productData.productType === 'variable' && Array.isArray(productData.variants) && productData.variants.length) {
        setProductType('variable');
        setAttributeName(productData.variants[0]?.attributes?.[0]?.name || 'models');
        setVariants(productData.variants.map((v: any) => ({
          _id: v._id,
          wpVariationId: v.wpVariationId ?? undefined,
          imageKey: v.imageKey ?? undefined,
          label: v.label || '',
          price: v.price != null ? String(v.price) : '',
          originalPrice: v.originalPrice != null ? String(v.originalPrice) : '',
          stock: v.stock || 'in',
          sku: v.sku || '',
        })));
      } else {
        setProductType('simple');
      }
    } catch (err: any) {
      console.error('Failed to fetch product:', err);
      if (err.message.includes('Failed to fetch')) {
        alert("Failed to connect to backend server. Please ensure it's running and accessible.");
      } else {
        alert(`Failed to load product: ${err.message}`);
      }
      router.push(returnTo);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const checked = type === 'checkbox' ? (e.target as HTMLInputElement).checked : undefined;

    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));

    // Deliberately NO name → slug sync here (the create page has one). A published
    // product's URL is already shared in ads, chats and search results, and there is
    // no old-slug redirect, so renaming must never move it. The slug changes only via
    // the explicit Permalink "Edit" control below.
  };

  /**
   * Called by ImageUploader when admin removes an existing image.
   *
   * Design: deferred removal — we DON'T call the API immediately. The key is
   * queued into pendingDeletes and the tile disappears from the form; the PUT
   * then drops it from the stored gallery, and only afterwards does the server
   * clean up the Cloudinary asset that removal orphaned. So:
   *   ✅ No race condition between delete and submit
   *   ✅ Atomic — if submit fails, nothing is deleted
   *   ✅ The asset can never outlive its DB row, or vice versa
   *
   * `key` is the image's public_id, or its URL for a migrated image that never
   * had one — the server matches removals on the same key either way.
   */
  const handleRemoveExisting = (key: string, index: number) => {
    // Remove from UI immediately
    setExistingImages((prev) => prev.filter((_, i) => i !== index));
    // Queue for removal at submit time
    if (key) {
      setPendingDeletes((prev) => [...prev, key]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    
    // Validation
    if (formData.isOfferFeatured && formData.offerStartDate && formData.offerEndDate) {
      const startDate = new Date(formData.offerStartDate);
      const endDate = new Date(formData.offerEndDate);
      
      if (endDate <= startDate) {
        alert('Offer End Date must be after Offer Start Date');
        setSubmitting(false);
        return;
      }
    }

    // Variable products derive price/stock from their models; a single price is
    // not required. Validate that at least one valid model exists.
    const serializedVariants = productType === 'variable' ? serializeVariants(attributeName, variants) : [];
    if (productType === 'variable' && serializedVariants.length === 0) {
      alert('Add at least one model with a name and price for a variable product.');
      setSubmitting(false);
      return;
    }

    const sizeError = firstShippingSizeError(shippingSize);
    if (sizeError) {
      alert(`Parcel size — ${sizeError}`);
      setSubmitting(false);
      return;
    }
    const fitYearError = fitYearInputError(selectedVehicles, fitYears, (id) => {
      const v = vehicles.find((x) => x._id === id);
      return v ? `${v.make} ${v.model}` : 'Vehicle';
    });
    if (fitYearError) {
      alert(`Model years — ${fitYearError}`);
      setSubmitting(false);
      return;
    }
    const listedError = firstListedSizeError(listedSize);
    if (listedError) {
      alert(`Parcel size — ${listedError}`);
      setSubmitting(false);
      return;
    }

    const price = parseFloat(formData.price);
    const stock = formData.stock;
    if (productType === 'simple') {
      if (isNaN(price)) {
        alert('Please enter a valid price');
        setSubmitting(false);
        return;
      }
      if (!['in', 'low', 'out', 'backorder'].includes(stock)) {
        alert('Please select a valid stock status');
        setSubmitting(false);
        return;
      }
      // A sale countdown is only meaningful with a real markdown — mirror the
      // server-side rule so the admin gets an instant message, not a 400.
      if (formData.saleEndsAt) {
        const original = parseFloat(formData.originalPrice);
        if (!(original > price)) {
          alert('Set an Original Price higher than Price to use a sale countdown, or clear the "Sale ends at" field.');
          setSubmitting(false);
          return;
        }
        if (new Date(formData.saleEndsAt).getTime() <= Date.now()) {
          alert('Sale end date must be in the future.');
          setSubmitting(false);
          return;
        }
      }
    }

    try {
      // Build multipart FormData so new image files travel as binary
      const fd = new FormData();

      // ── Scalar fields ──────────────────────────────────────────────────────
      fd.append('name',             formData.name);
      fd.append('description',      formData.description);
      fd.append('shortDescription', formData.shortDescription);
      fd.append('productType',      productType);
      if (productType === 'variable') {
        // NOTE: `variants` is appended LATER, after the model-photo upload — that
        // upload is what fills in each model's `imageKey`, and FormData copies its
        // value at append time, so serialising here would send the pointers as
        // they were BEFORE the upload, i.e. not at all.
      } else {
        fd.append('price',            String(price));
        if (formData.originalPrice) fd.append('originalPrice', formData.originalPrice);
        // Always sent (even empty) so clearing the field ends a sale early.
        // Non-empty → absolute UTC instant; empty → backend clears saleEndsAt.
        fd.append('saleEndsAt', formData.saleEndsAt ? new Date(formData.saleEndsAt).toISOString() : '');
        fd.append('stock',      String(stock));
      }
      if (formData.sku) fd.append('sku', formData.sku);
      fd.append('brand',      formData.brand);
      fd.append('isActive',   String(formData.isActive));
      fd.append('isFeatured', String(formData.isFeatured));
      fd.append('isFastMoving',    String(formData.isFastMoving));
      fd.append('isOfferFeatured', String(formData.isOfferFeatured));
      fd.append('preOrder', JSON.stringify({ enabled: formData.preOrder && onBackorder }));
      fd.append('returnPolicy', JSON.stringify({
        returnable: formData.returnable,
        cancellable: formData.cancellable,
        nonReturnReason: formData.returnable ? null : (formData.nonReturnReason || null),
      }));
      fd.append('shippingSize', JSON.stringify(shippingSizeToPayload(shippingSize)));
      fd.append('listedSize', JSON.stringify(listedSizeToPayload(listedSize)));
      fd.append('shippingClass', shippingClass);
      fd.append('packingFee', packingFee.trim());
      // Absolute UTC instants, like saleEndsAt: the server runs in UTC and would read
      // a bare "10:00" as 10:00 UTC, 5.5 hours late in India.
      if (formData.offerStartDate) fd.append('offerStartDate', new Date(formData.offerStartDate).toISOString());
      if (formData.offerEndDate)   fd.append('offerEndDate',   new Date(formData.offerEndDate).toISOString());

      // Use slug from state (auto-generated from name or manually customized)
      if (slug) {
        fd.append('slug', slug);
        console.log('Using slug:', slug);
      }

      // ── JSON-encoded arrays ────────────────────────────────────────────────
      fd.append('categories',      JSON.stringify(selectedCategories));
      fd.append('tags',            JSON.stringify(tagsInput.split(',').map(t => t.trim()).filter(Boolean)));
      fd.append('compatibleVehicles', JSON.stringify(selectedVehicles));
      fd.append('vehicleFitYears', JSON.stringify(toFitYearPayload(selectedVehicles, fitYears)));
      const validFeatures = features.filter(f => f.trim());
      fd.append('features', JSON.stringify(validFeatures));
      const validWhyChoose = whyChoose.filter(w => w.trim());
      fd.append('whyChoose', JSON.stringify(validWhyChoose));
      const validPackageContents = packageContents.filter(p => p.trim());
      fd.append('packageContents', JSON.stringify(validPackageContents));
      const validSpecs = specifications.filter(s => s?.key?.trim() && s?.value?.trim());
      fd.append('specifications', JSON.stringify(validSpecs));

      // SEO overrides — always sent so cleared fields reset back to defaults;
      // backend trims/strips blanks.
      fd.append('seo', JSON.stringify(seo));

      // ── Existing images (keep them as-is, append mode) ────────────────────
      // replaceMode=true → controller deletes old gallery and uses only new uploads
      // replaceMode=false (default) → controller appends new files to existing gallery
      fd.append('replaceImages', String(replaceMode));

      // ── Deferred deletes ──────────────────────────────────────
      // Images the admin removed from UI are sent here so the BACKEND deletes
      // them from Cloudinary AFTER the DB save succeeds.
      // This way:
      //   ✅ If PUT fails   → images are never deleted (DB + Cloudinary stay in sync)
      //   ✅ If DELETE fails → backend logs [CLEANUP_REQUIRED] for later retry
      //   ✅ No orphan risk from in-flight frontend fetch racing the submit
      if (pendingDeletes.length > 0) {
        fd.append('deletePublicIds', JSON.stringify(pendingDeletes));
      }

      // ── New images ─────────────────────────────────────────────────────────
      // Upload straight to Cloudinary (bypasses the ~4.5 MB proxy limit), then
      // send only the refs as JSON so the update request stays tiny.
      //
      // Uploading BEFORE the PUT is what makes sequencing work across saved and
      // pending images alike: once every tile has a real public_id we can send
      // one flat order covering the whole gallery, instead of new images being
      // stuck at the end until a second save.
      /*
        ── Model photos ────────────────────────────────────────────────────────
        Uploaded HERE, not when the admin picked the file, so abandoning the edit
        leaves nothing in storage. They are flagged `variantOwned` so the server
        can reclaim them once no model points at them, and they are deliberately
        left OUT of `imageOrder` below — the backend appends anything the order
        omits, which puts them at the end and leaves the existing gallery
        sequence (and the PDP hero image) exactly as it was.
      */
      const pendingPhotos = variants
        .map((v, i) => ({ i, file: v.pendingFile }))
        .filter((x): x is { i: number; file: File } => Boolean(x.file));

      const variantRefs: { url: string; public_id: string; variantOwned: true }[] = [];
      if (pendingPhotos.length) {
        const refs = await uploadImagesToCloudinary(
          pendingPhotos.map((x) => x.file),
          'products',
          productId,
        );
        refs.forEach((ref, k) => {
          const target = pendingPhotos[k];
          if (!target) return;
          variantRefs.push({ ...ref, variantOwned: true });
          // Point the model at what actually persisted, by the id the server knows.
          serializedVariants[target.i] = { ...serializedVariants[target.i], imageKey: ref.public_id };
        });
      }

      const newItems = gallery.filter((i) => i.kind === 'new');
      const keyToPublicId = new Map<string, string>();
      const galleryRefs: { url: string; public_id: string }[] = [];
      if (newItems.length) {
        // Group new assets under autobacs/products/<id> for the edited product.
        // Refs come back in the order the files were passed, which is gallery
        // order — so ref[i] belongs to newItems[i].
        const refs = await uploadImagesToCloudinary(
          newItems.map((i) => i.file!),
          'products',
          productId,
        );
        refs.forEach((ref, i) => {
          if (newItems[i]) keyToPublicId.set(newItems[i].key, ref.public_id);
        });
        galleryRefs.push(...refs);
      }

      // One combined payload: the server caps NEW images per save and now REFUSES
      // an over-cap batch rather than trimming it, so both sets must be counted
      // together or the refusal would fire on the wrong number.
      if (galleryRefs.length || variantRefs.length) {
        fd.append('uploadedImages', JSON.stringify([...galleryRefs, ...variantRefs]));
      }
      if (keptImageKeys.length) {
        fd.append('adoptImages', JSON.stringify(keptImageKeys));
      }

      // Appended now that every model photo has a real public_id (see the note
      // where productType is set).
      if (productType === 'variable') {
        fd.append('variants', JSON.stringify(serializedVariants));
      }

      // ── Sequence + primary ────────────────────────────────────────────────
      // Local tile keys are swapped for the Cloudinary public_ids the server
      // knows about; anything still unresolved (an upload that returned no id)
      // is dropped rather than sent as a key the server would ignore anyway.
      if (gallery.length) {
        const resolveKey = (item: GalleryItem) =>
          item.kind === 'new' ? keyToPublicId.get(item.key) : item.key;

        const imageOrder = gallery.map(resolveKey).filter(Boolean) as string[];
        fd.append('imageOrder', JSON.stringify(imageOrder));

        const primaryItem = gallery.find((i) => i.key === primaryKey) ?? gallery[0];
        const resolvedPrimary = primaryItem ? resolveKey(primaryItem) : undefined;
        if (resolvedPrimary) fd.append('primaryImage', resolvedPrimary);
      }

      // ── Send ──────────────────────────────────────────────────────────────
      // Use the relative /api/v1 path so the request goes through the Next.js
      // rewrite proxy → avoids CORS and works in all environments.
      // apiClient cannot be used here because it JSON.stringify()s the body,
      // which would corrupt the multipart FormData stream.
      const csrfToken = document.cookie
        .split('; ')
        .find((c) => c.startsWith('XSRF-TOKEN='))
        ?.split('=')[1] || '';

      // Build headers - only add Authorization if token exists
      // With httpOnly cookies, the browser automatically sends cookies
      // when credentials: 'include' is set
      const headers: Record<string, string> = {
        'X-XSRF-TOKEN': csrfToken,
      };

      // Auth rides httpOnly cookies via credentials:'include'; optional bearer from
      // apiClient. No localStorage token — never store a JWT there (FE-2, XSS-stealable).
      const authToken = apiClient.getAuthToken();
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }

      const res = await fetch(
        `/api/v1/products/${productId}`,
        {
          method: 'PUT',
          headers,
          credentials: 'include',
          body: fd,
        }
      );

      console.log('Response status:', res.status);
      console.log('Response headers:', Object.fromEntries(res.headers.entries()));
      
      const data = await parseApiResponse(res);
      console.log('Update response:', res.status, data);

      if (!res.ok) {
        console.error('Update failed:', res.status, data);
        throw new Error(errorMessage(res, data, 'Failed to update product'));
      }

      // Edits to the featured flag / name / price / image should reflect on the
      // homepage's featured shelf right away.
      revalidateHome('home:products');
      // Invalidate the admin product-list cache (all pages/filters) so edits are
      // reflected the moment we navigate back, instead of after staleTime.
      queryClient.invalidateQueries({ queryKey: adminKeys.resource('products') });
      // Switched off: save where its old link goes. The product itself is already
      // saved, so a failure here is reported, not fatal.
      if (!formData.isActive && oldLinkDirty) {
        try {
          await apiClient.put(`/products/${productId}/redirect`, { redirectTo: oldLinkTarget });
        } catch (redirectErr: any) {
          alert(`Product saved, but the old-link choice was not: ${redirectErr?.message || 'please try again'}`);
        }
      }
      alert('Product updated successfully');
      router.push(returnTo);
    } catch (err: any) {
      alert(err.message || 'Failed to update product');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8">
        <div className="flex items-center gap-4 mb-8">
          <button 
            onClick={() => router.back()}
            className="p-2 rounded-lg hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-3xl font-bold">Edit Product</h1>
        </div>
        
        <div className="bg-white rounded-lg shadow p-6">
          <div className="animate-pulse space-y-4">
            <div className="h-4 bg-gray-200 rounded w-1/4"></div>
            <div className="h-10 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded w-1/4 mt-6"></div>
            <div className="h-20 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded w-1/4 mt-6"></div>
            <div className="grid grid-cols-2 gap-4">
              <div className="h-10 bg-gray-200 rounded"></div>
              <div className="h-10 bg-gray-200 rounded"></div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8">
      <div className="flex items-center gap-4 mb-8">
        <button 
          onClick={() => router.back()}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-3xl font-bold">Edit Product <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded ml-2">New</span></h1>
      </div>
      
      <div className="flex flex-col gap-6 items-start lg:flex-row">
      <form onSubmit={handleSubmit} className="w-full min-w-0 bg-white rounded-lg shadow p-6 lg:w-auto lg:flex-1">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Product Information */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-4">Product Information</h2>
            
            <div className="mb-4">
              <label htmlFor="name" className="block text-sm font-medium text-gray-700 mb-1">
                Product Name *
              </label>
              <input
                id="name"
                type="text"
                name="name"
                value={formData.name}
                onChange={handleInputChange}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              {/* Permalink bar */}
              <div className="mt-2 flex items-center flex-wrap gap-1 text-sm text-gray-600">
                <span className="font-medium text-gray-500">Permalink:</span>
                {isEditingSlug ? (
                  <>
                    <span className="text-gray-400">
                      {typeof window !== 'undefined' ? window.location.origin : ''}/products/
                    </span>
                    <input
                      type="text"
                      value={editingSlugValue}
                      onChange={(e) => setEditingSlugValue(e.target.value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''))}
                      className="px-2 py-0.5 border border-blue-400 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 min-w-50"
                      autoFocus
                    />
                    <button
                      type="button"
                      disabled={!editingSlugValue}
                      onClick={() => {
                        setSlug(editingSlugValue);
                        setSlugCustomized(true);
                        setIsEditingSlug(false);
                      }}
                      className="px-2 py-0.5 bg-blue-600 text-white rounded text-xs hover:bg-blue-700 disabled:opacity-50"
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingSlug(false)}
                      className="px-2 py-0.5 border border-gray-300 text-gray-600 rounded text-xs hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <p className="w-full text-xs text-amber-700">
                      Changing the URL breaks links already shared (ads, WhatsApp, Google). The old link will show &quot;Page Not Found&quot;.
                    </p>
                  </>
                ) : (
                  <>
                    <a
                      href={`/products/${slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline break-all"
                    >
                      {typeof window !== 'undefined' ? window.location.origin : ''}/products/{slug}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSlugValue(slug);
                        setIsEditingSlug(true);
                      }}
                      className="px-2 py-0.5 border border-gray-300 text-gray-600 rounded text-xs hover:bg-gray-50"
                    >
                      Edit
                    </button>
                    {slugCustomized && (
                      <span className="text-xs text-amber-600">(customized)</span>
                    )}
                  </>
                )}
              </div>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Short Description
              </label>
              <input
                type="text"
                name="shortDescription"
                value={formData.shortDescription}
                onChange={handleInputChange}
                maxLength={200}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                {formData.shortDescription.length}/200 characters
              </p>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Description *
              </label>
              <RichTextEditor
                variant="light"
                value={formData.description}
                onChange={(html) => setFormData((prev) => ({ ...prev, description: html }))}
                placeholder="Enter product description…"
                minHeight="220px"
              />
            </div>
          </div>
          
          {/* Pricing & Inventory */}
          <div>
            <h2 className="text-xl font-semibold mb-4">Pricing & Inventory</h2>

            {/* Product type: simple (one price) vs variable (per-model prices). */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Product type</label>
              <div className="flex gap-2">
                {(['simple', 'variable'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setProductType(t)}
                    className={`px-4 py-2 rounded-lg text-sm border ${productType === t ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-700 border-gray-300 hover:border-indigo-400'}`}
                  >
                    {t === 'simple' ? 'Simple' : 'Variable (models)'}
                  </button>
                ))}
              </div>
              {productType === 'variable' && (
                <p className="mt-1 text-xs text-amber-600">
                  Switching to Simple discards the models. Existing model rows keep their identity on save.
                </p>
              )}
            </div>

            {productType === 'simple' ? (
            <>
            <div className="mb-4">
              <label htmlFor="price" className="block text-sm font-medium text-gray-700 mb-1">
                Price (₹) *
              </label>
              <input
                id="price"
                type="number"
                name="price"
                value={formData.price}
                onChange={handleInputChange}
                required
                min="0"
                step="0.01"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Original Price (₹)
              </label>
              <input
                type="number"
                name="originalPrice"
                value={formData.originalPrice}
                onChange={handleInputChange}
                min="0"
                step="0.01"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="mt-1 text-xs text-gray-500">
                Set higher than Price to run a sale (shown slashed). Leave blank for no sale.
              </p>
            </div>

            {/* Sale countdown — clearing this field ends the sale immediately. */}
            <div className="mb-4">
              <label htmlFor="saleEndsAt" className="block text-sm font-medium text-gray-700 mb-1">
                Sale ends at (optional)
              </label>
              <DateTimeField
                id="saleEndsAt"
                name="saleEndsAt"
                value={formData.saleEndsAt}
                onChange={(v) => setFormData((prev) => ({ ...prev, saleEndsAt: v }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="mt-1 text-xs text-gray-500">
                Live countdown on the product page. When it ends, the sale price is removed and
                the Original Price becomes live. Requires an Original Price higher than Price.
                Clear this field to end the sale now.
              </p>
            </div>

            <div className="mb-4">
              <label htmlFor="stock" className="block text-sm font-medium text-gray-700 mb-1">
                Stock Status *
              </label>
              <select
                id="stock"
                name="stock"
                value={formData.stock}
                onChange={handleInputChange}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="in">In Stock</option>
                <option value="low">Low Stock</option>
                <option value="out">Out of Stock</option>
                <option value="backorder">On Backorder</option>
              </select>
            </div>
            </>
            ) : (
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Models *</label>
              <VariantsEditor
                gallery={existingImages.map((img) => ({
                  key: existingImageKey(img),
                  url: img.url,
                  alt: img.alt,
                  isPrimary: img.isPrimary,
                }))}
                keptKeys={keptImageKeys}
                onKeepImage={(key) => setKeptImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]))}
                attributeName={attributeName}
                onAttributeNameChange={setAttributeName}
                variants={variants}
                onChange={setVariants}
              />
            </div>
            )}

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                SKU
              </label>
              <input
                type="text"
                name="sku"
                value={formData.sku}
                onChange={handleInputChange}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
          
          {/* Organization */}
          <div>
            <h2 className="text-xl font-semibold mb-4">Organization</h2>
            
            <div className="mb-4">
              <CategoryMultiSelect
                categories={categories}
                selected={selectedCategories}
                onChange={setSelectedCategories}
                loading={categories.length === 0}
              />
            </div>

            <div className="mb-4 p-3 bg-gray-50 rounded-md border border-gray-200">
              <label htmlFor="tags" className="block text-sm font-medium text-gray-700 mb-1">
                Tags
              </label>
              <textarea
                id="tags"
                rows={3}
                placeholder="Paste tags here (comma separated), e.g., tag1, tag2, tag3"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 bg-white"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
              />
              <p className="text-xs text-gray-500 mt-1">
                Copy and paste tags from WordPress or enter manually separated by commas.
              </p>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Brand
              </label>
              <select
                name="brand"
                value={formData.brand}
                onChange={handleInputChange}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">— Select a brand —</option>
                {/* Preserve a legacy brand value that isn't in the Brand list yet */}
                {formData.brand && !brands.some(b => b.name === formData.brand) && (
                  <option value={formData.brand}>{formData.brand} (unlisted)</option>
                )}
                {brands.map((b) => (
                  <option key={b._id} value={b.name}>{b.name}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-500">
                Brands are managed in <Link href={`${panelBase}/brands`} className="text-blue-600 hover:underline">Admin → Brands</Link>.
              </p>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Status
              </label>
              <div className="flex items-center">
                <input
                  id="isActive"
                  type="checkbox"
                  name="isActive"
                  checked={formData.isActive}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="isActive" className="ml-2 text-sm text-gray-700">Active</label>
              </div>
              {!formData.isActive && (
                <div className="mt-3 rounded border border-amber-200 bg-amber-50 p-3">
                  <OldLinkTarget
                    value={oldLinkTarget}
                    onChange={(next) => { setOldLinkTarget(next); setOldLinkDirty(true); }}
                    defaultLabel="Nowhere (shows “page not found” while it is off)"
                    excludeSlug={product?.slug}
                  />
                </div>
              )}
            </div>

            {/* Parcel size — what the courier charges on (Shiprocket booking) */}
            <ShippingSizeFields
              value={shippingSize}
              onChange={setShippingSize}
              listed={listedSize}
              onListedChange={setListedSize}
              shippingClass={shippingClass}
              onShippingClassChange={setShippingClass}
            />

            {/* Packing fee override — replaces the size-class packing rate for big items
                whose real crate costs more (e.g. a Profender suspension kit). */}
            <div className="mb-4">
              <label htmlFor="packingFee" className="block text-sm font-medium text-gray-700 mb-1">
                Packing fee for this product (₹ per unit)
              </label>
              <input
                id="packingFee"
                type="number"
                inputMode="decimal"
                min={0}
                max={100000}
                step="0.01"
                value={packingFee}
                onChange={(e) => setPackingFee(e.target.value)}
                placeholder="Blank = size-class rate"
                className="w-48 px-3 py-2 border border-gray-300 rounded-md text-sm"
              />
              <p className="mt-1 text-xs text-gray-500">
                Leave blank to use the packing rate for its size on the Delivery fees page.
              </p>
            </div>

            {/* Return / cancellation policy (per the signed Roavion policy) */}
            <div className="mb-4 border-t border-gray-200 pt-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Returns &amp; cancellation</label>
              <div className="flex items-center mb-2">
                <input
                  id="returnable"
                  type="checkbox"
                  name="returnable"
                  checked={formData.returnable}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="returnable" className="ml-2 text-sm text-gray-700">Returnable (within the 4-day window)</label>
              </div>
              <div className="flex items-center mb-2">
                <input
                  id="cancellable"
                  type="checkbox"
                  name="cancellable"
                  checked={formData.cancellable}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="cancellable" className="ml-2 text-sm text-gray-700">Cancellable before dispatch (uncheck for custom builds / installation — advance forfeited)</label>
              </div>
              {!formData.returnable && (
                <div className="mt-2">
                  <label htmlFor="nonReturnReason" className="block text-xs text-gray-500 mb-1">Why is it non-returnable?</label>
                  <select
                    id="nonReturnReason"
                    name="nonReturnReason"
                    value={formData.nonReturnReason}
                    onChange={handleInputChange}
                    className="border border-gray-300 rounded px-3 py-2 text-sm"
                  >
                    <option value="">Select a reason…</option>
                    <option value="electrical">Electrical / electronic</option>
                    <option value="custom">Custom / made-to-order</option>
                    <option value="imported">Imported / special-order</option>
                    <option value="installed">Installed / fitted</option>
                  </select>
                </div>
              )}
            </div>

            <PreOrderField checked={formData.preOrder} onBackorder={onBackorder} onChange={(preOrder) => setFormData((prev) => ({ ...prev, preOrder }))} />

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Featured Product
              </label>
              <div className="flex items-center">
                <input
                  id="isFeatured"
                  type="checkbox"
                  name="isFeatured"
                  checked={formData.isFeatured}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="isFeatured" className="ml-2 text-sm text-gray-700">Mark as featured</label>
              </div>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Fast Moving
              </label>
              <div className="flex items-center">
                <input
                  id="isFastMoving"
                  type="checkbox"
                  name="isFastMoving"
                  checked={formData.isFastMoving}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="isFastMoving" className="ml-2 text-sm text-gray-700">Mark as fast moving</label>
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Show on Offers Page
              </label>
              <div className="flex items-center">
                <input
                  id="isOfferFeatured"
                  type="checkbox"
                  name="isOfferFeatured"
                  checked={formData.isOfferFeatured}
                  onChange={handleInputChange}
                  className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <label htmlFor="isOfferFeatured" className="ml-2 text-sm text-gray-700">Feature on offers page</label>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                If original price is higher than current price, discount will be shown automatically.
              </p>

              {formData.isOfferFeatured && (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="offerStartDate" className="block text-sm font-medium text-gray-700 mb-1">
                      Offer Start Date
                    </label>
                    <DateTimeField
                      id="offerStartDate"
                      name="offerStartDate"
                      value={formData.offerStartDate || ''}
                      onChange={(v) => setFormData((prev) => ({ ...prev, offerStartDate: v }))}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="offerEndDate" className="block text-sm font-medium text-gray-700 mb-1">
                      Offer End Date
                    </label>
                    <DateTimeField
                      id="offerEndDate"
                      name="offerEndDate"
                      value={formData.offerEndDate || ''}
                      onChange={(v) => setFormData((prev) => ({ ...prev, offerEndDate: v }))}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
          
          {/* Compatible Vehicles */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-4">
              Compatible Vehicles
              {selectedVehicles.length > 0 && (
                <span className="ml-2 text-sm font-normal text-gray-500">({selectedVehicles.length} selected)</span>
              )}
            </h2>
            {vehicles.length === 0 ? (
              <p className="text-gray-500">No vehicles available. Create vehicles first.</p>
            ) : (
              <>
                {vehiclesTruncated && (
                  <p className="mb-2 text-sm text-amber-700">
                    Showing a partial vehicle list — some vehicles are not selectable here.
                  </p>
                )}
                <input
                  type="text"
                  placeholder="Search make or model…"
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                  className="w-full mb-2 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <div className="border border-gray-300 rounded-md p-4 max-h-60 overflow-y-auto">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {vehicles
                    // Hide deactivated vehicles UNLESS this product already
                    // carries one: dropping them outright would leave the
                    // product holding a fitment with no visible checkbox — the
                    // ref survives every save with nobody able to see or remove it.
                    .filter(v => v.isActive !== false || selectedVehicles.includes(v._id))
                    .filter(v => {
                      const q = vehicleSearch.trim().toLowerCase();
                      if (!q) return true;
                      return `${v.make} ${v.model}`.toLowerCase().includes(q);
                    })
                    .map(vehicle => (
                    <div key={vehicle._id} className="flex items-center">
                      <input
                        type="checkbox"
                        id={`vehicle-${vehicle._id}`}
                        checked={selectedVehicles.includes(vehicle._id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedVehicles([...selectedVehicles, vehicle._id]);
                          } else {
                            setSelectedVehicles(selectedVehicles.filter(id => id !== vehicle._id));
                          }
                        }}
                        className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                      />
                      <label htmlFor={`vehicle-${vehicle._id}`} className="ml-2 text-sm text-gray-700">
                        {vehicle.make} {vehicle.model}
                      </label>
                    </div>
                  ))}
                </div>
                </div>
                <VehicleFitYearsEditor
                  selected={selectedVehicles}
                  vehicles={vehicles}
                  value={fitYears}
                  onChange={setFitYears}
                />
              </>
              )}
          </div>

          {/* Technical Specifications (key / value) */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-4">Technical Specifications</h2>
            <div className="space-y-3">
              {specifications.map((spec, index) => (
                <div key={index} className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <input
                    type="text"
                    value={spec.key}
                    onChange={(e) => {
                      const next = [...specifications];
                      next[index] = { ...next[index], key: e.target.value };
                      setSpecifications(next);
                    }}
                    className="w-1/3 px-3 py-2 border border-gray-300 rounded-md"
                    placeholder="Name (e.g. Material)"
                  />
                  <input
                    type="text"
                    value={spec.value}
                    onChange={(e) => {
                      const next = [...specifications];
                      next[index] = { ...next[index], value: e.target.value };
                      setSpecifications(next);
                    }}
                    className="min-w-0 flex-1 basis-36 px-3 py-2 border border-gray-300 rounded-md sm:basis-0"
                    placeholder="Value (e.g. Powder-coated steel)"
                  />
                  <button
                    type="button"
                    onClick={() => setSpecifications(specifications.filter((_, i) => i !== index))}
                    className="px-3 py-2 border border-red-300 text-red-600 rounded-md hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setSpecifications([...specifications, { key: '', value: '' }])}
                className="px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Add Specification
              </button>
            </div>
          </div>

          {/* Features */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-1">Key Features</h2>
            <p className="text-sm text-gray-500 mb-4">
              One feature per box. Format: <strong>Title – description</strong> — the text before the dash shows as a bold title. (Plain text, no HTML.)
            </p>
            <div className="space-y-4">
              {features.map((feature, index) => (
                <div key={index} className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <input
                    type="text"
                    value={feature}
                    onChange={(e) => {
                      const newFeatures = [...features];
                      newFeatures[index] = e.target.value;
                      setFeatures(newFeatures);
                    }}
                    className="min-w-0 flex-1 basis-36 px-3 py-2 border border-gray-300 rounded-md sm:basis-0"
                    placeholder="e.g. Advanced Foam Cell Technology – Reduces shock fade on long off-road runs"
                  />
                  <button
                    type="button"
                    onClick={() => setFeatures(features.filter((_, i) => i !== index))}
                    className="px-3 py-2 border border-red-300 text-red-600 rounded-md hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setFeatures([...features, ''])}
                className="px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Add Feature
              </button>
            </div>
          </div>

          {/* Why Choose */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-1">Why Choose</h2>
            <p className="text-sm text-gray-500 mb-4">
              One reason per box. Format: <strong>Title – description</strong> — the text before the dash shows as a bold title. (Plain text, no HTML.)
            </p>
            <div className="space-y-4">
              {whyChoose.map((item, index) => (
                <div key={index} className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <input
                    type="text"
                    value={item}
                    onChange={(e) => {
                      const next = [...whyChoose];
                      next[index] = e.target.value;
                      setWhyChoose(next);
                    }}
                    className="min-w-0 flex-1 basis-36 px-3 py-2 border border-gray-300 rounded-md sm:basis-0"
                    placeholder="e.g. Built for Adventure – Handles demanding off-road while staying road-comfortable"
                  />
                  <button
                    type="button"
                    onClick={() => setWhyChoose(whyChoose.filter((_, i) => i !== index))}
                    className="px-3 py-2 border border-red-300 text-red-600 rounded-md hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setWhyChoose([...whyChoose, ''])}
                className="px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Add Reason
              </button>
            </div>
          </div>

          {/* Package Includes */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-1">Package Includes</h2>
            <p className="text-sm text-gray-500 mb-4">
              What&apos;s in the box — <strong>one item per box</strong> (a pointer, not a sentence). Shows as a bulleted list on the product page.
            </p>
            <div className="space-y-4">
              {packageContents.map((item, index) => (
                <div key={index} className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <input
                    type="text"
                    value={item}
                    onChange={(e) => {
                      const next = [...packageContents];
                      next[index] = e.target.value;
                      setPackageContents(next);
                    }}
                    className="min-w-0 flex-1 basis-36 px-3 py-2 border border-gray-300 rounded-md sm:basis-0"
                    placeholder="e.g. 1 × Front Bumper Assembly"
                  />
                  <button
                    type="button"
                    onClick={() => setPackageContents(packageContents.filter((_, i) => i !== index))}
                    className="px-3 py-2 border border-red-300 text-red-600 rounded-md hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setPackageContents([...packageContents, ''])}
                className="px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Add Item
              </button>
            </div>
          </div>

          {/* Images */}
          <div className="md:col-span-2">
            <h2 className="text-xl font-semibold mb-4">Product Images</h2>

            {/* Replace mode toggle */}
            <div className="mb-3 flex items-center gap-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
              <input
                id="replaceMode"
                type="checkbox"
                checked={replaceMode}
                onChange={(e) => setReplaceMode(e.target.checked)}
                className="h-4 w-4 text-amber-600 border-gray-300 rounded"
              />
              <label htmlFor="replaceMode" className="text-sm text-amber-800 font-medium cursor-pointer">
                Replace entire gallery
                <span className="ml-1 font-normal text-amber-600">
                  — all existing images will be removed and replaced by new uploads
                </span>
              </label>
            </div>

            <ImageUploader
              value={replaceMode ? NO_IMAGES : existingImages}
              onRemoveExisting={handleRemoveExisting}
              onFilesChange={(files) => setNewImageFiles(files)}
              onGalleryChange={setGallery}
              primaryKey={primaryKey}
              onPrimaryChange={setPrimaryKey}
              maxFiles={8}
              /*
                A variable product's gallery is marketing shots PLUS one photo per
                model, so it legitimately runs past a single 8-file batch. Left at
                the default (= maxFiles) the uploader locks out every product with
                more than 8 images — which after the model-image backfill is 142 of
                them. Still bounded: an unbounded gallery is a PDP payload problem.
              */
              maxTotal={40}
              label=""
              // Images upload straight to Cloudinary, so only per-file 3 MB
              // applies — no combined-request cap.
              maxTotalSizeMB={Infinity}
            />
            <p className="mt-2 text-xs text-gray-500">
              {replaceMode
                ? 'Replace mode: upload new images above — existing gallery will be cleared on save.'
                : 'Removed images are deleted on save. Drag tiles or use ←/→ to set the order that appears on the product page.'}
            </p>
          </div>

          <SeoPanel
            value={seo}
            onChange={setSeo}
            defaults={{
              title: formData.name,
              description: formData.shortDescription,
              url: slug ? `https://autobacsindia.com/products/${slug}` : undefined,
            }}
          />

          <FestivalOfferSettingPanel
            productId={productId}
            setting={festivalOfferSetting}
            variantSettings={festivalOfferVariantSettings}
            // Only SAVED models (they have an id) can carry their own offer.
            models={productType === 'variable'
              ? variants.filter((v) => v._id && v.label.trim()).map((v) => ({ _id: v._id!, label: v.label.trim(), price: Number(v.price) || 0 }))
              : []}
            hasUnsavedModels={productType === 'variable' && variants.some((v) => !v._id && v.label.trim())}
          />

          <TradePricePanel
            productId={productId}
            // Only SAVED models (they have an id) can carry a trade price.
            models={productType === 'variable'
              ? variants.filter((v) => v._id && v.label.trim()).map((v) => ({ _id: v._id!, label: v.label.trim(), price: Number(v.price) || 0 }))
              : []}
            hasModels={productType === 'variable'}
          />
        </div>
        
        <div className="mt-8 flex justify-end gap-4">
          <button
            type="button"
            onClick={() => router.back()}
            className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? 'Updating...' : 'Update Product'}
          </button>
        </div>
      </form>

      {/* Sticky SEO Score sidebar */}
      <aside className="w-full shrink-0 self-start space-y-4 lg:sticky lg:top-6 lg:w-72">
        <SeoScorePanel
          data={{
            name: formData.name,
            description: formData.description,
            shortDescription: formData.shortDescription,
            brand: formData.brand,
            slug,
            existingImages,
            newImageCount: newImageFiles.length,
            selectedCategories,
            tagsInput,
            features,
            whyChoose,
          }}
        />
        {/* SEO work status sits last: the score above is what the SEO team works
            through, and marking it Completed is the final step. */}
        {product && <SeoReviewControl key={product._id} productId={product._id} initial={product.seoReview} />}
        {/* Supplier credit that names this product (credit notes, refunds…), newest first. */}
        <LinkedSupplierCredit productId={productId} />
      </aside>
      </div>
    </div>
  );
}
