'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const A=require(path.join(root,'dist/compiled/src/core/ai-video-integration.js'));

function manifest(){
  return {
    schema:'ai-video-integration/v1',
    product:{id:'ai-video',name:'ai-video',roles:['video-production','post-production'],authority:'product-owned capability evidence; not organization policy'},
    engine:{version:'0.11.0',source_sha256:'a'.repeat(64),files:{'composition/integration.py':'b'.repeat(64)},environment:{python:'3.14.6',pillow:'11.3.0',pydantic:'2.11.0'}},
    integration_schema_sha256:'c'.repeat(64),
    capabilities:{schema:'ai-video-capabilities/v1'},
    contracts:[{id:'ai-video-integration/v1',filename:'integration-v1.schema.json',kind:'schema',sha256:'c'.repeat(64),bytes:100,source:'runtime-derived'}],
    operations:[
      {command:'integration',purpose:'emit manifest',mutation:'read-only'},
      {command:'render',purpose:'render production',mutation:'new-output'}
    ],
    interfaces:{inputs:['ai-video-project/v2'],outputs:['ai-video-delivery/v1']},
    dependencies:[{id:'core-python',required_for:['validation'],dependencies:['Python >=3.10'],network_required:false}],
    portability:{
      compiled_playback_requires_authoring_sources:false,network_required:false,model_provider_required:false,
      topology_required:false,org_standards_required:false,build_packages_required:false,
      powershell_toolkit_required:false,shared_database_required:false,runtime_mp4_decoder_required:false,
      source_only_inputs:['source footage']
    },
    accepted_evidence:{
      label:'windows-media-baseline-0.10.0',issue:10,implementation_revision:'e'.repeat(40),
      evidence_path:'evidence/FOOTAGE_BASELINE.md',scope:['accepted'],limitation:'does not self-certify later revisions'
    },
    organization_boundary:{
      organization_authority:false,registry_mutation:false,network_discovery:false,
      consumer_adapter_owner:'consumer',
      standards_status:'product evidence only; shared vocabulary requires normal org acceptance'
    }
  };
}

test('ai-video adapter produces observation without readiness or inferred relations',async()=>{
  const input=JSON.stringify(manifest());
  const result=await A.adaptAiVideoIntegration(input,'2026-09-30T06:30:00Z');
  assert.equal(result.format,'nobodyworld.topology.ai-video-observation');
  assert.equal(result.sourceKey,'product:ai-video');
  assert.equal(result.resource.stableId,'product:ai-video');
  assert.equal(result.resource.observedRevision,'a'.repeat(64));
  assert.deepEqual(result.resource.roles,['video-production','post-production']);
  assert.deepEqual(result.resource.capabilities,['integration','render']);
  assert.equal(result.resource.readiness,'unknown');
  assert.equal(result.resource.organizationSelected,false);
  assert.equal(result.resource.authority,'observed-product-evidence');
  assert.deepEqual(result.relations,[]);
  assert.equal(result.resource.acceptedEvidence.implementationRevision,'e'.repeat(40));
  assert.ok(result.warnings.every(x=>typeof x==='string'));
});

test('ai-video adapter fails closed on schema, authority, network and duplicate operations',async()=>{
  for(const mutate of [
    x=>x.schema='ai-video-integration/v2',
    x=>x.organization_boundary.organization_authority=true,
    x=>x.portability.network_required=true,
    x=>x.dependencies[0].network_required=true,
    x=>x.operations.push({...x.operations[0]}),
    x=>x.product.hidden='not allowed',
    x=>x.contracts[0].sha256='f'.repeat(64)
  ]){
    const value=manifest();mutate(value);
    await assert.rejects(A.adaptAiVideoIntegration(JSON.stringify(value),'2026-09-30T06:30:00Z'));
  }
});

test('ai-video adapter requires explicit deterministic observation time',async()=>{
  await assert.rejects(A.adaptAiVideoIntegration(JSON.stringify(manifest()),'now'));
});
