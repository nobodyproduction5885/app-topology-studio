import {Workspace} from '../core/types.js';

export type WorkerToken = Readonly<{
  requestId:string; workspaceId:string; workspaceRevision:number; scenarioId:string;
  kind:'analysis'|'layout'; mode?:'process'|'connections';
}>;
export type WorkerReply<T> = {token:WorkerToken;ok:true;result:T}|{token:WorkerToken;ok:false;error:string};

export function sameWorkerToken(a:WorkerToken|undefined,b:WorkerToken):boolean {
  return !!a && a.requestId===b.requestId && a.workspaceId===b.workspaceId &&
    a.workspaceRevision===b.workspaceRevision && a.scenarioId===b.scenarioId &&
    a.kind===b.kind && a.mode===b.mode;
}

/** Termination saves resources. Identity and settlement checks provide correctness,
 * including queued messages/errors/timers delivered after termination or cleanup. */
export function startWorkerTask<T>(options:{
  token:WorkerToken;workspace:Workspace;isCurrent:()=>boolean;
  onResult:(result:T)=>void;onError:(message:string)=>void;
}):()=>void {
  const {token,isCurrent}=options;
  let worker:Worker|undefined,timer:ReturnType<typeof setTimeout>|undefined,settled=false;
  const cancel=()=>{settled=true;if(timer!==undefined)clearTimeout(timer);worker?.terminate();};
  const finish=(apply:()=>void)=>{if(settled)return;const current=isCurrent();cancel();if(current)apply();};
  try {
    worker=new Worker(`./${token.kind}-worker.js`);
    worker.onmessage=(event:MessageEvent<WorkerReply<T>>)=>{
      const reply=event.data;
      if(!sameWorkerToken(reply?.token,token))return;
      finish(()=>{if(reply.ok)options.onResult(reply.result);else options.onError(reply.error);});
    };
    worker.onerror=()=>finish(()=>options.onError('The worker could not complete.'));
    worker.onmessageerror=()=>finish(()=>options.onError('The worker returned an unreadable result.'));
    timer=setTimeout(()=>finish(()=>options.onError('Reached the 5-second limit. No incomplete result was applied.')),5000);
    worker.postMessage({token,workspace:options.workspace});
  } catch(error) {finish(()=>options.onError(error instanceof Error?error.message:String(error)));}
  return cancel;
}
