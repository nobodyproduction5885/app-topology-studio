import {computeWorkerReply} from './worker-compute.js';
const scope=self as unknown as {onmessage:((e:MessageEvent)=>void)|null;postMessage:(data:unknown)=>void};
scope.onmessage=(event:MessageEvent)=>{void computeWorkerReply('layout',event.data).then(reply=>scope.postMessage(reply));};
