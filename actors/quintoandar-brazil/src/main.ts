import { Actor, log } from 'apify';

type ListingType = 'rent' | 'sale';

interface ActorInput {
    listingType?: ListingType;
    locations?: string[];
    maxListingsPerLocation?: number;
    minPrice?: number;
    maxPrice?: number;
    minBedrooms?: number;
    furnishedOnly?: boolean;
}

interface QuintoAndarLocation {
    type?: string;
    formattedName?: string;
    name?: string;
    city?: string | null;
    state?: string | null;
    neighborhood?: string | null;
    viewport?: {
        north: number;
        south: number;
        east: number;
        west: number;
    };
    bounds?: {
        north: number;
        south: number;
        east: number;
        west: number;
    };
    center?: {
        lat: number;
        lng: number;
    };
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
        hits?: Array<{
            _id?: string;
            _source?: SearchHitSource;
        }>;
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
const PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 20_000;
const PAGE_DELAY_MS = 150;

const SEARCH_FIELDS = [
    'id',
    'coverImage',
    'rent',
    'totalCost',
    'salePrice',
    'iptuPlusCondominium',
    'area',
    'imageList',
    'address',
    'regionName',
    'city',
    'type',
    'forRent',
    'forSale',
    'bedrooms',
    'bathrooms',
    'parkingSpaces',
    'neighbourhood',
    'isFurnished',
    'installations',
    'amenities',
];

const DEFAULT_HEADERS: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
};

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeSlug(raw: string): string {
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
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return trimmed;
    }
    return `${PHOTO_CDN_BASE}${trimmed.replace(/^\/+/, '')}`;
}

function normalizeListing(
    source: SearchHitSource,
    fallbackId: string | undefined,
    listingType: ListingType,
    locationSlug: string,
): QuintoAndarListing | null {
    const idRaw = source.id ?? fallbackId;
    if (idRaw === undefined || idRaw === null || String(idRaw).trim() === '') {
        return null;
    }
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
        if (!city && source.address.city) {
            city = source.address.city.trim() || null;
        }
    }

    const rawPhotos: string[] = [];
    if (Array.isArray(source.imageList) && source.imageList.length > 0) {
        for (const img of source.imageList) {
            if (typeof img === 'string' && img.trim()) rawPhotos.push(img);
        }
    } else if (Array.isArray(source.photos) && source.photos.length > 0) {
        for (const item of source.photos) {
            if (typeof item === 'string' && item.trim()) rawPhotos.push(item);
            else if (item && typeof item === 'object' && typeof item.url === 'string' && item.url.trim()) {
                rawPhotos.push(item.url);
            }
        }
    } else if (typeof source.coverImage === 'string' && source.coverImage.trim()) {
        rawPhotos.push(source.coverImage);
    } else if (typeof source.banner === 'string' && source.banner.trim()) {
        rawPhotos.push(source.banner);
    }

    const photos = [...new Set(rawPhotos.map(normalizePhotoUrl))];

    const amenitiesSet = new Set<string>();
    if (Array.isArray(source.amenities)) {
        for (const a of source.amenities) {
            if (typeof a === 'string' && a.trim()) amenitiesSet.add(a.trim());
        }
    }
    if (Array.isArray(source.installations)) {
        for (const inst of source.installations) {
            if (typeof inst === 'string' && inst.trim()) amenitiesSet.add(inst.trim());
        }
    }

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

function matchesClientFilters(listing: QuintoAndarListing, filters: {
    listingType: ListingType;
    minPrice?: number;
    maxPrice?: number;
    minBedrooms?: number;
    furnishedOnly: boolean;
}): boolean {
    const comparePrice = filters.listingType === 'sale'
        ? listing.salePrice
        : (listing.totalCost ?? listing.rentPrice);

    if (filters.minPrice !== undefined && comparePrice !== null && comparePrice < filters.minPrice) {
        return false;
    }
    if (filters.maxPrice !== undefined && comparePrice !== null && comparePrice > filters.maxPrice) {
        return false;
    }
    if (filters.minBedrooms !== undefined && listing.bedrooms !== null && listing.bedrooms < filters.minBedrooms) {
        return false;
    }
    if (filters.furnishedOnly && !listing.isFurnished) {
        return false;
    }
    return true;
}

async function fetchWithRetry(
    url: string,
    init: RequestInit,
    maxAttempts = 3,
): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await fetch(url, {
                ...init,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            if (response.status === 429 || response.status >= 500) {
                const bodyPreview = await response.text().catch(() => '');
                throw new Error(`HTTP ${response.status} from ${url}: ${bodyPreview.slice(0, 200)}`);
            }
            return response;
        } catch (err) {
            lastError = err;
            if (attempt < maxAttempts) {
                const backoff = 500 * Math.pow(2, attempt - 1);
                log.warning(`Request failed (attempt ${attempt}/${maxAttempts}), retrying in ${backoff}ms`, {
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
    const res = await fetchWithRetry(url, {
        method: 'GET',
        headers: {
            ...DEFAULT_HEADERS,
            Accept: 'application/json',
        },
    });
    if (!res.ok) {
        log.warning(`Location API returned HTTP ${res.status} for slug "${slug}"`);
        return null;
    }
    const json = (await res.json()) as QuintoAndarLocation;
    if (!json.center && !json.viewport && !json.bounds) {
        return null;
    }
    return json;
}

function buildSearchPayload(params: {
    slug: string;
    location: QuintoAndarLocation;
    listingType: ListingType;
    offset: number;
    pageSize: number;
    searchId?: string;
    minPrice?: number;
    maxPrice?: number;
    minBedrooms?: number;
    furnishedOnly: boolean;
}) {
    const {
        slug,
        location,
        listingType,
        offset,
        pageSize,
        searchId,
        minPrice,
        maxPrice,
        minBedrooms,
        furnishedOnly,
    } = params;

    const businessContext = listingType === 'sale' ? 'SALE' : 'RENT';
    const box = location.viewport ?? location.bounds;

    const priceRange: Array<{ costType: string; range: { min?: number; max?: number } }> = [];
    if (minPrice !== undefined || maxPrice !== undefined) {
        priceRange.push({
            costType: listingType === 'sale' ? 'SALE_PRICE' : 'TOTAL_COST',
            range: {
                ...(minPrice !== undefined ? { min: minPrice } : {}),
                ...(maxPrice !== undefined ? { max: maxPrice } : {}),
            },
        });
    }

    const houseSpecs: Record<string, unknown> = {
        area: { range: {} },
        houseTypes: [],
        amenities: [],
        installations: [],
        bathrooms: { range: {} },
        bedrooms: {
            range: {
                ...(minBedrooms !== undefined ? { min: minBedrooms } : {}),
            },
        },
        parkingSpace: { range: {} },
        suites: { range: {} },
    };

    if (furnishedOnly) {
        houseSpecs.isFurnished = true;
    }

    return {
        context: {
            mapShowing: true,
            listShowing: true,
            numPhotos: 12,
            isSSR: false,
            ...(searchId ? { searchId } : {}),
        },
        filters: {
            businessContext,
            location: {
                coordinate: location.center
                    ? { lat: location.center.lat, lng: location.center.lng }
                    : undefined,
                viewport: box
                    ? {
                        east: box.east,
                        north: box.north,
                        south: box.south,
                        west: box.west,
                    }
                    : undefined,
                neighborhoods: location.neighborhood ? [location.neighborhood] : [],
                city: location.city || undefined,
                countryCode: 'BR',
                address: location.formattedName || location.name || undefined,
            },
            priceRange,
            specialConditions: [],
            excludedSpecialConditions: [],
            houseSpecs,
            availability: 'ANY',
            occupancy: 'ANY',
            partnerIds: [],
            categories: [],
            origin: 'HYBRID',
        },
        sorting: {
            criteria: 'RELEVANCE',
            order: 'DESC',
        },
        pagination: {
            pageSize,
            offset,
        },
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
        if (res.ok) {
            return (await res.json()) as SearchApiResponse;
        }
        log.warning(`Search API v3 returned HTTP ${res.status}, falling back to v2`);
    } catch (err) {
        log.warning('Search API v3 failed, falling back to v2', {
            error: err instanceof Error ? err.message : String(err),
        });
    }

    const resV2 = await fetchWithRetry(SEARCH_V2_URL, { method: 'POST', headers, body });
    if (!resV2.ok) {
        throw new Error(`Search API v2 failed with HTTP ${resV2.status}`);
    }
    return (await resV2.json()) as SearchApiResponse;
}

async function fetchFallbackNextData(
    slug: string,
    listingType: ListingType,
): Promise<QuintoAndarListing[]> {
    const pathSegment = listingType === 'sale' ? 'comprar' : 'alugar';
    const url = `https://www.quintoandar.com.br/${pathSegment}/imovel/${encodeURIComponent(slug)}`;
    log.info(`Fetching SSR __NEXT_DATA__ fallback from ${url}`);

    const res = await fetchWithRetry(url, {
        method: 'GET',
        headers: {
            ...DEFAULT_HEADERS,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
    });

    if (!res.ok) {
        throw new Error(`SSR fallback returned HTTP ${res.status} for ${url}`);
    }

    const html = await res.text();
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) {
        throw new Error(`Could not locate __NEXT_DATA__ script in HTML for ${url}`);
    }

    const parsed = JSON.parse(match[1]) as {
        props?: {
            pageProps?: {
                initialState?: {
                    houses?: Record<string, unknown>;
                    search?: {
                        visibleHouses?: {
                            pages?: Record<string, string[]>;
                        };
                    };
                };
            };
        };
    };

    const initialState = parsed.props?.pageProps?.initialState;
    const housesMap = initialState?.houses ?? {};
    const orderedIds = initialState?.search?.visibleHouses?.pages?.['0'] ?? [];

    const orderedKeys = orderedIds.length > 0
        ? orderedIds
        : Object.keys(housesMap);

    const listings: QuintoAndarListing[] = [];
    for (const key of orderedKeys) {
        const candidate = housesMap[key];
        if (!candidate || typeof candidate !== 'object' || !('id' in candidate)) continue;
        const normalized = normalizeListing(candidate as SearchHitSource, key, listingType, slug);
        if (normalized) listings.push(normalized);
    }

    return listings;
}

async function pushAndChargeBatch(batch: QuintoAndarListing[]): Promise<boolean> {
    if (batch.length === 0) return false;
    await Actor.pushData(batch);
    try {
        const chargeResult = await Actor.charge({
            eventName: 'listing-scraped',
            count: batch.length,
        });
        if (chargeResult?.eventChargeLimitReached) {
            log.warning('Pay-per-event charge limit reached; stopping extraction cleanly.');
            return true;
        }
    } catch {
        // Running locally or outside pay-per-event billing context.
    }
    return false;
}

if (process.env.APIFY_LOCAL_STORAGE_DIR && !process.env.CRAWLEE_STORAGE_DIR) {
    process.env.CRAWLEE_STORAGE_DIR = process.env.APIFY_LOCAL_STORAGE_DIR;
}

await Actor.init();

try {
    const rawInput = (await Actor.getInput<ActorInput>()) ?? {};

    const listingType: ListingType = rawInput.listingType === 'sale' ? 'sale' : 'rent';
    const locations = (rawInput.locations?.length ? rawInput.locations : ['sao-paulo-sp-brasil'])
        .map(sanitizeSlug)
        .filter((s) => s.length > 0);
    const maxListingsPerLocation = Math.min(
        1000,
        Math.max(1, Math.floor(rawInput.maxListingsPerLocation ?? 50)),
    );
    const minPrice = rawInput.minPrice !== undefined && Number.isFinite(rawInput.minPrice)
        ? Math.max(0, rawInput.minPrice)
        : undefined;
    const maxPrice = rawInput.maxPrice !== undefined && Number.isFinite(rawInput.maxPrice)
        ? Math.max(0, rawInput.maxPrice)
        : undefined;
    const minBedrooms = rawInput.minBedrooms !== undefined && Number.isFinite(rawInput.minBedrooms)
        ? Math.max(1, Math.floor(rawInput.minBedrooms))
        : undefined;
    const furnishedOnly = Boolean(rawInput.furnishedOnly);

    log.info('Starting QuintoAndar Brazil HTTP Scraper', {
        listingType,
        locations,
        maxListingsPerLocation,
        minPrice,
        maxPrice,
        minBedrooms,
        furnishedOnly,
    });

    let totalExtracted = 0;
    let stopAll = false;

    for (const slug of locations) {
        if (stopAll) break;

        const seenIds = new Set<string>();
        let extractedForLocation = 0;
        let usedApi = false;

        try {
            const location = await resolveLocation(slug);

            if (location) {
                usedApi = true;
                log.info(`Resolved location "${slug}" -> ${location.formattedName ?? location.city ?? slug}`, {
                    type: location.type,
                    city: location.city,
                    neighborhood: location.neighborhood,
                });

                let offset = 0;
                let searchId: string | undefined;
                let totalAvailable: number | undefined;
                let emptyPagesInRow = 0;

                while (extractedForLocation < maxListingsPerLocation && !stopAll) {
                    const remaining = maxListingsPerLocation - extractedForLocation;
                    const pageSize = Math.min(PAGE_SIZE, Math.max(remaining, 12));

                    const payload = buildSearchPayload({
                        slug,
                        location,
                        listingType,
                        offset,
                        pageSize,
                        searchId,
                        minPrice,
                        maxPrice,
                        minBedrooms,
                        furnishedOnly,
                    });

                    const data = await fetchSearchPage(payload);
                    if (!searchId && data.search_id) {
                        searchId = data.search_id;
                    }

                    const totalRaw = data.hits?.total;
                    if (typeof totalRaw === 'number') {
                        totalAvailable = totalRaw;
                    } else if (totalRaw && typeof totalRaw === 'object' && typeof totalRaw.value === 'number') {
                        totalAvailable = totalRaw.value;
                    }

                    const hits = data.hits?.hits ?? [];
                    if (hits.length === 0) {
                        log.info(`No more hits returned for "${slug}" at offset ${offset}`);
                        break;
                    }

                    const batch: QuintoAndarListing[] = [];
                    for (const hit of hits) {
                        if (extractedForLocation + batch.length >= maxListingsPerLocation) break;
                        const source = hit._source;
                        if (!source) continue;

                        const listing = normalizeListing(source, hit._id, listingType, slug);
                        if (!listing || seenIds.has(listing.id)) continue;

                        if (!matchesClientFilters(listing, {
                            listingType,
                            minPrice,
                            maxPrice,
                            minBedrooms,
                            furnishedOnly,
                        })) {
                            continue;
                        }

                        seenIds.add(listing.id);
                        batch.push(listing);
                    }

                    if (batch.length > 0) {
                        emptyPagesInRow = 0;
                        extractedForLocation += batch.length;
                        totalExtracted += batch.length;
                        stopAll = await pushAndChargeBatch(batch);
                    } else {
                        emptyPagesInRow++;
                    }

                    log.info(`Page fetched for "${slug}"`, {
                        offset,
                        hitsReturned: hits.length,
                        batchAdded: batch.length,
                        extractedForLocation,
                        totalAvailable,
                    });

                    offset += hits.length;

                    if (totalAvailable !== undefined && offset >= totalAvailable) {
                        break;
                    }
                    if (hits.length < pageSize && emptyPagesInRow >= 1) {
                        break;
                    }
                    if (emptyPagesInRow >= 3) {
                        log.info(`Stopping pagination for "${slug}" after ${emptyPagesInRow} pages with no new matching items.`);
                        break;
                    }

                    if (extractedForLocation < maxListingsPerLocation && !stopAll) {
                        await sleep(PAGE_DELAY_MS);
                    }
                }
            }
        } catch (err) {
            log.warning(`API pagination failed for "${slug}", will attempt SSR __NEXT_DATA__ fallback`, {
                error: err instanceof Error ? err.message : String(err),
            });
        }

        if ((!usedApi || extractedForLocation === 0) && !stopAll) {
            try {
                const ssrListings = await fetchFallbackNextData(slug, listingType);
                const batch: QuintoAndarListing[] = [];

                for (const listing of ssrListings) {
                    if (extractedForLocation + batch.length >= maxListingsPerLocation) break;
                    if (seenIds.has(listing.id)) continue;
                    if (!matchesClientFilters(listing, {
                        listingType,
                        minPrice,
                        maxPrice,
                        minBedrooms,
                        furnishedOnly,
                    })) {
                        continue;
                    }
                    seenIds.add(listing.id);
                    batch.push(listing);
                }

                if (batch.length > 0) {
                    extractedForLocation += batch.length;
                    totalExtracted += batch.length;
                    stopAll = await pushAndChargeBatch(batch);
                    log.info(`SSR fallback extracted ${batch.length} listings for "${slug}"`);
                }
            } catch (fallbackErr) {
                log.error(`Both API and SSR fallback failed for "${slug}"`, {
                    error: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
                });
            }
        }

        log.info(`Finished location "${slug}"`, { extractedForLocation });
    }

    log.info('QuintoAndar Brazil scrape completed', { totalExtracted });
} finally {
    await Actor.exit();
}
