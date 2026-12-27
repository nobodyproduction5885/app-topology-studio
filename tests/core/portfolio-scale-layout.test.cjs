const{test}=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');const root=path.resolve(__dirname,'../..'),base=path.join(root,'dist/compiled/src/core');const M=require(base+'/model.js'),L=require(base+'/layout.js'),J=require(base+'/json.js');

function portfolio(count=108){const w=M.newWorkspace('Large portfolio fixture');for(let i=0;i<count;i++)w.model.items.push({id:`repo:${String(i).padStart(3,'0')}`,kind:'resource',resourceType:'repository',label:`Repository ${i}`,lifecycle:'unknown',sourceRefs:[]});return w;}

test('portfolio-scale disconnected resources pack across rows instead of one vertical lane',()=>{
 const w=portfolio(),positions=L.computeLayout(w,'connections');assert.equal(positions.length,108);
 const xs=new Set(positions.map(p=>p.x)),ys=positions.map(p=>p.y),maxY=Math.max(...ys),minY=Math.min(...ys);
 assert.ok(xs.size>=6,`expected multiple packed columns, got ${xs.size}`);
 assert.ok(maxY-minY<3000,`expected bounded packed height, got ${maxY-minY}`);
 assert.deepEqual(positions,L.computeLayout(w,'connections'));
});

test('largest connected component is packed as a graph before isolated resources without semantic mutation',async()=>{
 const w=portfolio(20);for(let i=0;i<6;i++)w.model.relations.push({id:`edge:${i}`,kind:'transfers',from:{itemId:`repo:${String(i).padStart(3,'0')}`},to:{itemId:`repo:${String(i+1).padStart(3,'0')}`},sourceRefs:[]});
 const before=await J.semanticDigest(w),positions=L.computeLayout(w,'connections'),connected=positions.filter(p=>Number(p.itemId.slice(-3))<7);
 assert.ok(Math.max(...connected.map(p=>p.x))-Math.min(...connected.map(p=>p.x))>280);
 assert.equal(await J.semanticDigest(w),before);
});
