'use strict';
// No network access or captured repository data. Names exercise the built-in
// presets. Hashes, lifecycle notes, dates and interfaces are fictional inputs.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {newWorkspace} = require('../../dist/compiled/src/core/model.js');
const root = path.resolve(__dirname, '../..');
const history = process.env.TOPOLOGY_PORTFOLIO_HISTORY === '1';
const manualId = history ? 'source:owner-portfolio-2026-09-29' : 'source:synthetic-frozen';
const scope = 'Synthetic manual freeze for a test, not GitHub archive state.';
const names = [
  'dev-error-scoreboard', 'dev-dependency-governor', 'demo-command-tools', 'demo-workflow',
  'demo-build-packages', 'demo-packages', 'demo-world', 'demo-entities', 'demo-models', 'demo-characters'
];
const stable = n => 'github:Nobodyworld/' + names[n];
const resource = n => 'repo:' + names[n];
const capabilities = n => Array.from({length:4}, (_, i) => 'capability:fixture-' + n + '-' + i);
const revision = (n, step) => createHash('sha1').update('fictional-' + n + '-' + step).digest('hex');
const connections = [
  [6, 'planet:pmworld', 7, 'entity:pmworld', 'Read-only world metadata'],
  [8, 'model:build', 9, 'character:build', 'Read-only asset build metadata']
];
function ends(n) {
  const port = (id, direction, contractRef) => ({id, label: id, direction, kind: 'data', contractRef});
  if (n === 2) return [port('tools', 'out', 'commands'), port('result', 'in', 'results')];
  if (n >= 3 && n <= 5) return [port('export-' + n, 'out', 'contract-' + n)];
  for (const [from, a, to, b] of connections) {
    if (from === n) return [port(a, 'out', a)];
    if (to === n) return [port(b, 'in', a)];
  }
  return [];
}
function native() {
  if (history) return JSON.parse(fs.readFileSync(path.join(root, 'examples/nobodyworld-portfolio.topology.json'), 'utf8'));
  const w = newWorkspace('Fictional portfolio for tests', 'workspace:fixture');
  w.sources.push({id:manualId, kind:'manual', title:'Simulated lifecycle', scope});
  names.forEach((label, n) => {
    const id = resource(n), source = 'source:fixture-' + n;
    w.sources.push({id:source, kind:'github', title:'Simulated ' + label, scope:'Fictional test record.',
      uri:'https://github.com/Nobodyworld/' + label, commitSHA:revision(n,'native')});
    w.model.items.push({id, kind:'resource', resourceType:'repository', label,
      sourceRefs:n < 2 ? [source, manualId] : [source], lifecycle:n < 2 ? 'frozen' : 'active',
      capabilities:capabilities(n)});
    for (const end of ends(n)) w.model.ports.push({...end, id:'port:' + end.id, itemId:id, sourceRefs:[source]});
  });
  for (const [from, a, to, b, label] of connections) {
    w.model.relations.push({id:'relation:' + a, kind:'transfers', label, sourceRefs:['source:fixture-' + from],
      from:{itemId:resource(from), portId:'port:' + a}, to:{itemId:resource(to), portId:'port:' + b}});
  }
  return w;
}
function snapshot(step) {
  const index = ['a', 'b', 'conflict', 'partial'].indexOf(step);
  if (index < 0) throw new Error('Unknown snapshot');
  if (history) return fs.readFileSync(path.join(root,'fixtures/portfolio/snapshot-' + step + '.json'), 'utf8');
  return JSON.stringify({
    format:'nobodyworld.topology.portfolio-snapshot', formatVersion:1,
    snapshot:{id:'synthetic:' + step, sourceKey:'synthetic:lenses', coverage:'partial',
      observedAt:'2020-01-0' + (index + 1) + 'T00:00:00Z'},
    resources:names.map((label,n) => ({
      stableId:stable(n), label, resourceType:'repository', observedRevision:revision(n, step),
      sourceUri:'urn:synthetic:' + label, sourceClass:'synthetic', evidenceRefs:[],
      description:n === 5 && index >= 2 ? 'Updated upstream' : 'Initial description',
      capabilities:capabilities(n), ends:ends(n)
    })).filter((_,n) => index !== 3 || n !== 2),
    relations:connections.map(([from,a,to,b,label]) => ({
      id:'relation:' + a, kind:'transfers', label, evidenceRefs:[],
      from:{resourceId:stable(from), endId:a}, to:{resourceId:stable(to), endId:b}
    })),
    manualContext:[0,1].map(n => ({id:'manual:' + n, resourceId:stable(n),
      notes:scope, lifecycle:'frozen', evidenceRefs:[]}))
  });
}
module.exports = {native, snapshot, manualId};
