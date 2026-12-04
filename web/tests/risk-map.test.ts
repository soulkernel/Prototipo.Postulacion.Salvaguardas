import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdir,writeFile } from 'node:fs/promises';
import { emptyPayload,newActivity,newRisk } from '../src/lib/domain';
import { RiskOverview } from '../src/components/risk-overview';
import { riskMapEntries,riskCellCodes } from '../src/lib/risk-map';
import { readableRiskMapPdf } from '../src/lib/risk-map-pdf';

function fixture() {
 const p=emptyPayload();
 p.concept.risk_register=Array.from({length:4},(_,i)=>({id:crypto.randomUUID(),dimension:i===3?'social' as const:'environmental' as const,name:`Riesgo ficticio ${i+1}`}));
 p.activities=Array.from({length:2},(_,a)=>({...newActivity(),title:`Actividad ${a+1}`,risks:p.concept.risk_register!.map(source=>({...newRisk(),source_id:source.id,dimension:source.dimension,name:source.name,probability:3,severity:3,residual_probability:1,residual_severity:2}))}));
 return p;
}
test('all 25 cells show scores separately from linked risk codes and assessment counts',()=>{
 const p=fixture();
 for(const locale of ['es','en'] as const){
   const html=renderToStaticMarkup(createElement(RiskOverview,{payload:p,locale}));
   const values=[...html.matchAll(/class="risk-cell-score"[^>]*>(\d+)</g)].map(m=>Number(m[1]));
   assert.deepEqual(values,[5,4,3,2,1].flatMap(s=>[1,2,3,4,5].map(prob=>prob*s)));
   assert.match(html,/<strong>RA-1<\/strong>/);assert.match(html,/<strong>RA-2<\/strong>/);
   assert.match(html,/8 (evaluaciones|assessments)/);assert.match(html,/\+2 (más|more)/);
 }
 assert.deepEqual(riskCellCodes(riskMapEntries(p)),['RA-1','RA-2','RA-3','RS-1']);
 assert.deepEqual(riskMapEntries(p,true).map(e=>e.score),Array(8).fill(2));
 assert.equal(riskMapEntries(p).filter(e=>e.code==='RA-1').length,2);
});
test('risk map PDF fits one page with values, dense cells, bilingual guide and residual scores',async()=>{
 await mkdir('.test-artifacts/risk-map',{recursive:true});
 for(const locale of ['es','en'] as const)for(const residual of [false,true]) {
   const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
   const block=readableRiskMapPdf(riskMapEntries(fixture(),residual),locale,residual,font,bold);
   assert.ok(block.height<720,`${locale}: ${block.height}`);
   const page=pdf.addPage([595.28,841.89]);block.draw(page,790);
   await writeFile(`.test-artifacts/risk-map/codes-${locale}-${residual?'residual':'initial'}.pdf`,await pdf.save());
 }
});
