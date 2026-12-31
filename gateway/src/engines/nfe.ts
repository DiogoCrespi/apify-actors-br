import { isValidCnpj } from './cnpj.js';

/**
 * Pure TypeScript, zero-dependency, XXE-safe parser for Brazilian fiscal XMLs:
 *   - NF-e (model 55) & NFC-e (model 65) — Layout 4.00 + 2026 Tax Reform (IBS/CBS/IS)
 *   - CT-e (model 57) — Layout 4.00 + IBS/CBS
 * Plus 44-digit Access Key (Chave de Acesso) Mod-11 validator & structural decoder.
 */

const MAX_XML_BYTES = 1_048_576; // 1 MiB safety limit
const MAX_XML_DEPTH = 64;

const UF_BY_IBGE: Record<string, { uf: string; name: string }> = {
    '11': { uf: 'RO', name: 'Rondônia' },
    '12': { uf: 'AC', name: 'Acre' },
    '13': { uf: 'AM', name: 'Amazonas' },
    '14': { uf: 'RR', name: 'Roraima' },
    '15': { uf: 'PA', name: 'Pará' },
    '16': { uf: 'AP', name: 'Amapá' },
    '17': { uf: 'TO', name: 'Tocantins' },
    '21': { uf: 'MA', name: 'Maranhão' },
    '22': { uf: 'PI', name: 'Piauí' },
    '23': { uf: 'CE', name: 'Ceará' },
    '24': { uf: 'RN', name: 'Rio Grande do Norte' },
    '25': { uf: 'PB', name: 'Paraíba' },
    '26': { uf: 'PE', name: 'Pernambuco' },
    '27': { uf: 'AL', name: 'Alagoas' },
    '28': { uf: 'SE', name: 'Sergipe' },
    '29': { uf: 'BA', name: 'Bahia' },
    '31': { uf: 'MG', name: 'Minas Gerais' },
    '32': { uf: 'ES', name: 'Espírito Santo' },
    '33': { uf: 'RJ', name: 'Rio de Janeiro' },
    '35': { uf: 'SP', name: 'São Paulo' },
    '41': { uf: 'PR', name: 'Paraná' },
    '42': { uf: 'SC', name: 'Santa Catarina' },
    '43': { uf: 'RS', name: 'Rio Grande do Sul' },
    '50': { uf: 'MS', name: 'Mato Grosso do Sul' },
    '51': { uf: 'MT', name: 'Mato Grosso' },
    '52': { uf: 'GO', name: 'Goiás' },
    '53': { uf: 'DF', name: 'Distrito Federal' },
};

const DOC_MODELS: Record<string, string> = {
    '55': 'NF-e (Nota Fiscal Eletrônica)',
    '57': 'CT-e (Conhecimento de Transporte Eletrônico)',
    '58': 'MDF-e (Manifesto Eletrônico de Documentos Fiscais)',
    '65': 'NFC-e (Nota Fiscal de Consumidor Eletrônica)',
    '67': 'CT-e OS (CT-e para Outros Serviços)',
};

const PAYMENT_METHODS: Record<string, string> = {
    '01': 'Dinheiro',
    '02': 'Cheque',
    '03': 'Cartão de Crédito',
    '04': 'Cartão de Débito',
    '05': 'Crédito Loja',
    '10': 'Vale Alimentação',
    '11': 'Vale Refeição',
    '12': 'Vale Presente',
    '13': 'Vale Combustível',
    '15': 'Boleto Bancário',
    '16': 'Depósito Bancário',
    '17': 'Pagamento Instantâneo (PIX)',
    '18': 'Transferência Bancária / Carteira Digital',
    '19': 'Programa de Fidelidade / Cashback',
    '90': 'Sem Pagamento',
    '99': 'Outros',
};

const FREIGHT_MODES: Record<string, string> = {
    '0': 'Contratação do Frete por conta do Remetente (CIF)',
    '1': 'Contratação do Frete por conta do Destinatário (FOB)',
    '2': 'Contratação do Frete por conta de Terceiros',
    '3': 'Transporte Próprio por conta do Remetente',
    '4': 'Transporte Próprio por conta do Destinatário',
    '9': 'Sem Ocorrência de Transporte',
};

const CRT_LABELS: Record<string, string> = {
    '1': 'Simples Nacional',
    '2': 'Simples Nacional - excesso de sublimite de receita bruta',
    '3': 'Regime Normal',
    '4': 'Simples Nacional - Microempreendedor Individual (MEI)',
};

// ------------------------------------------------------------ Key validation

export interface DecodedAccessKey {
    key: string;
    valid: boolean;
    checkDigitExpected: number | null;
    checkDigitProvided: number | null;
    ufCode: string;
    uf: string | null;
    stateName: string | null;
    issueYearMonth: string | null;
    issuerCnpj: string;
    issuerCnpjFormatted: string;
    issuerCnpjValid: boolean;
    model: string;
    modelName: string;
    series: number;
    number: number;
    emissionType: string;
    numericCode: string;
    errors: string[];
}

export function computeAccessKeyMod11(first43Digits: string): number {
    let weight = 2;
    let sum = 0;
    for (let i = first43Digits.length - 1; i >= 0; i -= 1) {
        sum += Number(first43Digits[i]) * weight;
        weight = weight === 9 ? 2 : weight + 1;
    }
    const rem = sum % 11;
    return rem === 0 || rem === 1 ? 0 : 11 - rem;
}

export function formatCnpj(digits: string): string {
    if (digits.length !== 14) return digits;
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

export function validateAndDecodeAccessKey(rawKey: string): DecodedAccessKey {
    const cleaned = rawKey.replace(/\D+/g, '');
    const errors: string[] = [];

    if (cleaned.length !== 44) {
        errors.push(`Expected 44 numeric digits, got ${cleaned.length}.`);
        return {
            key: cleaned,
            valid: false,
            checkDigitExpected: null,
            checkDigitProvided: null,
            ufCode: cleaned.slice(0, 2),
            uf: null,
            stateName: null,
            issueYearMonth: null,
            issuerCnpj: cleaned.slice(6, 20),
            issuerCnpjFormatted: formatCnpj(cleaned.slice(6, 20)),
            issuerCnpjValid: false,
            model: cleaned.slice(20, 22),
            modelName: 'Unknown',
            series: 0,
            number: 0,
            emissionType: cleaned.slice(34, 35),
            numericCode: cleaned.slice(35, 43),
            errors,
        };
    }

    const ufCode = cleaned.slice(0, 2);
    const ufInfo = UF_BY_IBGE[ufCode] ?? null;
    if (!ufInfo) errors.push(`Unknown IBGE UF code: ${ufCode}.`);

    const yy = cleaned.slice(2, 4);
    const mm = cleaned.slice(4, 6);
    const monthNum = Number(mm);
    const issueYearMonth = monthNum >= 1 && monthNum <= 12 ? `20${yy}-${mm}` : null;
    if (!issueYearMonth) errors.push(`Invalid issue month in key: ${mm}.`);

    const issuerCnpj = cleaned.slice(6, 20);
    const issuerCnpjValid = isValidCnpj(issuerCnpj);
    if (!issuerCnpjValid) errors.push(`Issuer CNPJ inside access key failed Mod-11 check: ${issuerCnpj}.`);

    const model = cleaned.slice(20, 22);
    const modelName = DOC_MODELS[model] ?? `Model ${model}`;
    const series = Number(cleaned.slice(22, 25));
    const number = Number(cleaned.slice(25, 34));
    const emissionType = cleaned.slice(34, 35);
    const numericCode = cleaned.slice(35, 43);

    const checkDigitProvided = Number(cleaned[43]);
    const checkDigitExpected = computeAccessKeyMod11(cleaned.slice(0, 43));
    if (checkDigitProvided !== checkDigitExpected) {
        errors.push(`Check digit mismatch: expected ${checkDigitExpected}, got ${checkDigitProvided}.`);
    }

    return {
        key: cleaned,
        valid: errors.length === 0,
        checkDigitExpected,
        checkDigitProvided,
        ufCode,
        uf: ufInfo?.uf ?? null,
        stateName: ufInfo?.name ?? null,
        issueYearMonth,
        issuerCnpj,
        issuerCnpjFormatted: formatCnpj(issuerCnpj),
        issuerCnpjValid,
        model,
        modelName,
        series,
        number,
        emissionType,
        numericCode,
        errors,
    };
}

// ------------------------------------------------------------ Safe XML DOM

interface XmlNode {
    name: string; // local name (namespace prefix stripped)
    attrs: Record<string, string>;
    children: XmlNode[];
    text: string;
}

function decodeXmlEntities(input: string): string {
    return input
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
            const cp = parseInt(hex, 16);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
        })
        .replace(/&#(\d+);/g, (_m, dec) => {
            const cp = parseInt(dec, 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
        })
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function stripNsPrefix(tag: string): string {
    const idx = tag.indexOf(':');
    return idx === -1 ? tag : tag.slice(idx + 1);
}

function parseAttrs(raw: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
        attrs[stripNsPrefix(m[1])] = decodeXmlEntities(m[2] ?? m[3] ?? '');
    }
    return attrs;
}

export function parseXmlSafe(xmlInput: string): XmlNode {
    if (typeof xmlInput !== 'string' || !xmlInput.trim()) {
        const err = new Error('XML input must be a non-empty string.') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    const byteLength = Buffer.byteLength(xmlInput, 'utf8');
    if (byteLength > MAX_XML_BYTES) {
        const err = new Error(`XML exceeds maximum allowed size of ${MAX_XML_BYTES} bytes.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    // Security: explicitly block DTD / ENTITY declarations (XXE & Billion Laughs).
    if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xmlInput)) {
        const err = new Error('DOCTYPE and ENTITY declarations are disallowed for security reasons.') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    // Strip UTF-8 BOM, XML declaration, comments, and handle CDATA safely.
    const cleaned = xmlInput
        .replace(/^\uFEFF/, '')
        .replace(/<\?[\s\S]*?\?>/g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, inner: string) =>
            inner.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        );

    const rootContainer: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
    const stack: XmlNode[] = [rootContainer];

    const tokenRe = /<(\/?)([A-Za-z_][\w:.-]*)([^<>]*?)(\/?)>|([^<]+)/g;
    let match: RegExpExecArray | null;

    while ((match = tokenRe.exec(cleaned)) !== null) {
        const [, isClosing, rawName, rawAttrs, isSelfClosing, textChunk] = match;
        if (textChunk !== undefined) {
            const top = stack[stack.length - 1];
            if (top && top !== rootContainer && textChunk.trim()) {
                top.text += decodeXmlEntities(textChunk);
            }
            continue;
        }

        const localName = stripNsPrefix(rawName);

        if (isClosing === '/') {
            // Pop matching open tag
            if (stack.length <= 1) {
                const err = new Error(`Unexpected closing tag </${rawName}>.`) as Error & { statusCode?: number };
                err.statusCode = 400;
                throw err;
            }
            const top = stack[stack.length - 1];
            if (top.name !== localName) {
                const err = new Error(`Mismatched XML tag: expected </${top.name}>, found </${localName}>.`) as Error & { statusCode?: number };
                err.statusCode = 400;
                throw err;
            }
            top.text = top.text.trim();
            stack.pop();
            continue;
        }

        if (stack.length > MAX_XML_DEPTH) {
            const err = new Error(`XML nesting depth exceeds maximum (${MAX_XML_DEPTH}).`) as Error & { statusCode?: number };
            err.statusCode = 400;
            throw err;
        }

        const node: XmlNode = {
            name: localName,
            attrs: rawAttrs ? parseAttrs(rawAttrs) : {},
            children: [],
            text: '',
        };
        stack[stack.length - 1].children.push(node);

        if (isSelfClosing !== '/') {
            stack.push(node);
        }
    }

    if (stack.length !== 1 || rootContainer.children.length === 0) {
        const err = new Error('Malformed or incomplete XML document.') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    return rootContainer.children[0];
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
    return node?.children.find((c) => c.name === name);
}

function children(node: XmlNode | undefined, name: string): XmlNode[] {
    return node?.children.filter((c) => c.name === name) ?? [];
}

function findDeep(node: XmlNode | undefined, name: string): XmlNode | undefined {
    if (!node) return undefined;
    if (node.name === name) return node;
    for (const c of node.children) {
        const found = findDeep(c, name);
        if (found) return found;
    }
    return undefined;
}

function textOf(node: XmlNode | undefined, name: string): string | null {
    const c = child(node, name);
    if (!c) return null;
    const t = c.text.trim();
    return t.length > 0 ? t : null;
}

function numOf(node: XmlNode | undefined, name: string): number | null {
    const t = textOf(node, name);
    if (t === null) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}

function parseAddress(ender: XmlNode | undefined): Record<string, string | null> | null {
    if (!ender) return null;
    return {
        street: textOf(ender, 'xLgr'),
        number: textOf(ender, 'nro'),
        complement: textOf(ender, 'xCpl'),
        neighborhood: textOf(ender, 'xBairro'),
        cityCode: textOf(ender, 'cMun'),
        city: textOf(ender, 'xMun'),
        uf: textOf(ender, 'UF'),
        cep: textOf(ender, 'CEP'),
        countryCode: textOf(ender, 'cPais'),
        country: textOf(ender, 'xPais'),
        phone: textOf(ender, 'fone'),
    };
}

function parseTaxReformBlock(impostoNode: XmlNode | undefined): Record<string, unknown> | null {
    const ibscbs = child(impostoNode, 'IBSCBS');
    const isNode = child(impostoNode, 'IS');
    if (!ibscbs && !isNode) return null;

    const gIBSCBS = child(ibscbs, 'gIBSCBS');
    const gIBSUF = child(gIBSCBS, 'gIBSUF');
    const gIBSMun = child(gIBSCBS, 'gIBSMun');
    const gCBS = child(gIBSCBS, 'gCBS');

    return {
        cst: textOf(ibscbs, 'CST'),
        cClassTrib: textOf(ibscbs, 'cClassTrib'),
        vBC: numOf(gIBSCBS, 'vBC'),
        ibsUfRate: numOf(gIBSUF, 'pIBSUF'),
        ibsUfValue: numOf(gIBSUF, 'vIBSUF'),
        ibsMunRate: numOf(gIBSMun, 'pIBSMun'),
        ibsMunValue: numOf(gIBSMun, 'vIBSMun'),
        cbsRate: numOf(gCBS, 'pCBS'),
        cbsValue: numOf(gCBS, 'vCBS'),
        selectiveTaxCst: textOf(isNode, 'CSTIS'),
        selectiveTaxValue: numOf(isNode, 'vIS'),
    };
}

function parseNfeItem(det: XmlNode): Record<string, unknown> {
    const prod = child(det, 'prod');
    const imposto = child(det, 'imposto');

    // ICMS can be ICMS00, ICMS10, ..., ICMSSN101, ..., ICMSST
    const icmsGroup = child(imposto, 'ICMS')?.children[0];
    const ipiGroup = child(child(imposto, 'IPI'), 'IPITrib') ?? child(child(imposto, 'IPI'), 'IPINT');
    const pisGroup = child(imposto, 'PIS')?.children[0];
    const cofinsGroup = child(imposto, 'COFINS')?.children[0];

    return {
        itemNumber: Number(det.attrs.nItem ?? 0),
        code: textOf(prod, 'cProd'),
        ean: textOf(prod, 'cEAN'),
        description: textOf(prod, 'xProd'),
        ncm: textOf(prod, 'NCM'),
        cest: textOf(prod, 'CEST'),
        cfop: textOf(prod, 'CFOP'),
        unit: textOf(prod, 'uCom'),
        quantity: numOf(prod, 'qCom'),
        unitPrice: numOf(prod, 'vUnCom'),
        grossValue: numOf(prod, 'vProd'),
        discount: numOf(prod, 'vDesc') ?? 0,
        freight: numOf(prod, 'vFrete') ?? 0,
        insurance: numOf(prod, 'vSeg') ?? 0,
        otherExpenses: numOf(prod, 'vOutro') ?? 0,
        taxes: {
            approxTotalTax: numOf(imposto, 'vTotTrib'),
            icms: icmsGroup
                ? {
                      group: icmsGroup.name,
                      origin: textOf(icmsGroup, 'orig'),
                      cstOrCsosn: textOf(icmsGroup, 'CST') ?? textOf(icmsGroup, 'CSOSN'),
                      vBC: numOf(icmsGroup, 'vBC'),
                      rate: numOf(icmsGroup, 'pICMS'),
                      value: numOf(icmsGroup, 'vICMS'),
                      vBCST: numOf(icmsGroup, 'vBCST'),
                      vICMSST: numOf(icmsGroup, 'vICMSST'),
                  }
                : null,
            ipi: ipiGroup
                ? {
                      cst: textOf(ipiGroup, 'CST'),
                      vBC: numOf(ipiGroup, 'vBC'),
                      rate: numOf(ipiGroup, 'pIPI'),
                      value: numOf(ipiGroup, 'vIPI'),
                  }
                : null,
            pis: pisGroup
                ? {
                      cst: textOf(pisGroup, 'CST'),
                      vBC: numOf(pisGroup, 'vBC'),
                      rate: numOf(pisGroup, 'pPIS'),
                      value: numOf(pisGroup, 'vPIS'),
                  }
                : null,
            cofins: cofinsGroup
                ? {
                      cst: textOf(cofinsGroup, 'CST'),
                      vBC: numOf(cofinsGroup, 'vBC'),
                      rate: numOf(cofinsGroup, 'pCOFINS'),
                      value: numOf(cofinsGroup, 'vCOFINS'),
                  }
                : null,
            taxReformIbsCbs: parseTaxReformBlock(imposto),
        },
        additionalInfo: textOf(det, 'infAdProd'),
    };
}

function escapeCsvCell(val: unknown): string {
    if (val === null || val === undefined) return '';
    const s = String(val);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

export function itemsToCsv(accessKey: string | null, items: Array<Record<string, unknown>>): string {
    const headers = [
        'accessKey',
        'itemNumber',
        'code',
        'ean',
        'description',
        'ncm',
        'cfop',
        'unit',
        'quantity',
        'unitPrice',
        'grossValue',
        'discount',
        'icmsCst',
        'icmsValue',
        'ipiValue',
        'pisValue',
        'cofinsValue',
        'ibsUfValue',
        'ibsMunValue',
        'cbsValue',
    ];
    const lines = [headers.join(',')];
    for (const item of items) {
        const taxes = (item.taxes ?? {}) as Record<string, Record<string, unknown> | null>;
        const row = [
            accessKey ?? '',
            item.itemNumber,
            item.code,
            item.ean,
            item.description,
            item.ncm,
            item.cfop,
            item.unit,
            item.quantity,
            item.unitPrice,
            item.grossValue,
            item.discount,
            taxes.icms?.cstOrCsosn ?? '',
            taxes.icms?.value ?? '',
            taxes.ipi?.value ?? '',
            taxes.pis?.value ?? '',
            taxes.cofins?.value ?? '',
            taxes.taxReformIbsCbs?.ibsUfValue ?? '',
            taxes.taxReformIbsCbs?.ibsMunValue ?? '',
            taxes.taxReformIbsCbs?.cbsValue ?? '',
        ];
        lines.push(row.map(escapeCsvCell).join(','));
    }
    return lines.join('\r\n');
}

export interface ParseNfeOptions {
    includeItems?: boolean;
}

export function parseFiscalXml(xmlInput: string, opts: ParseNfeOptions = {}): Record<string, unknown> {
    const root = parseXmlSafe(xmlInput);
    const includeItems = opts.includeItems !== false;

    const infNFe = findDeep(root, 'infNFe');
    if (infNFe) {
        return extractNfeDocument(root, infNFe, includeItems);
    }

    const infCte = findDeep(root, 'infCte');
    if (infCte) {
        return extractCteDocument(root, infCte);
    }

    const err = new Error(
        `Unsupported fiscal XML root <${root.name}>. Expected NF-e/NFC-e (<nfeProc>/<NFe>) or CT-e (<cteProc>/<CTe>).`,
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
}

function extractNfeDocument(root: XmlNode, infNFe: XmlNode, includeItems: boolean): Record<string, unknown> {
    const warnings: string[] = [];
    const ide = child(infNFe, 'ide');
    const emit = child(infNFe, 'emit');
    const dest = child(infNFe, 'dest');
    const total = child(infNFe, 'total');
    const icmsTot = child(total, 'ICMSTot');
    const ibsCbsTot = child(total, 'IBSCBSTot');
    const isTot = child(total, 'ISTot');
    const transp = child(infNFe, 'transp');
    const pag = child(infNFe, 'pag');
    const infAdic = child(infNFe, 'infAdic');
    const protNFe = findDeep(root, 'infProt');

    const rawId = infNFe.attrs.Id ?? '';
    const keyFromId = rawId.replace(/^NFe/i, '').replace(/\D+/g, '');
    const keyFromProt = textOf(protNFe, 'chNFe')?.replace(/\D+/g, '') ?? '';
    const accessKeyRaw = keyFromId || keyFromProt;
    const accessKey = accessKeyRaw ? validateAndDecodeAccessKey(accessKeyRaw) : null;

    if (accessKey && !accessKey.valid) {
        warnings.push(...accessKey.errors.map((e) => `Access key warning: ${e}`));
    }

    const tpAmb = textOf(ide, 'tpAmb');
    if (tpAmb === '2') {
        warnings.push('Document issued in Homologation (test) environment (tpAmb=2) — no fiscal validity.');
    }

    const detNodes = children(infNFe, 'det');
    const parsedItems = detNodes.map(parseNfeItem);

    // Cross-check sum of items vs vProd
    const vProdHeader = numOf(icmsTot, 'vProd');
    if (vProdHeader !== null && parsedItems.length > 0) {
        const itemsSum = parsedItems.reduce((acc, it) => acc + (typeof it.grossValue === 'number' ? it.grossValue : 0), 0);
        if (Math.abs(itemsSum - vProdHeader) > 0.05) {
            warnings.push(
                `Sum of item grossValue (${itemsSum.toFixed(2)}) differs from ICMSTot.vProd (${vProdHeader.toFixed(2)}).`,
            );
        }
    }

    const model = textOf(ide, 'mod') ?? accessKey?.model ?? '55';
    const crt = textOf(emit, 'CRT');
    const modFrete = textOf(transp, 'modFrete');

    const payments = children(pag, 'detPag').map((dp) => {
        const code = textOf(dp, 'tPag');
        return {
            code,
            method: code ? (PAYMENT_METHODS[code] ?? `Code ${code}`) : null,
            value: numOf(dp, 'vPag'),
            indicator: textOf(dp, 'indPag'),
        };
    });

    const gIBS = child(ibsCbsTot, 'gIBS');
    const gCBS = child(ibsCbsTot, 'gCBS');

    return {
        documentType: model === '65' ? 'NFC-e' : 'NF-e',
        schemaVersion: infNFe.attrs.versao ?? null,
        accessKey: accessKey?.key ?? null,
        accessKeyValidation: accessKey,
        identification: {
            natureOfOperation: textOf(ide, 'natOp'),
            model,
            modelName: DOC_MODELS[model] ?? `Model ${model}`,
            series: numOf(ide, 'serie'),
            number: numOf(ide, 'nNF'),
            issuedAt: textOf(ide, 'dhEmi') ?? textOf(ide, 'dEmi'),
            departureAt: textOf(ide, 'dhSaiEnt') ?? textOf(ide, 'dSaiEnt'),
            operationType: textOf(ide, 'tpNF') === '0' ? 'inbound' : 'outbound',
            environment: tpAmb === '1' ? 'production' : tpAmb === '2' ? 'homologation' : tpAmb,
            purpose: textOf(ide, 'finNFe'),
            cityCode: textOf(ide, 'cMunFG'),
        },
        issuer: emit
            ? {
                  cnpj: textOf(emit, 'CNPJ'),
                  cnpjFormatted: textOf(emit, 'CNPJ') ? formatCnpj(textOf(emit, 'CNPJ')!) : null,
                  cpf: textOf(emit, 'CPF'),
                  legalName: textOf(emit, 'xNome'),
                  tradeName: textOf(emit, 'xFant'),
                  stateRegistration: textOf(emit, 'IE'),
                  taxRegimeCode: crt,
                  taxRegime: crt ? (CRT_LABELS[crt] ?? crt) : null,
                  address: parseAddress(child(emit, 'enderEmit')),
              }
            : null,
        recipient: dest
            ? {
                  cnpj: textOf(dest, 'CNPJ'),
                  cnpjFormatted: textOf(dest, 'CNPJ') ? formatCnpj(textOf(dest, 'CNPJ')!) : null,
                  cpf: textOf(dest, 'CPF'),
                  foreignId: textOf(dest, 'idEstrangeiro'),
                  name: textOf(dest, 'xNome'),
                  stateRegistrationIndicator: textOf(dest, 'indIEDest'),
                  stateRegistration: textOf(dest, 'IE'),
                  email: textOf(dest, 'email'),
                  address: parseAddress(child(dest, 'enderDest')),
              }
            : null,
        totals: {
            vBC: numOf(icmsTot, 'vBC'),
            vICMS: numOf(icmsTot, 'vICMS'),
            vICMSDeson: numOf(icmsTot, 'vICMSDeson'),
            vFCP: numOf(icmsTot, 'vFCP'),
            vBCST: numOf(icmsTot, 'vBCST'),
            vST: numOf(icmsTot, 'vST'),
            vProd: vProdHeader,
            vFrete: numOf(icmsTot, 'vFrete'),
            vSeg: numOf(icmsTot, 'vSeg'),
            vDesc: numOf(icmsTot, 'vDesc'),
            vII: numOf(icmsTot, 'vII'),
            vIPI: numOf(icmsTot, 'vIPI'),
            vPIS: numOf(icmsTot, 'vPIS'),
            vCOFINS: numOf(icmsTot, 'vCOFINS'),
            vOutro: numOf(icmsTot, 'vOutro'),
            vNF: numOf(icmsTot, 'vNF'),
            vTotTrib: numOf(icmsTot, 'vTotTrib'),
            taxReform:
                ibsCbsTot || isTot
                    ? {
                          vBCIBSCBS: numOf(ibsCbsTot, 'vBCIBSCBS'),
                          vIBS: numOf(gIBS, 'vIBS'),
                          vCBS: numOf(gCBS, 'vCBS'),
                          vIS: numOf(isTot, 'vIS'),
                      }
                    : null,
        },
        transport: transp
            ? {
                  freightModeCode: modFrete,
                  freightMode: modFrete ? (FREIGHT_MODES[modFrete] ?? modFrete) : null,
                  carrier: child(transp, 'transporta')
                      ? {
                            cnpj: textOf(child(transp, 'transporta'), 'CNPJ'),
                            name: textOf(child(transp, 'transporta'), 'xNome'),
                            city: textOf(child(transp, 'transporta'), 'xMun'),
                            uf: textOf(child(transp, 'transporta'), 'UF'),
                        }
                      : null,
                  volumes: children(transp, 'vol').map((v) => ({
                      quantity: numOf(v, 'qVol'),
                      species: textOf(v, 'esp'),
                      netWeightKg: numOf(v, 'pesoL'),
                      grossWeightKg: numOf(v, 'pesoB'),
                  })),
              }
            : null,
        payments: {
            methods: payments,
            change: numOf(pag, 'vTroco') ?? 0,
        },
        protocol: protNFe
            ? {
                  statusCode: textOf(protNFe, 'cStat'),
                  statusReason: textOf(protNFe, 'xMotivo'),
                  protocolNumber: textOf(protNFe, 'nProt'),
                  authorizedAt: textOf(protNFe, 'dhRecbto'),
                  digestValue: textOf(protNFe, 'digVal'),
              }
            : null,
        additionalInfo: {
            complementary: textOf(infAdic, 'infCpl'),
            fiscal: textOf(infAdic, 'infAdFisco'),
        },
        itemCount: parsedItems.length,
        items: includeItems ? parsedItems : undefined,
        warnings,
    };
}

function extractCteDocument(root: XmlNode, infCte: XmlNode): Record<string, unknown> {
    const warnings: string[] = [];
    const ide = child(infCte, 'ide');
    const emit = child(infCte, 'emit');
    const rem = child(infCte, 'rem');
    const dest = child(infCte, 'dest');
    const vPrest = child(infCte, 'vPrest');
    const infCarga = findDeep(infCte, 'infCarga');
    const protCTe = findDeep(root, 'infProt');

    const rawId = infCte.attrs.Id ?? '';
    const keyFromId = rawId.replace(/^CTe/i, '').replace(/\D+/g, '');
    const keyFromProt = textOf(protCTe, 'chCTe')?.replace(/\D+/g, '') ?? '';
    const accessKeyRaw = keyFromId || keyFromProt;
    const accessKey = accessKeyRaw ? validateAndDecodeAccessKey(accessKeyRaw) : null;

    if (accessKey && !accessKey.valid) {
        warnings.push(...accessKey.errors.map((e) => `Access key warning: ${e}`));
    }

    const tpAmb = textOf(ide, 'tpAmb');
    if (tpAmb === '2') {
        warnings.push('Document issued in Homologation (test) environment (tpAmb=2) — no fiscal validity.');
    }

    return {
        documentType: 'CT-e',
        schemaVersion: infCte.attrs.versao ?? null,
        accessKey: accessKey?.key ?? null,
        accessKeyValidation: accessKey,
        identification: {
            cfop: textOf(ide, 'CFOP'),
            natureOfOperation: textOf(ide, 'natOp'),
            model: textOf(ide, 'mod') ?? '57',
            series: numOf(ide, 'serie'),
            number: numOf(ide, 'nCT'),
            issuedAt: textOf(ide, 'dhEmi'),
            modal: textOf(ide, 'modal'),
            originCity: textOf(ide, 'xMunIni'),
            originUf: textOf(ide, 'UFIni'),
            destinationCity: textOf(ide, 'xMunFim'),
            destinationUf: textOf(ide, 'UFFim'),
            environment: tpAmb === '1' ? 'production' : tpAmb === '2' ? 'homologation' : tpAmb,
        },
        issuer: emit
            ? {
                  cnpj: textOf(emit, 'CNPJ'),
                  legalName: textOf(emit, 'xNome'),
                  tradeName: textOf(emit, 'xFant'),
                  stateRegistration: textOf(emit, 'IE'),
                  address: parseAddress(child(emit, 'enderEmit')),
              }
            : null,
        sender: rem
            ? {
                  cnpj: textOf(rem, 'CNPJ'),
                  cpf: textOf(rem, 'CPF'),
                  name: textOf(rem, 'xNome'),
                  address: parseAddress(child(rem, 'enderReme')),
              }
            : null,
        recipient: dest
            ? {
                  cnpj: textOf(dest, 'CNPJ'),
                  cpf: textOf(dest, 'CPF'),
                  name: textOf(dest, 'xNome'),
                  address: parseAddress(child(dest, 'enderDest')),
              }
            : null,
        serviceValues: {
            totalServiceValue: numOf(vPrest, 'vTPrest'),
            receivableValue: numOf(vPrest, 'vRec'),
        },
        cargo: infCarga
            ? {
                  cargoValue: numOf(infCarga, 'vCarga'),
                  predominantProduct: textOf(infCarga, 'proPred'),
                  measures: children(infCarga, 'infQ').map((q) => ({
                      unitCode: textOf(q, 'cUnid'),
                      type: textOf(q, 'tpMed'),
                      quantity: numOf(q, 'qCarga'),
                  })),
              }
            : null,
        protocol: protCTe
            ? {
                  statusCode: textOf(protCTe, 'cStat'),
                  statusReason: textOf(protCTe, 'xMotivo'),
                  protocolNumber: textOf(protCTe, 'nProt'),
                  authorizedAt: textOf(protCTe, 'dhRecbto'),
              }
            : null,
        warnings,
    };
}
