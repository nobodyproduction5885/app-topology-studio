/** Verify retained outputs against the recorded build AND the actual source inputs. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function safeFile(root,relative){
  if(typeof relative!=='string'||relative.includes('\\')||relative.startsWith('/')||relative.split('/').some(p=>!p||p==='.'||p==='..'))throw new Error('Invalid artifact inventory path.');
  let target=root;
  for(const part of relative.split('/')){target=path.join(target,part);const stat=await fs.lstat(target);if(stat.isSymbolicLink())throw new Error('Artifact inventory traverses a link.');}
  if(!(await fs.stat(target)).isFile())throw new Error('Artifact inventory expects a file.');
  return target;
}
export async function verifyArtifact(root){
  const recordFile=await safeFile(root,'dist/build-record.json');
  const bytes=await fs.readFile(recordFile);const record=JSON.parse(bytes);
  if(record.format!=='topology-build-record'||record.version!==1||!Array.isArray(record.sources)||!record.sources.length||!Array.isArray(record.files)||!record.files.length)throw new Error('Missing source-bound artifact inventory.');
  if(digest(JSON.stringify(record.sources))!==record.sourceDigest)throw new Error('Build source inventory digest mismatch.');
  for(const [collection,base] of [[record.sources,root],[record.files,path.join(root,'dist')]]){
    const seen=new Set();
    for(const row of collection){if(seen.has(row.path))throw new Error('Duplicate artifact inventory path.');seen.add(row.path);const data=await fs.readFile(await safeFile(base,row.path));if(!/^[0-9a-f]{64}$/.test(row.sha256)||digest(data)!==row.sha256||(row.bytes!==undefined&&row.bytes!==data.length))throw new Error('STALE_ARTIFACT: '+row.path);}
  }
  return {sourceDigest:record.sourceDigest,buildRecordSHA256:digest(bytes),builtFiles:record.files.length};
}
