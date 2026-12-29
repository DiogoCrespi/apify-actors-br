export type CnpjSourceName = 'brasilapi' | 'cnpjws' | 'minhareceita' | 'receitaws';

export interface ActorInput {
    cnpjs: string[];
    concurrency?: number;
    delayMs?: number;
    includeFailedRecords?: boolean;
}

export interface CnaeItem {
    codigo: string;
    descricao: string | null;
}

export interface TaxRegimeStatus {
    optante: boolean | null;
    dataOpcao: string | null;
    dataExclusao: string | null;
}

export interface EnderecoNormalizado {
    logradouro: string | null;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    municipio: string | null;
    uf: string | null;
    cep: string | null;
}

export interface SocioNormalizado {
    nome: string | null;
    qualificacao: string | null;
    dataEntrada: string | null;
    cpfCnpj: string | null;
    faixaEtaria: string | null;
}

export interface EnrichedCnpjRecord {
    cnpj: string;
    cnpjFormatted: string;
    source: CnpjSourceName;
    razaoSocial: string | null;
    nomeFantasia: string | null;
    situacaoCadastral: string | null;
    dataInicioAtividade: string | null;
    porte: string | null;
    capitalSocial: number | null;
    naturezaJuridica: string | null;
    cnaePrincipal: CnaeItem | null;
    cnaesSecundarios: CnaeItem[];
    simplesNacional: TaxRegimeStatus;
    mei: TaxRegimeStatus;
    email: string | null;
    telefones: string[];
    endereco: EnderecoNormalizado;
    socios: SocioNormalizado[];
    enrichedAt: string;
}

export interface FailedCnpjRecord {
    input: string;
    cnpj: string | null;
    cnpjFormatted: string | null;
    status: 'invalid_cnpj' | 'lookup_failed';
    error: string;
    attemptedSources: CnpjSourceName[];
    enrichedAt: string;
}

export interface RunSummary {
    totalInput: number;
    uniqueInput: number;
    invalidCount: number;
    enrichedCount: number;
    failedCount: number;
    sourceBreakdown: Record<CnpjSourceName, number>;
    durationMs: number;
    failures: FailedCnpjRecord[];
}
