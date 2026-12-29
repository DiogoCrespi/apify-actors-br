export interface ActorInput {
    daysBack?: number;
    dataInicial?: string;
    dataFinal?: string;
    modalidades?: number[];
    uf?: string;
    keywords?: string[];
    minEstimatedValue?: number;
    maxEstimatedValue?: number;
    maxItems?: number;
    maxPagesPerModalidade?: number;
}

export interface PncpRawOrgao {
    cnpj?: string | null;
    razaoSocial?: string | null;
    esferaId?: string | null;
    poderId?: string | null;
}

export interface PncpRawUnidade {
    codigoIbge?: string | null;
    codigoUnidade?: string | null;
    municipioNome?: string | null;
    nomeUnidade?: string | null;
    ufNome?: string | null;
    ufSigla?: string | null;
}

export interface PncpRawContratacao {
    numeroControlePNCP?: string | null;
    anoCompra?: number | null;
    sequencialCompra?: number | null;
    numeroCompra?: string | null;
    processo?: string | null;
    modalidadeId?: number | null;
    modalidadeNome?: string | null;
    situacaoCompraNome?: string | null;
    objetoCompra?: string | null;
    informacaoComplementar?: string | null;
    valorTotalEstimado?: number | null;
    valorTotalHomologado?: number | null;
    dataPublicacaoPncp?: string | null;
    dataAberturaProposta?: string | null;
    dataEncerramentoProposta?: string | null;
    linkSistemaOrigem?: string | null;
    orgaoEntidade?: PncpRawOrgao | null;
    unidadeOrgao?: PncpRawUnidade | null;
}

export interface PncpPageResponse {
    data: PncpRawContratacao[];
    empty: boolean;
    numeroPagina: number;
    paginasRestantes: number;
    totalPaginas: number;
    totalRegistros: number;
}

export interface TenderRecord {
    numeroControlePNCP: string | null;
    anoCompra: number | null;
    sequencialCompra: number | null;
    numeroCompra: string | null;
    processo: string | null;
    modalidadeId: number | null;
    modalidadeNome: string | null;
    situacaoCompraNome: string | null;
    objetoCompra: string | null;
    valorTotalEstimado: number | null;
    valorTotalHomologado: number | null;
    dataPublicacaoPncp: string | null;
    dataAberturaProposta: string | null;
    dataEncerramentoProposta: string | null;
    orgaoCnpj: string | null;
    orgaoRazaoSocial: string | null;
    unidadeNome: string | null;
    municipioNome: string | null;
    ufSigla: string | null;
    linkSistemaOrigem: string | null;
    pncpUrl: string | null;
    matchedKeywords: string[];
}

export interface ModalityStats {
    modalidadeId: number;
    pagesFetched: number;
    rawScanned: number;
    matchedSaved: number;
    totalRegistrosApi: number;
}

export interface RunSummary {
    dataInicial: string;
    dataFinal: string;
    uf: string | null;
    modalidades: number[];
    keywords: string[];
    minEstimatedValue: number | null;
    maxEstimatedValue: number | null;
    maxItems: number;
    extractedCount: number;
    totalRawScanned: number;
    totalPagesFetched: number;
    modalityStats: ModalityStats[];
    durationMs: number;
}
