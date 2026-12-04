import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { mkdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
const web = resolve(import.meta.dirname, ".."),
  require = createRequire(resolve(web, "package.json"));
const out = resolve(
  web,
  "node_modules/.cache",
  `m05-server-${crypto.randomUUID()}.cjs`,
);
const { NextRequest } = require("next/server");
let api;
before(async () => {
  await mkdir(resolve(web, "node_modules/.cache"), { recursive: true });
  const stubs = {
    "@/lib/data": `export async function getViewer(){return globalThis.__M05.viewer} export async function requireViewer(){if(!globalThis.__M05.viewer)throw Error('unauthorized');return globalThis.__M05.viewer}`,
    "next/navigation": `export function redirect(){throw Error('Redirect blocked in QA')}`,
    "next/cache": `export function revalidatePath(){}`,
  };
  await build({
    stdin: {
      contents: `export {POST} from './src/app/api/files/route'; export {saveDraft,submitDraft,prepareDocuments,removePartner} from './src/app/applicant/actions'; export {emptyPayload,newActivity} from './src/lib/domain'; export {emptySgasExperience,sgasSource} from './src/lib/sgas-experience'; export {finalizeSgasExperience} from './src/app/applicant/sgas-actions';`,
      resolveDir: web,
      loader: "ts",
    },
    outfile: out,
    bundle: true,
    platform: "node",
    format: "cjs",
    tsconfig: resolve(web, "tsconfig.json"),
    external: ["next/server"],
    plugins: [
      {
        name: "m05-isolated-viewer",
        setup(b) {
          b.onResolve(
            { filter: /^(@\/lib\/data|next\/(cache|navigation))$/ },
            (a) => ({ path: a.path, namespace: "qa" }),
          );
          b.onLoad({ filter: /.*/, namespace: "qa" }, (a) => ({
            contents: stubs[a.path],
            loader: "js",
          }));
        },
      },
    ],
  });
  api = require(out);
});
after(async () => {
  delete globalThis.__M05;
  await unlink(out);
});
const appId = "00000000-0000-4000-8000-000000000601",
  partnerId = "11111111-1111-4111-8111-111111111111";
const letter = "partner_letter_" + partnerId.replaceAll("-", "");

test("result save/prepare/submit use the stored application stage and retain detailed values", async()=>{
 const state=fixture(); state.app.stage=1;
 const id=crypto.randomUUID(),objective=crypto.randomUUID();
 Object.assign(state.app.payload.concept,{strategic_alignment:{version:"pg2030-ods-general-v3",objectives:[{id:crypto.randomUUID(),kind:"general",text:"Objetivo general QA",plan:["E1"],ods:[14],glf:[]},{id:objective,kind:"specific",text:"Objetivo local",plan:[],ods:[],glf:[]}]},project_results:[{id,objective_id:objective,result:"Entregables QA",indicator:"",target:null,unit:"",other_unit:"",evidence:""}]});
 const p=state.app.payload;
 p.activities[0].objective_ids=[objective];
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);
 assert.doesNotMatch(state.savedPayload.concept.results,/Indicador|Meta|Evidencia/);
 const first=await api.prepareDocuments(appId,0);
 assert.notEqual(first.error,"GLF_REQUIRED:result_1");
 await api.submitDraft(appId,0);
 state.app.stage=2;
 assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:result_1"});
 assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:"GLF_REQUIRED:result_1"});
 assert.equal((await api.saveDraft(appId,0,p)).ok,true); // Incomplete phase-two drafts remain saveable.
 assert.match(state.savedPayload.concept.results,/Meta propuesta/);
 Object.assign(p.concept.project_results[0],{indicator:"Indicador conservado",target:15,unit:"products",evidence:"Registro conservado"});
 state.app.stage=1;
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);
 assert.deepEqual(state.savedPayload.concept.project_results,p.concept.project_results);
 assert.doesNotMatch(state.savedPayload.concept.results,/Indicador conservado|Registro conservado/);
 p.concept.project_results[0].objective_id="";
 assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:result_1"});
});
test("actual partner-removal action validates IDs and reports Storage failure before finalization", async()=>{
 const state=fixture(),calls=[];
 assert.deepEqual(await api.removePartner('bad',0,partnerId),{ok:false,error:'GLF_INVALID_PAYLOAD',pending:false});
 assert.deepEqual(await api.removePartner(appId,-1,partnerId),{ok:false,error:'GLF_INVALID_PAYLOAD',pending:false});
 assert.equal(state.registerCount,0);
 let fail=true;
 state.viewer.db.rpc=async(name)=>{calls.push(name);return {data:name==='begin_remove_partner'?{done:false,paths:['confirmed-letter.pdf']}:{revision:1,payload:state.app.payload},error:null}};
 state.viewer.db.storage.from=()=>({remove:async paths=>{assert.deepEqual(paths,['confirmed-letter.pdf']);return {error:fail?{message:'offline'}:null}}});
 assert.deepEqual(await api.removePartner(appId,0,partnerId),{ok:false,error:'GLF_DELETE_FILES_PENDING',pending:true});
 assert.deepEqual(calls,['begin_remove_partner']);
 fail=false;assert.equal((await api.removePartner(appId,0,partnerId)).ok,true);
 assert.deepEqual(calls,['begin_remove_partner','begin_remove_partner','finish_remove_partner']);
});

test("actual monitoring save/prepare/submit preserve structured/legacy data and block broken links",async()=>{
 const state=fixture(),p=state.app.payload,oid=crypto.randomUUID();state.app.stage=1;
 p.concept.strategic_alignment={version:"pg2030-ods-general-v3",objectives:[{id:crypto.randomUUID(),kind:"general",text:"Propósito",plan:["E1"],ods:[14],glf:[]},{id:oid,kind:"specific",text:"Objetivo medible",plan:[],ods:[],glf:[]}]};
 p.activities[0].objective_ids=[oid];
 p.concept.monitoring_plan=[{id:crypto.randomUUID(),parameter:"activity",reference_id:p.activities[0].id,indicator:"Número de revisiones",strategy:"Revisar registros"}];
 const raw=p.concept.monitoring;
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(state.savedPayload.concept.monitoring_plan,p.concept.monitoring_plan);assert.equal(state.savedPayload.concept.monitoring,raw);
 p.concept.monitoring="";assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.equal(state.savedPayload.concept.monitoring,"");assert.ok((await api.prepareDocuments(appId,0)).id);
 p.concept.monitoring_plan[0].reference_id=crypto.randomUUID();
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:monitoring_1"});assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:"GLF_REQUIRED:monitoring_1"});
 p.concept.monitoring_plan[0].indicator="";assert.equal((await api.saveDraft(appId,0,p)).ok,true);
 p.concept.monitoring_plan[0].target=42;assert.deepEqual(await api.saveDraft(appId,0,p),{ok:false,error:"GLF_INVALID_PAYLOAD"});
});
function fixture() {
  const payload = api.emptyPayload();
  Object.assign(payload.concept, {
    applicant_type: "organization",
    project_type: "research",
    province: "Galápagos",
    city: "Puerto Ayora",
    project_islands: ["Santa Cruz"],
    phone: "+593991234567",
    summary: "Resumen",
    monitoring: "Seguimiento narrativo ficticio",
    sustainability: "Sostenibilidad narrativa ficticia",
    partner_organizations: [{ id: partnerId, name: "Socio A", support: "Apoyo técnico ficticio" }],
    associated_organizations: ["Socio A"],
    partners: "1. Socio A",
  });
  delete payload.concept.project_results;
  delete payload.concept.strategic_alignment;
  const activity = api.newActivity();
  activity.title = "Actividad";
  activity.description = "Descripción";
  payload.activities = [activity];
  Object.assign(payload.concept,{requested_amount:10000,cofinance_amount:0,summary_budget:{version:"glf-summary-v1",currency:"USD",entries:[{activity_id:activity.id,goods:1000000,services:0,consultancies:0,fees:0}],administrative:0,other_remuneration:0,sgas:0}});

  const objective = crypto.randomUUID();
  payload.concept.strategic_alignment = {version:"pg2030-ods-general-v3",objectives:[
    {id:crypto.randomUUID(),kind:"general",text:"Propósito ficticio",plan:["E1"],ods:[14],glf:[]},
    {id:objective,kind:"specific",text:"Objetivo específico ficticio",plan:[],ods:[],glf:[]}
  ]};
  activity.objective_ids = [objective];
  payload.concept.monitoring_plan = [{id:crypto.randomUUID(),parameter:"activity",reference_id:activity.id,indicator:"Avance ficticio",strategy:"Revisar registros ficticios"}];
  payload.concept.sgas_experience={...api.emptySgasExperience(),...Object.fromEntries(["manual_reviewed","exclusions_confirmed","human_rights_involved","international_standards","environmental_assessments","environmental_social_experts","gender_experts","internal_staff","external_staff","external_expertise"].map(k=>[k,false]))};
  const state = {
    app: {
      payload,
      rules_snapshot: { required_attachments: [], summary_word_limit: 500, themes: [{id:"research",label_es:"Investigación",label_en:"Research"}] },
      stage: 2,
      revision: 0,
    },
    docs: [],
    objects: new Map(),
    uploadCount: 0,
    registerCount: 0,
    submitCount: 0,
    failUpload: false,
    failLoad: false,
    viewer: null,
  };
  state.sgasDoc={id:crypto.randomUUID(),kind:"sgas_experience",file_name:"QA-SGAS.pdf",created_at:new Date().toISOString(),generation_source:api.sgasSource(payload.concept),generated_locale:"es"};
  class Query {
    constructor(table) {
      this.table = table;
      this.filters = [];
      this.kinds = null;
    }
    select() {
      return this;
    }
    eq(k, v) {
      this.filters.push([k, v]);
      return this;
    }
    in(k, v) {
      if (k === "kind") this.kinds = v;
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    async maybeSingle() {
      if (this.table === "applications")
        return { data: state.app, error: null };
      if (this.table === "application_documents")
        return {
          data: state.docs.find((d) =>
            this.filters.every(([k, v]) => d[k] === v),
          ),
          error: null,
        };
      return { data: null, error: null };
    }
    async single() {
      if (this.table === "prepared_documents")
        return {data:{id:this.filters.find(([k])=>k==="id")[1],created_at:"2026-10-20T00:00:00Z"},error:null};
      return this.maybeSingle();
    }
    then(resolve, reject) {
      return Promise.resolve({
        data: (this.kinds?.includes("sgas_experience") && state.sgasDoc ? [state.sgasDoc,...state.docs] : state.docs).filter(
          (d) => !this.kinds || this.kinds.includes(d.kind),
        ),
        error: null,
      }).then(resolve, reject);
    }
  }
  const db = {
    from: (t) => new Query(t),
    storage: {
      from: () => ({
        upload: async (path, bytes) => {
          state.uploadCount++;
          if (state.failUpload) return { error: { message: "offline" } };
          state.objects.set(path, bytes);
          return { error: null };
        },
        download: async (path) =>
          state.failLoad || !state.objects.has(path)
            ? { data: null, error: { message: "offline" } }
            : { data: new Blob([state.objects.get(path)]), error: null },
      }),
    },
    rpc: async (name, args) => {
      if (name === "save_application") {
        state.savedPayload = structuredClone(args.payload);
        return { data: args.expected_revision + 1, error: null };
      }
      if (name === "submit_application") {
        state.submitCount++;
        return { data: 1, error: null };
      }
      state.registerCount++;
      const doc = {
        id: crypto.randomUUID(),
        kind: args.document_kind,
        file_name: args.original_name,
        storage_path: args.object_path,
        created_at: new Date().toISOString(),
      };
      state.docs.unshift(doc);
      return { data: doc.id, error: null };
    },
  };
  state.viewer = {
    db,
    user: { id: "00000000-0000-4000-8000-000000000602" },
    profile: { role: "applicant" },
  };
  globalThis.__M05 = state;
  return state;
}
function request(kind = letter) {
  const form = new FormData();
  form.set("application_id", appId);
  form.set("kind", kind);
  form.set(
    "file",
    new File(["%PDF-1.4\nCarta QA"], "carta.pdf", { type: "application/pdf" }),
  );
  return new NextRequest("http://localhost/api/files", {
    method: "POST",
    headers: { origin: "http://localhost" },
    body: form,
  });
}

test("M15 actual save action accepts missing contribution and retains old values without copying them into active narratives", async () => {
  const s = fixture();
  const general = { id: crypto.randomUUID(), kind: "general", text: "Conservar hábitats", plan: ["E1"], ods: [14], glf: [] };
  const specific = { id: crypto.randomUUID(), kind: "specific", text: "Restaurar hábitats", plan: [], ods: [], glf: [] };
  s.app.payload.concept.strategic_alignment = { version: "pg2030-ods-general-v3", objectives: [general, specific] };
  assert.equal((await api.saveDraft(appId, 0, s.app.payload)).ok, true);
  assert.equal("contribution" in s.savedPayload.concept.strategic_alignment.objectives[0], false);
  general.contribution = "APORTE_HISTORICO_M15";
  assert.equal((await api.saveDraft(appId, 1, s.app.payload)).ok, true);
  assert.equal(s.savedPayload.concept.strategic_alignment.objectives[0].contribution, "APORTE_HISTORICO_M15");
  for (const key of ["objectives", "alignment", "summary", "results", "beneficiaries"]) assert.doesNotMatch(s.savedPayload.concept[key], /APORTE_HISTORICO_M15/);
});

test("M13 actual save action preserves optional instruments and objective links, including incomplete drafts", async () => {
  const s = fixture();
  const general = { id: crypto.randomUUID(), kind: "general", text: "Conservar hábitats", plan: ["E1"], ods: [14], glf: [], contribution: "Conservación", other_instruments: [{ id: crypto.randomUUID(), name: "", objective: "" }] };
  const specific = { id: crypto.randomUUID(), kind: "specific", text: "Restaurar hábitats", plan: [], ods: [], glf: [], contribution: "" };
  s.app.payload.concept.strategic_alignment = { version: "pg2030-ods-general-v2", objectives: [general, specific] };
  s.app.payload.activities[0].objective_ids = [specific.id];
  assert.equal((await api.saveDraft(appId, 0, s.app.payload)).ok, true);
  assert.deepEqual(s.savedPayload.concept.strategic_alignment.objectives[0].other_instruments, general.other_instruments);
  general.other_instruments[0].name = "Plan ficticio M13";
  general.other_instruments[0].objective = "Objetivo externo ficticio";
  assert.equal((await api.saveDraft(appId, 1, s.app.payload)).ok, true);
  assert.match(s.savedPayload.concept.alignment, /Plan ficticio M13/);
  assert.equal(s.savedPayload.concept.strategic_alignment.objectives[0].id, general.id);
  assert.deepEqual(s.savedPayload.activities[0].objective_ids, [specific.id]);
  general.other_instruments[0].id = "invalid";
  assert.deepEqual(await api.saveDraft(appId, 2, s.app.payload), { ok: false, error: "GLF_INVALID_PAYLOAD" });
});

test("M08 actual save action accepts a missing administrative estimate and preserves an old amount", async () => {
  const s = fixture();
  s.app.stage = 1;
  delete s.app.payload.concept.admin_cost;
  const original = structuredClone(s.app.payload);
  assert.deepEqual(await api.saveDraft(appId, 0, s.app.payload), {ok:true,revision:1});
  assert.equal(s.savedPayload.concept.admin_cost, null);
  assert.deepEqual(s.app.payload, original);
  s.app.payload.concept.admin_cost = 987.65;
  assert.deepEqual(await api.saveDraft(appId, 1, s.app.payload), {ok:true,revision:2});
  assert.equal(s.savedPayload.concept.admin_cost, 987.65);
});
test("M05 actual upload route rejects unknown/removed partner and failed upload; registers only successful linked file", async () => {
  const s = fixture();
  const unknown = "partner_letter_" + crypto.randomUUID().replaceAll("-", "");
  assert.equal((await api.POST(request(unknown))).status, 409);
  assert.equal(s.uploadCount, 0);
  assert.equal(s.registerCount, 0);
  s.failUpload = true;
  assert.equal((await api.POST(request())).status, 403);
  assert.equal(s.registerCount, 0);
  s.failUpload = false;
  const response = await api.POST(request());
  assert.equal(response.status, 200);
  const doc = await response.json();
  assert.equal(doc.kind, letter);
  assert.equal(s.registerCount, 1);
  s.app.payload.concept.partner_organizations = [];
  assert.equal((await api.POST(request())).status, 409);
  assert.equal(s.registerCount, 1);
});
test("current actions require linked monitoring, preserve legacy text and allow incomplete draft saves", async () => {
  const s=fixture();
  const source=s.app.payload.concept.monitoring;
  delete s.app.payload.concept.monitoring_plan;
  assert.equal((await api.saveDraft(appId,0,s.app.payload)).ok,true);
  assert.equal(s.savedPayload.concept.monitoring,source);
  assert.equal(s.savedPayload.concept.monitoring_plan,undefined);
  assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:monitoring"});
  assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:"GLF_REQUIRED:monitoring"});
  assert.equal(s.submitCount,0);
});

test("M05 actual submit action blocks missing or unreadable individual letter before submit RPC; permits complete or zero-partner flow", async () => {
  const s = fixture();
  let result = await api.submitDraft(appId, 0);
  assert.equal(result.ok, false);
  assert.equal(
    result.error,
    "GLF_PARTNER_LETTER_REQUIRED:" + partnerId.replaceAll("-", ""),
  );
  assert.equal(s.submitCount, 0);
  await api.POST(request());
  s.failLoad = true;
  result = await api.submitDraft(appId, 0);
  assert.equal(result.ok, false);
  assert.match(result.error, /GLF_PARTNER_LETTER_INVALID/);
  assert.equal(s.submitCount, 0);
  s.failLoad = false;
  result = await api.submitDraft(appId, 0);
  assert.equal(result.ok, true);
  assert.equal(s.submitCount, 1);
  s.docs = [];
  s.app.payload.concept.partner_organizations = [];
  s.app.payload.concept.associated_organizations = [];
  s.app.payload.concept.partners = "";
  result = await api.submitDraft(appId, 0);
  assert.equal(result.ok, true);
  assert.equal(s.submitCount, 2);
  delete s.app.payload.concept.partner_organizations;
  s.app.payload.concept.associated_organizations = ["Socio antiguo"];
  s.app.payload.concept.partners = "Socio antiguo";
  result = await api.submitDraft(appId, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "GLF_REQUIRED:partners");
  assert.equal(s.submitCount, 2);
});

test("Sustainability actual actions preserve historical text and reject incomplete associations before completion RPC", async()=>{
 const state=fixture(),p=state.app.payload,oid=crypto.randomUUID();state.app.stage=1;
 p.concept.strategic_alignment={version:"pg2030-ods-general-v3",objectives:[{id:crypto.randomUUID(),kind:"general",text:"Propósito",plan:["E1"],ods:[14],glf:[]},{id:oid,kind:"specific",text:"Objetivo medible",plan:[],ods:[],glf:[]}]};p.activities[0].objective_ids=[oid];
 p.concept.sustainability="Narrativa histórica QA";p.concept.sustainability_plan=[{id:crypto.randomUUID(),references:[{type:"activity",id:p.activities[0].id}],strategy:"Continuidad local",actor_type:"undecided",actor_id:"",actor_name:"",replication:"none",replication_details:"No prevista en esta fase",monitoring_id:""}];
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(state.savedPayload.concept.sustainability_plan,p.concept.sustainability_plan);assert.equal(state.savedPayload.concept.sustainability,"Narrativa histórica QA");
 p.concept.sustainability="";assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.ok((await api.prepareDocuments(appId,0)).id);
 p.concept.sustainability_plan[0].references[0].id=crypto.randomUUID();assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:sustainability_1"});assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:"GLF_REQUIRED:sustainability_1"});
 p.concept.sustainability_plan[0].unknown=true;assert.deepEqual(await api.saveDraft(appId,0,p),{ok:false,error:"GLF_INVALID_PAYLOAD"});
});

test("M07 actual server actions block missing catalogues and foreign or historical topics before preparation/submission RPC", async () => {
  for (const themes of [undefined, []]) {
    const s = fixture();
    s.app.rules_snapshot.themes = themes;
    const original = structuredClone(s.app);
    assert.deepEqual(await api.submitDraft(appId, 0), {ok:false,error:"GLF_CALL_THEMES_REQUIRED"});
    assert.deepEqual(await api.prepareDocuments(appId, 0), {error:"GLF_CALL_THEMES_REQUIRED"});
    assert.equal(s.submitCount, 0);
    assert.equal(s.registerCount, 0);
    assert.deepEqual(s.app, original);
  }
  for (const value of ["education", "Investigación", "Tema histórico"]) {
    const s = fixture();
    s.app.payload.concept.project_type = value;
    assert.equal((await api.submitDraft(appId,0)).error, "GLF_INVALID_PROJECT_THEME");
    assert.equal((await api.prepareDocuments(appId,0)).error, "GLF_INVALID_PROJECT_THEME");
    assert.equal(s.submitCount, 0);
    assert.equal(s.registerCount, 0);
    assert.equal(s.app.payload.concept.project_type, value);
  }
  // With its own catalogue selection, the actual action can reach the mocked RPC.
  for (const id of ["research", "education"]) {
    const s = fixture();
    s.app.payload.concept.project_type = id;
    s.app.rules_snapshot.themes = [{id,label_es:"Tema de prueba",label_en:"Test topic"}];
    Object.assign(s.app.payload.concept, {partner_organizations:[],associated_organizations:[],partners:""});
    assert.equal((await api.submitDraft(appId,0)).ok, true);
    assert.equal(s.submitCount, 1);
  }
});


test("summary budget actual actions retain incomplete drafts and refuse preparation/submission with mismatched totals",async()=>{
 const state=fixture(),p=state.app.payload;state.app.stage=1;
 delete p.concept.summary_budget;assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:summary_budget"});
 p.concept.summary_budget={version:"glf-summary-v1",currency:"USD",entries:[{activity_id:p.activities[0].id,goods:1000001,services:0,consultancies:0,fees:0}],administrative:0,other_remuneration:0,sgas:0};
 assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.deepEqual(await api.prepareDocuments(appId,0),{error:"GLF_REQUIRED:summary_budget_totals"});assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:"GLF_REQUIRED:summary_budget_totals"});
 p.concept.summary_budget.entries[0].goods=1000000;assert.equal((await api.saveDraft(appId,0,p)).ok,true);assert.ok((await api.prepareDocuments(appId,0)).id);
 assert.equal(state.savedPayload.concept.requested_amount,10000);assert.deepEqual(state.savedPayload.concept.summary_budget,p.concept.summary_budget);
});

test("SGAS actual actions require matching generated attachment and reject manual replacement",async()=>{
 const state=fixture();state.app.stage=1;
 assert.ok((await api.prepareDocuments(appId,0)).id);
 state.sgasDoc=null;
 assert.deepEqual(await api.prepareDocuments(appId,0),{error:'GLF_REQUIRED:sgas_document'});
 assert.deepEqual(await api.submitDraft(appId,0),{ok:false,error:'GLF_REQUIRED:sgas_document'});
 const response=await api.POST(request('sgas_experience'));assert.equal(response.status,403);assert.equal(state.uploadCount,0);
 state.app.payload.concept.sgas_experience.human_rights_involved=true;
 assert.equal((await api.saveDraft(appId,0,state.app.payload)).ok,true);
 assert.deepEqual(await api.prepareDocuments(appId,0),{error:'GLF_REQUIRED:sgas_investigation_status'});
});
test("SGAS actual finalization action invokes only the authenticated generator and returns explicit failures without sending the proposal",async()=>{
 const state=fixture();const calls=[];
 state.viewer.db.functions={invoke:async(name,args)=>{calls.push({name,args});return {data:state.sgasDoc,error:null};}};
 let result=await api.finalizeSgasExperience(appId,0,'es');assert.equal(result.document.id,state.sgasDoc.id);assert.equal(calls.length,1);assert.equal(calls[0].name,'sgas-experience');assert.deepEqual(calls[0].args.body,{id:appId,revision:0,locale:'es'});assert.equal(state.submitCount,0);
 result=await api.finalizeSgasExperience(appId,-1,'es');assert.deepEqual(result,{error:'GLF_INVALID_SGAS'});assert.equal(calls.length,1);
 state.viewer.db.functions.invoke=async()=>({data:null,error:{context:Response.json({error:'GLF_VERSION_CONFLICT'})}});
 result=await api.finalizeSgasExperience(appId,0,'es');assert.equal(result.error,'GLF_VERSION_CONFLICT');assert.match(result.reference,/^[a-f0-9-]{36}$/);
 state.viewer.db.functions.invoke=async()=>{throw Error('offline')};assert.equal((await api.finalizeSgasExperience(appId,0,'es')).error,'GLF_SGAS_CONNECTION');
 assert.equal(state.submitCount,0);
});


test("draft retries recover a lost save response only for identical content at the exact next revision",async()=>{
 const s=fixture(), original=s.viewer.db.rpc;
 s.viewer.db.rpc=async(name,args)=>{
  if(name!=="save_application")return original(name,args);
  s.app.payload=structuredClone(args.payload);s.app.revision=args.expected_revision+1;
  return {data:null,error:{message:"network response lost"}};
 };
 assert.deepEqual(await api.saveDraft(appId,0,s.app.payload),{ok:true,revision:1});
 s.viewer.db.rpc=async()=>({data:null,error:{message:"GLF_VERSION_CONFLICT"}});
 const different=structuredClone(s.app.payload);different.concept.title="Different unsaved title";
 assert.equal((await api.saveDraft(appId,0,different)).error,"GLF_VERSION_CONFLICT");
 s.app.revision=2;assert.equal((await api.saveDraft(appId,0,s.app.payload)).error,"GLF_VERSION_CONFLICT");
});

test("SGAS errors distinguish expired sessions, unauthorized roles and invalid generator responses",async()=>{
 const s=fixture(),viewer=s.viewer;globalThis.__M05.viewer=null;
 assert.equal((await api.finalizeSgasExperience(appId,0,'es')).error,'GLF_SGAS_SESSION');
 assert.equal((await api.saveDraft(appId,0,s.app.payload)).error,'GLF_SGAS_SESSION');
 globalThis.__M05.viewer=viewer;s.viewer.profile.role='admin';
 assert.equal((await api.finalizeSgasExperience(appId,0,'es')).error,'GLF_SGAS_FORBIDDEN');
 s.viewer.profile.role='applicant';s.viewer.db.functions={invoke:async()=>({data:null,error:{context:Response.json({error:'GLF_SGAS_FORBIDDEN'},{status:401})}})};
 assert.equal((await api.finalizeSgasExperience(appId,0,'es')).error,'GLF_SGAS_SESSION');
 s.viewer.db.functions.invoke=async()=>({data:{kind:'sgas_experience'},error:null});
 assert.equal((await api.finalizeSgasExperience(appId,0,'es')).error,'GLF_SGAS_UNCONFIRMED');
});
