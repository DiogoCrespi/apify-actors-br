const WEIGHTS_FIRST = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const WEIGHTS_SECOND = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

export function stripNonDigits(value: string): string {
    return value.replace(/\D/g, '');
}

/**
 * Validates a Brazilian CNPJ using the official Receita Federal Mod-11 check-digit algorithm.
 */
export function isValidCnpj(raw: string): boolean {
    const digits = stripNonDigits(raw);
    if (digits.length !== 14) return false;
    if (/^(\d)\1{13}$/.test(digits)) return false;

    const nums = Array.from(digits, (ch) => Number(ch));

    let sum1 = 0;
    for (let i = 0; i < 12; i++) {
        sum1 += nums[i] * WEIGHTS_FIRST[i];
    }
    const rem1 = sum1 % 11;
    const check1 = rem1 < 2 ? 0 : 11 - rem1;
    if (nums[12] !== check1) return false;

    let sum2 = 0;
    for (let i = 0; i < 13; i++) {
        sum2 += nums[i] * WEIGHTS_SECOND[i];
    }
    const rem2 = sum2 % 11;
    const check2 = rem2 < 2 ? 0 : 11 - rem2;
    return nums[13] === check2;
}

export function formatCnpj(digits14: string): string {
    const d = stripNonDigits(digits14).padStart(14, '0').slice(0, 14);
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
}

export function cleanString(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.replace(/\s+/g, ' ').trim();
    return trimmed.length > 0 ? trimmed : null;
}

export function parseNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const cleaned = value.trim();
        if (!cleaned) return null;
        const normalized = cleaned.includes(',') && cleaned.includes('.')
            ? cleaned.replace(/\./g, '').replace(',', '.')
            : cleaned.replace(',', '.');
        const num = Number(normalized);
        return Number.isFinite(num) ? num : null;
    }
    return null;
}

export function formatCep(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const digits = stripNonDigits(String(value));
    if (digits.length !== 8) return cleanString(String(value));
    return `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
}

/**
 * Formats a 7-digit CNAE code as XXXX-X/XX (official IBGE format).
 * Left-pads numeric codes (e.g. 600001 -> 0600-0/01).
 */
export function formatCnae(value: unknown): string {
    const raw = String(value ?? '').trim();
    const digits = stripNonDigits(raw);
    if (digits.length > 0 && digits.length <= 7) {
        const padded = digits.padStart(7, '0');
        return `${padded.slice(0, 4)}-${padded.slice(4, 5)}/${padded.slice(5, 7)}`;
    }
    return raw;
}

/**
 * Converts DD/MM/YYYY to YYYY-MM-DD, preserving already-ISO YYYY-MM-DD strings.
 */
export function normalizeDateIso(value: unknown): string | null {
    const s = cleanString(value);
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (brMatch) {
        return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
    }
    return s;
}

export function formatPhone(raw: string): string | null {
    const digits = stripNonDigits(raw);
    if (digits.length < 8) return null;
    if (digits.length === 10) {
        return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    }
    if (digits.length === 11) {
        return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
    }
    return digits;
}

export function deduplicatePhones(candidates: Array<string | null | undefined>): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const candidate of candidates) {
        if (!candidate) continue;
        const formatted = formatPhone(candidate);
        if (!formatted) continue;
        const key = stripNonDigits(formatted);
        if (!seen.has(key)) {
            seen.add(key);
            result.push(formatted);
        }
    }
    return result;
}

export function buildLogradouro(tipo: unknown, logradouro: unknown): string | null {
    const t = cleanString(tipo);
    const l = cleanString(logradouro);
    if (!l) return t;
    if (!t) return l;
    if (l.toUpperCase().startsWith(`${t.toUpperCase()} `)) return l;
    return `${t} ${l}`;
}
