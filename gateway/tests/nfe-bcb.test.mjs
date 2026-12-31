import test from 'node:test';
import assert from 'node:assert/strict';

import { buildServer } from '../dist/server.js';
import { InMemoryKeyStore } from '../dist/keystore.js';
import { computeAccessKeyMod11 } from '../dist/engines/nfe.js';

function makeValidKey(model = '55') {
    // SP (35), 2612, Petrobras CNPJ (33000167000101), model, series 001, num 000000123, tpEmis 1, cNF 12345678
    const base43 = `35261233000167000101${model}001000000123112345678`;
    assert.equal(base43.length, 43);
    return `${base43}${computeAccessKeyMod11(base43)}`;
}

const VALID_NFE_KEY = makeValidKey('55');
const SAMPLE_NFE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe${VALID_NFE_KEY}" versao="4.00">
      <ide>
        <cUF>35</cUF>
        <natOp>VENDA DE MERCADORIA</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>123</nNF>
        <dhEmi>2026-12-28T10:15:00-03:00</dhEmi>
        <tpNF>1</tpNF>
        <cMunFG>3550308</cMunFG>
        <tpAmb>1</tpAmb>
        <finNFe>1</finNFe>
      </ide>
      <emit>
        <CNPJ>33000167000101</CNPJ>
        <xNome>PETROLEO BRASILEIRO S A PETROBRAS</xNome>
        <xFant>PETROBRAS</xFant>
        <enderEmit>
          <xLgr>AV REPUBLICA DO CHILE</xLgr>
          <nro>65</nro>
          <xBairro>CENTRO</xBairro>
          <cMun>3304557</cMun>
          <xMun>RIO DE JANEIRO</xMun>
          <UF>RJ</UF>
          <CEP>20031912</CEP>
        </enderEmit>
        <IE>111111111</IE>
        <CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>00000000000191</CNPJ>
        <xNome>BANCO DO BRASIL SA</xNome>
        <indIEDest>1</indIEDest>
        <email>fiscal@example.com</email>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>SKU-001</cProd>
          <cEAN>7891234567895</cEAN>
          <xProd>NOTEBOOK CORPORATIVO &amp; DOCK</xProd>
          <NCM>84713019</NCM>
          <CFOP>5102</CFOP>
          <uCom>UN</uCom>
          <qCom>2.0000</qCom>
          <vUnCom>5000.00</vUnCom>
          <vProd>10000.00</vProd>
        </prod>
        <imposto>
          <vTotTrib>1850.00</vTotTrib>
          <ICMS>
            <ICMS00>
              <orig>0</orig>
              <CST>00</CST>
              <vBC>10000.00</vBC>
              <pICMS>18.00</pICMS>
              <vICMS>1800.00</vICMS>
            </ICMS00>
          </ICMS>
          <PIS>
            <PISAliq><CST>01</CST><vBC>10000.00</vBC><pPIS>1.65</pPIS><vPIS>165.00</vPIS></PISAliq>
          </PIS>
          <COFINS>
            <COFINSAliq><CST>01</CST><vBC>10000.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>760.00</vCOFINS></COFINSAliq>
          </COFINS>
          <IBSCBS>
            <CST>000</CST>
            <cClassTrib>000001</cClassTrib>
            <gIBSCBS>
              <vBC>10000.00</vBC>
              <gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>10.00</vIBSUF></gIBSUF>
              <gIBSMun><pIBSMun>0.00</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun>
              <gCBS><pCBS>0.90</pCBS><vCBS>90.00</vCBS></gCBS>
            </gIBSCBS>
          </IBSCBS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vBC>10000.00</vBC>
          <vICMS>1800.00</vICMS>
          <vProd>10000.00</vProd>
          <vPIS>165.00</vPIS>
          <vCOFINS>760.00</vCOFINS>
          <vNF>10000.00</vNF>
          <vTotTrib>1850.00</vTotTrib>
        </ICMSTot>
        <IBSCBSTot>
          <vBCIBSCBS>10000.00</vBCIBSCBS>
          <gIBS><vIBS>10.00</vIBS></gIBS>
          <gCBS><vCBS>90.00</vCBS></gCBS>
        </IBSCBSTot>
      </total>
      <transp><modFrete>0</modFrete></transp>
      <pag><detPag><tPag>17</tPag><vPag>10000.00</vPag></detPag></pag>
    </infNFe>
  </NFe>
  <protNFe versao="4.00">
    <infProt>
      <chNFe>${VALID_NFE_KEY}</chNFe>
      <dhRecbto>2026-12-28T10:15:02-03:00</dhRecbto>
      <nProt>135260000123456</nProt>
      <cStat>100</cStat>
      <xMotivo>Autorizado o uso da NF-e</xMotivo>
    </infProt>
  </protNFe>
</nfeProc>`;

const TEST_KEY = 'test-key-nfe-bcb-123';

test('Gateway NF-e & BCB endpoints + auth + XXE protection', async () => {
    const app = await buildServer({ keyStore: new InMemoryKeyStore(`${TEST_KEY}:unlimited`) });

    try {
        // 1. Auth negative control
        const unauth = await app.inject({ method: 'GET', url: `/v1/nfe/validate-key/${VALID_NFE_KEY}` });
        assert.equal(unauth.statusCode, 401);

        // 2. Access key Mod-11 validator (valid + invalid)
        const keyOk = await app.inject({
            method: 'GET',
            url: `/v1/nfe/validate-key/${VALID_NFE_KEY}`,
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(keyOk.statusCode, 200);
        const keyJson = keyOk.json();
        assert.equal(keyJson.valid, true);
        assert.equal(keyJson.uf, 'SP');
        assert.equal(keyJson.model, '55');
        assert.equal(keyJson.issuerCnpjValid, true);
        assert.equal(keyJson.number, 123);

        const badKey = `${VALID_NFE_KEY.slice(0, 43)}${(Number(VALID_NFE_KEY[43]) + 1) % 10}`;
        const keyBad = await app.inject({
            method: 'GET',
            url: `/v1/nfe/validate-key/${badKey}`,
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(keyBad.statusCode, 200);
        assert.equal(keyBad.json().valid, false);

        // 3. Parse NF-e XML via raw application/xml (including IBS/CBS Tax Reform)
        const parsedRaw = await app.inject({
            method: 'POST',
            url: '/v1/nfe/parse',
            headers: { 'x-api-key': TEST_KEY, 'content-type': 'application/xml' },
            payload: SAMPLE_NFE_XML,
        });
        assert.equal(parsedRaw.statusCode, 200);
        const doc = parsedRaw.json();
        assert.equal(doc.documentType, 'NF-e');
        assert.equal(doc.accessKey, VALID_NFE_KEY);
        assert.equal(doc.issuer.cnpj, '33000167000101');
        assert.equal(doc.itemCount, 1);
        assert.equal(doc.items[0].description, 'NOTEBOOK CORPORATIVO & DOCK');
        assert.equal(doc.items[0].taxes.icms.value, 1800);
        assert.equal(doc.items[0].taxes.taxReformIbsCbs.cbsValue, 90);
        assert.equal(doc.totals.taxReform.vIBS, 10);
        assert.equal(doc.totals.taxReform.vCBS, 90);
        assert.equal(doc.payments.methods[0].method, 'Pagamento Instantâneo (PIX)');
        assert.equal(doc.protocol.statusCode, '100');
        assert.equal(doc.warnings.length, 0);

        // 4. Parse NF-e XML -> CSV output
        const parsedCsv = await app.inject({
            method: 'POST',
            url: '/v1/nfe/parse?format=csv',
            headers: { 'x-api-key': TEST_KEY, 'content-type': 'application/json' },
            payload: { xml: SAMPLE_NFE_XML },
        });
        assert.equal(parsedCsv.statusCode, 200);
        assert.match(parsedCsv.headers['content-type'], /text\/csv/);
        assert.match(parsedCsv.body, /NOTEBOOK CORPORATIVO & DOCK/);
        assert.match(parsedCsv.body, /,90(\r\n|$)/);

        // 5. XXE protection test (MUST reject <!DOCTYPE with 400)
        const xxe = await app.inject({
            method: 'POST',
            url: '/v1/nfe/parse',
            headers: { 'x-api-key': TEST_KEY, 'content-type': 'application/xml' },
            payload: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><NFe>&xxe;</NFe>',
        });
        assert.equal(xxe.statusCode, 400);

        // 6. BCB business days & Brazilian holidays (including Consciencia Negra)
        const holidays2026 = await app.inject({
            method: 'GET',
            url: '/v1/bcb/business-days?year=2026',
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(holidays2026.statusCode, 200);
        const hJson = holidays2026.json();
        assert.ok(hJson.holidays.some((h) => h.date === '2026-11-20'));
        assert.ok(hJson.holidays.some((h) => h.date === '2026-04-03')); // Good Friday 2026

        const addBiz = await app.inject({
            method: 'GET',
            url: '/v1/bcb/business-days?startDate=2026-12-24&addDays=2',
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(addBiz.statusCode, 200);
        assert.equal(addBiz.json().resultDate, '2026-12-29'); // skips 25 (Natal), 26-27 (weekend), counts 28 & 29

        // 7. Live BCB official APIs: indicators, series, PTAX, monetary correction
        const indicators = await app.inject({
            method: 'GET',
            url: '/v1/bcb/indicators',
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(indicators.statusCode, 200);
        const ind = indicators.json();
        assert.ok(ind.indicators.selicTargetAnnualPct.value > 0);
        assert.ok(typeof ind.indicators.ipca.accumulated12mPct === 'number');
        assert.ok(ind.indicators.ptaxUsdBrl.sellRate > 3);

        const correction = await app.inject({
            method: 'GET',
            url: '/v1/bcb/monetary-correction?amount=10000&index=ipca&startDate=2026-01-01&endDate=2026-11-30&interestMonthlyPct=1',
            headers: { 'x-api-key': TEST_KEY },
        });
        assert.equal(correction.statusCode, 200);
        const corr = correction.json();
        assert.ok(corr.monthsApplied >= 10);
        assert.ok(corr.correctedAmount > 10000);
        assert.ok(corr.totalAmount > corr.correctedAmount);
    } finally {
        await app.close();
    }
});
