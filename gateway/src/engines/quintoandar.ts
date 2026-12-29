/**
 * QuintoAndar real-estate engine.
 *
 * Copied + refactored from actors/quintoandar-brazil/src/main.ts (location
 * resolution + v3/v2 search core, minus the Actor pagination/charge loop).
 * Flow: resolve location slug -> POST v3 search (fallback v2) -> normalize hits.
 */
import { log } from '../logger.js';

export type ListingType = 'rent' | 'sale';
export type BusinessContext = 'RENT' | 'SALE';

interface QuintoAndarLocation {
    type?: string;
    formattedName?: string;
    name?: string;
    city?: string | null;
    state?: string | null;
    neighborhood?: string | null;
    viewport?: { north: number; south: number; east: number; west: number };
    bounds?: { north: number; south: number; east: number; west: number };
    center?: { lat: number; lng: number };
}

interface SearchHitSource {
    id?: number | string;
    type?: string;
    rent?: number;
    rentPrice?: number;
    salePrice?: number;
    iptuPlusCondominium?: number;
    condoIptu?: number;
    totalCost?: number;
    area?: number;
    bedrooms?: number;
    bathrooms?: number;
    parkingSpaces?: number;
    parkingSpots?: number;
    isFurnished?: boolean;
    neighbourhood?: string;
    city?: string;
    address?: string | { address?: string; city?: string };
    regionName?: string;
    coverImage?: string;
    banner?: string;
    imageList?: string[];
    photos?: Array<string | { url?: string }>;
    amenities?: string[];
    installations?: string[];
    forRent?: boolean;
    forSale?: boolean;
}

interface SearchApiResponse {
    search_id?: string;
    hits?: {
        total?: number | { value?: number };
        hits?: Array<{ _id?: string; _source?: SearchHitSource }>;
    };
}

export interface QuintoAndarListing {
    id: string;
    listingType: ListingType;
    propertyType: string | null;
    rentPrice: number | null;
    salePrice: number | null;
    condoIptu: number | null;
    totalCost: number | null;
    area: number | null;
    bedrooms: number | null;
    bathrooms: number | null;
    parkingSpots: number | null;
    isFurnished: boolean;
    neighbourhood: string | null;
    city: string | null;
    address: string | null;
    regionName: string | null;
    photos: string[];
    amenities: string[];
    url: string;
    locationSlug: string;
}

const LOCATION_API_BASE = 'https://apigw.prod.quintoandar.com.br/house-listing-search/v1/search/location/slug';
const SEARCH_V3_URL = 'https://apigw.prod.quintoandar.com.br/house-listing-search/v3/search/list';
const SEARCH_V2_URL = 'https://apigw.prod.quintoandar.com.br/house-listing-search/v2/search/list';
const PHOTO_CDN_BASE = 'https://www.quintoandar.com.br/img/med/';
const MAX_PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 20_000;

const SEARCH_FIELDS = [
    'id', 'coverImage', 'rent', 'totalCost', 'salePrice', 'iptuPlusCondominium', 'area', 'imageList',
    'address', 'regionName', 'city', 'type', 'forRent', 'forSale', 'bedrooms', 'bathrooms',
    'parkingSpaces', 'neighbourhood', 'isFurnished', 'installations', 'amenities',
];

const DEFAULT_HEADERS: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
};

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sanitizeSlug(raw: string): string {
    return raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\/(www\.)?quintoandar\.com\.br\/(alugar|comprar)\/imovel\//, '')
        .replace(/^\/+|\/+$/g, '')
        .split('/')[0];
}

function toNumberOrNull(val: unknown): number | null {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
        const parsed = Number(val);
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

function normalizePhotoUrl(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    return `${PHOTO_CDN_BASE}${trimmed.replace(/^\/+/, '')}`;
}

function normalizeListing(
    source: SearchHitSource,
    fallbackId: string | undefined,
    listingType: ListingType,
    locationSlug: string,
): QuintoAndarListing | null {
    const idRaw = source.id ?? fallbackId;
    if (idRaw === undefined || idRaw === null || String(idRaw).trim() === '') return null;
    const id = String(idRaw).trim();

    const rentPriceRaw = toNumberOrNull(source.rent ?? source.rentPrice);
    const salePriceRaw = toNumberOrNull(source.salePrice);
    const condoIptuRaw = toNumberOrNull(source.iptuPlusCondominium ?? source.condoIptu);
    const totalCostRaw = toNumberOrNull(source.totalCost);

    const rentPrice = rentPriceRaw !== null && rentPriceRaw > 0 ? rentPriceRaw : null;
    const salePrice = salePriceRaw !== null && salePriceRaw > 0 ? salePriceRaw : null;
    const condoIptu = condoIptuRaw !== null && condoIptuRaw >= 0 ? condoIptuRaw : null;
    const totalCost = totalCostRaw !== null && totalCostRaw > 0 ? totalCostRaw : null;

    let address: string | null = null;
    let city: string | null = source.city ?? null;
    if (typeof source.address === 'string') {
        address = source.address.trim() || null;
    } else if (source.address && typeof source.address === 'object') {
        address = source.address.address?.trim() || null;
        if (!city && source.address.city) city = source.address.city.trim() || null;
    }

    const rawPhotos: string[] = [];
    if (Array.isArray(source.imageList) && source.imageList.length > 0) {
        for (const img of source.imageList) if (typeof img === 'string' && img.trim()) rawPhotos.push(img);
    } else if (Array.isArray(source.photos) && source.photos.length > 0) {
        for (const item of source.photos) {
            if (typeof item === 'string' && item.trim()) rawPhotos.push(item);
            else if (item && typeof item === 'object' && typeof item.url === 'string' && item.url.trim()) rawPhotos.push(item.url);
        }
    } else if (typeof source.coverImage === 'string' && source.coverImage.trim()) {
        rawPhotos.push(source.coverImage);
    } else if (typeof source.banner === 'string' && source.banner.trim()) {
        rawPhotos.push(source.banner);
    }
    const photos = [...new Set(rawPhotos.map(normalizePhotoUrl))];

    const amenitiesSet = new Set<string>();
    if (Array.isArray(source.amenities)) for (const a of source.amenities) if (typeof a === 'string' && a.trim()) amenitiesSet.add(a.trim());
    if (Array.isArray(source.installations)) for (const inst of source.installations) if (typeof inst === 'string' && inst.trim()) amenitiesSet.add(inst.trim());

    const pathSegment = listingType === 'sale' ? 'comprar' : 'alugar';

    return {
        id,
        listingType,
        propertyType: source.type?.trim() || null,
        rentPrice,
        salePrice,
        condoIptu,
        totalCost,
        area: toNumberOrNull(source.area),
        bedrooms: toNumberOrNull(source.bedrooms),
        bathrooms: toNumberOrNull(source.bathrooms),
        parkingSpots: toNumberOrNull(source.parkingSpaces ?? source.parkingSpots),
        isFurnished: Boolean(source.isFurnished),
        neighbourhood: source.neighbourhood?.trim() || null,
        city: city?.trim() || null,
        address,
        regionName: source.regionName?.trim() || null,
        photos,
        amenities: [...amenitiesSet],
        url: `https://www.quintoandar.com.br/imovel/${id}/${pathSegment}`,
        locationSlug,
    };
}

async function fetchWithRetry(url: string, init: RequestInit, maxAttempts = 3): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
            if (response.status === 429 || response.status >= 500) {
                const bodyPreview = await response.text().catch(() => '');
                throw new Error(`HTTP ${response.status} from ${url}: ${bodyPreview.slice(0, 200)}`);
            }
            return response;
        } catch (err) {
            lastError = err;
            if (attempt < maxAttempts) {
                const backoff = 500 * Math.pow(2, attempt - 1);
                log.warning(`QuintoAndar request failed (attempt ${attempt}/${maxAttempts}), retrying in ${backoff}ms`, {
                    url,
                    error: err instanceof Error ? err.message : String(err),
                });
                await sleep(backoff);
            }
        }
    }
    throw lastError;
}

async function resolveLocation(slug: string): Promise<QuintoAndarLocation | null> {
    const url = `${LOCATION_API_BASE}/${encodeURIComponent(slug)}?country=BR`;
    const res = await fetchWithRetry(url, { method: 'GET', headers: { ...DEFAULT_HEADERS, Accept: 'application/json' } });
    if (!res.ok) {
        log.warning(`Location API returned HTTP ${res.status} for slug "${slug}"`);
        return null;
    }
    const json = (await res.json()) as QuintoAndarLocation;
    if (!json.center && !json.viewport && !json.bounds) return null;
    return json;
}

function buildSearchPayload(params: {
    slug: string;
    location: QuintoAndarLocation;
    listingType: ListingType;
    offset: number;
    pageSize: number;
}) {
    const { slug, location, listingType, offset, pageSize } = params;
    const businessContext = listingType === 'sale' ? 'SALE' : 'RENT';
    const box = location.viewport ?? location.bounds;

    return {
        context: { mapShowing: true, listShowing: true, numPhotos: 12, isSSR: false },
        filters: {
            businessContext,
            location: {
                coordinate: location.center ? { lat: location.center.lat, lng: location.center.lng } : undefined,
                viewport: box ? { east: box.east, north: box.north, south: box.south, west: box.west } : undefined,
                neighborhoods: location.neighborhood ? [location.neighborhood] : [],
                city: location.city || undefined,
                countryCode: 'BR',
                address: location.formattedName || location.name || undefined,
            },
            priceRange: [],
            specialConditions: [],
            excludedSpecialConditions: [],
            houseSpecs: {
                area: { range: {} },
                houseTypes: [],
                amenities: [],
                installations: [],
                bathrooms: { range: {} },
                bedrooms: { range: {} },
                parkingSpace: { range: {} },
                suites: { range: {} },
            },
            availability: 'ANY',
            occupancy: 'ANY',
            partnerIds: [],
            categories: [],
            origin: 'HYBRID',
        },
        sorting: { criteria: 'RELEVANCE', order: 'DESC' },
        pagination: { pageSize, offset },
        slug,
        fields: SEARCH_FIELDS,
    };
}

async function fetchSearchPage(payload: Record<string, unknown>): Promise<SearchApiResponse> {
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
        ...DEFAULT_HEADERS,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: 'https://www.quintoandar.com.br',
        Referer: 'https://www.quintoandar.com.br/',
    };

    try {
        const res = await fetchWithRetry(SEARCH_V3_URL, { method: 'POST', headers, body });
        if (res.ok) return (await res.json()) as SearchApiResponse;
        log.warning(`Search API v3 returned HTTP ${res.status}, falling back to v2`);
    } catch (err) {
        log.warning('Search API v3 failed, falling back to v2', { error: err instanceof Error ? err.message : String(err) });
    }

    const resV2 = await fetchWithRetry(SEARCH_V2_URL, { method: 'POST', headers, body });
    if (!resV2.ok) throw new Error(`Search API v2 failed with HTTP ${resV2.status}`);
    return (await resV2.json()) as SearchApiResponse;
}

export interface QuintoAndarSearchParams {
    location?: string;
    businessContext?: string;
    pageSize?: number;
    offset?: number;
}

export interface QuintoAndarSearchResult {
    locationSlug: string;
    businessContext: BusinessContext;
    listingType: ListingType;
    pageSize: number;
    offset: number;
    total: number;
    count: number;
    listings: QuintoAndarListing[];
}

export async function searchQuintoAndar(params: QuintoAndarSearchParams): Promise<QuintoAndarSearchResult> {
    const slug = sanitizeSlug(params.location ?? 'sao-paulo-sp-brasil') || 'sao-paulo-sp-brasil';
    const businessContext: BusinessContext = (params.businessContext ?? 'RENT').toUpperCase() === 'SALE' ? 'SALE' : 'RENT';
    const listingType: ListingType = businessContext === 'SALE' ? 'sale' : 'rent';
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(params.pageSize ?? 20)));
    const offset = Math.max(0, Math.floor(params.offset ?? 0));

    const location = await resolveLocation(slug);
    if (!location) throw new Error(`Could not resolve QuintoAndar location for slug "${slug}"`);

    const payload = buildSearchPayload({ slug, location, listingType, offset, pageSize });
    const data = await fetchSearchPage(payload);

    const totalRaw = data.hits?.total;
    const total = typeof totalRaw === 'number'
        ? totalRaw
        : (totalRaw && typeof totalRaw === 'object' && typeof totalRaw.value === 'number' ? totalRaw.value : 0);

    const seen = new Set<string>();
    const listings: QuintoAndarListing[] = [];
    for (const hit of data.hits?.hits ?? []) {
        if (!hit._source) continue;
        const listing = normalizeListing(hit._source, hit._id, listingType, slug);
        if (!listing || seen.has(listing.id)) continue;
        seen.add(listing.id);
        listings.push(listing);
    }

    return {
        locationSlug: slug,
        businessContext,
        listingType,
        pageSize,
        offset,
        total,
        count: listings.length,
        listings,
    };
}
