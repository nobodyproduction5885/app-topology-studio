#!/usr/bin/env node
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require=createRequire(import.meta.url);

function usage(){
  console.error('Usage: node scripts/accept-predictive-sketchbook-integration.mjs INPUT.json OBSERVED_AT_UTC');
  process.exitCode=2;
}
const [input,observedAt]=process.argv.slice(2);
if(!input||!observedAt){usage();}else{
  const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
  const modulePath=path.join(root,'dist/compiled/src/core/predictive-sketchbook-integration.js');
  if(!fs.existsSync(modulePath)){
    console.error('Build Topology first: node scripts/build.mjs');
    process.exitCode=2;
  }else{
    const adapter=require(modulePath);
    const text=fs.readFileSync(input,'utf8');
    try{
      const result=await adapter.adaptPredictiveSketchbookIntegration(text,observedAt);
      process.stdout.write(JSON.stringify(result,null,2)+'\n');
    }catch(error){
      console.error(error?.message??String(error));
      process.exitCode=1;
    }
  }
}
