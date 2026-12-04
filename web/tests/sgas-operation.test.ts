import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeSgasOperation, sgasOperationError, type SgasOperationStage } from '../src/lib/sgas-operation';
import { currentSgasDocument, emptySgasExperience, sgasAnswerKeys, sgasSource, type SgasDocument } from '../src/lib/sgas-experience';

function scenario() {
  const concept={title:'Prueba',applicant_type:'individual',sgas_experience:{...emptySgasExperience(),...Object.fromEntries(sgasAnswerKeys.map(k=>[k,false]))}};
  const document={id:crypto.randomUUID(),kind:'sgas_experience',file_name:'test.pdf',created_at:new Date().toISOString(),generated_locale:'es',generation_source:sgasSource(concept)};
  const events:string[]=[];
  const options={
    waitForSave:async()=>{events.push('autosave');},
    save:async()=>{events.push('save');return {ok:true as const,revision:8};},
    saved:(r:number)=>{events.push(`saved:${r}`);},
    attach:async(r:number)=>{events.push(`attach:${r}`);return {document};},
    matches:(d:SgasDocument)=>Boolean(currentSgasDocument(concept,[d],'es')),
    progress:(stage:SgasOperationStage)=>{events.push(stage);},
  };
  return {options,events,document,concept};
}
test('SGAS waits for autosave and confirms answers before generating the exact attachment',async()=>{
  const s=scenario();
  assert.equal((await completeSgasOperation(s.options) as {document:typeof s.document}).document.id,s.document.id);
  assert.deepEqual(s.events,['saving','autosave','save','saved:8','generating','attach:8','complete']);
});
test('failed or unconfirmed saving never invokes attachment generation or claims answers saved',async()=>{
  for(const save of [async()=>({ok:false as const,error:'GLF_VERSION_CONFLICT'}),async()=>{throw Error('offline');},async()=>({ok:true as const,revision:NaN})]) {
    const s=scenario(), result=await completeSgasOperation({...s.options,save});
    assert.ok('saved' in result);assert.equal(result.saved,false);
    assert.ok(!s.events.some(e=>e.startsWith('attach:')||e.startsWith('saved:')));
  }
});
test('lost attachment responses preserve confirmed save and permit recovery',async()=>{
  const s=scenario();
  const failed=await completeSgasOperation({...s.options,attach:async()=>{throw Error('offline');}});
  assert.deepEqual(failed,{error:'GLF_SGAS_CONNECTION',saved:true});
  const recovered=await completeSgasOperation({...s.options,save:async()=>({ok:true,revision:8})});
  assert.ok('document' in recovered);assert.equal(recovered.document.id,s.document.id);
});
test('responses for stale answers or another language cannot confirm completion',async()=>{
  const s=scenario();
  for(const document of [{...s.document,generated_locale:'en'},{...s.document,generation_source:sgasSource({...s.concept,title:'Changed'})}]) {
    assert.deepEqual(await completeSgasOperation({...s.options,attach:async()=>({document})}),{error:'GLF_SGAS_UNCONFIRMED',saved:true});
  }
  assert.equal(currentSgasDocument(s.concept,[s.document],'en'),undefined);
});
test('bilingual failures explain recovery without claiming an unconfirmed save or requesting a reload',()=>{
  for(const es of [true,false])for(const code of ['GLF_SAVE_CONNECTION','GLF_SAVE_UNCONFIRMED','GLF_SGAS_SESSION','GLF_SGAS_PDF_FAILED','GLF_SGAS_UPLOAD_FAILED','GLF_SGAS_REGISTER_FAILED']){
    const message=sgasOperationError(code,es);assert.ok(message);assert.doesNotMatch(message,/volver a abrir|reload|respuestas se conservan/i);
  }
});
