'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const A=require(path.join(root,'dist/compiled/src/core/predictive-sketchbook-integration.js'));

function manifest(){
  return {
    schema:'predictive-sketchbook-integration/v1',
    product:{
      name:'Predictive Sketchbook',package:'predictive-sketchbook',version:'0.1.0',
      role:'visual-asset-review-publication',boundary_status:'supported-by-provider-free-stage-a',
      generation_quality_status:'not-benchmarked'
    },
    source_identity:{
      kind:'integration-relevant-source/v1',algorithm:'sha256',sha256:'a'.repeat(64),
      manifest_schema_sha256:'b'.repeat(64),
      files:[{path:'sketchbook/packages.py',sha256:'c'.repeat(64)}]
    },
    contracts:[
      {name:'asset-package/v1',direction:'output',status:'frozen-v1-semantics',schema_path:'schemas/asset-package.schema.json',schema_sha256:'d'.repeat(64)},
      {name:'work-order/v1',direction:'input',status:'implemented',schema_path:'schemas/work-order.schema.json',schema_sha256:'e'.repeat(64)},
      {name:'asset-readiness/v1',direction:'output-metadata',status:'implemented-optional',schema_path:null,schema_sha256:null}
    ],
    capabilities:[
      {id:'asset.package.publish',status:'accepted',requires:['approved-anchor']},
      {id:'anchor.generate',status:'implemented-unbenchmarked',requires:['provider-profile','explicit-authorization']}
    ],
    provider_profiles:[
      {id:'openai',kind:'external',scope:['anchor.generate'],required:false,quality_status:'not-benchmarked'}
    ],
    outputs:[
      {id:'project-snapshot',format:'.pskb',status:'implemented'},
      {id:'asset-package',format:'.sketchasset',status:'accepted'}
    ],
    dependencies:{core:['python','pydantic'],optional:['ffmpeg'],organization_runtime:[]},
    acceptance:[
      {id:'provider-free-value-stage-a',status:'accepted',identity:'f'.repeat(40),scope:'asset review/publication'},
      {id:'live-generation-stage-b',status:'not-run',identity:null,scope:'generation quality'}
    ],
    non_goals:['multi-scene video production','organization registry authority']
  };
}

test('Sketchbook adapter produces non-authoritative observation',async()=>{
  const result=await A.adaptPredictiveSketchbookIntegration(JSON.stringify(manifest()),'2026-09-30T13:45:00Z');
  assert.equal(result.format,'nobodyworld.topology.predictive-sketchbook-observation');
  assert.equal(result.sourceKey,'product:predictive-sketchbook');
  assert.equal(result.resource.observedRevision,'a'.repeat(64));
  assert.equal(result.resource.version,'0.1.0');
  assert.deepEqual(result.resource.roles,['visual-asset-review-publication']);
  assert.deepEqual(result.resource.capabilities,['asset.package.publish','anchor.generate']);
  assert.deepEqual(result.resource.inputs,['work-order/v1']);
  assert.ok(result.resource.outputs.includes('asset-package/v1'));
  assert.ok(result.resource.outputs.includes('asset-package'));
  assert.equal(result.resource.readiness,'unknown');
  assert.equal(result.resource.generationQuality,'not-benchmarked');
  assert.equal(result.resource.organizationSelected,false);
  assert.equal(result.resource.authority,'observed-product-evidence');
  assert.deepEqual(result.relations,[]);
  assert.equal(result.resource.acceptedEvidence.issue,4);
  assert.equal(result.resource.acceptedEvidence.implementationRevision,'f'.repeat(40));
});

test('Sketchbook adapter fails closed on authority, identity and evidence drift',async()=>{
  for(const mutate of [
    x=>x.schema='predictive-sketchbook-integration/v2',
    x=>x.product.role='video-production',
    x=>x.dependencies.organization_runtime.push('topology'),
    x=>x.provider_profiles[0].required=true,
    x=>x.source_identity.files[0].path='../escape.py',
    x=>x.capabilities.push({...x.capabilities[0]}),
    x=>x.acceptance[0].status='not-run'
  ]){
    const value=manifest();mutate(value);
    await assert.rejects(A.adaptPredictiveSketchbookIntegration(JSON.stringify(value),'2026-09-30T13:45:00Z'));
  }
});

test('Sketchbook adapter preserves explicit generation benchmark disposition',async()=>{
  for(const status of ['not-benchmarked','benchmarked-supported','benchmarked-not-supported']){
    const value=manifest();value.product.generation_quality_status=status;
    value.provider_profiles[0].quality_status=status;
    if(status!=='not-benchmarked'){
      value.acceptance[1].status='accepted';
      value.acceptance[1].identity='1'.repeat(40);
    }
    const result=await A.adaptPredictiveSketchbookIntegration(JSON.stringify(value),'2026-09-30T13:45:00Z');
    assert.equal(result.resource.generationQuality,status);
  }
});

test('Sketchbook adapter requires explicit deterministic observation time',async()=>{
  await assert.rejects(A.adaptPredictiveSketchbookIntegration(JSON.stringify(manifest()),'now'));
});
