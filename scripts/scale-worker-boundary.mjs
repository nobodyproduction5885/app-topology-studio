/** Installed only by browser acceptance, at Worker/timer delivery boundaries.
 * Real worker computation still runs. No React internals or app state are accessed. */
export function installWorkerBoundary(){
 const NativeWorker=window.Worker,nativeTimeout=window.setTimeout;
 const records=[],events=[];let arm=null,timerOwner=null;
 const log=(event,r,extra={})=>events.push({event,token:r.token,time:performance.now(),...extra});
 window.Worker=class extends NativeWorker{
  constructor(url,options){
   super(url,options);const r={worker:this,url:String(url),token:null,held:false,reply:null,message:null,error:null,decode:null,timeout:null,terminated:false};this.record=r;records.push(r);timerOwner=r;
   super.addEventListener('message',event=>{
    log('computed',r,{ok:event.data.ok,metrics:event.data.result?.metrics});
    if(r.held){r.reply=event.data;log('held',r);}else{log('delivered',r);r.message?.call(this,event);}
   });
   super.addEventListener('error',event=>r.error?.call(this,event));
  }
  set onmessage(fn){this.record.message=fn;}get onmessage(){return this.record.message;}
  set onerror(fn){this.record.error=fn;}get onerror(){return this.record.error;}
  set onmessageerror(fn){this.record.decode=fn;}get onmessageerror(){return this.record.decode;}
  postMessage(data,...rest){const r=this.record;r.token=data.token;if(arm&&arm===data.token.kind&&data.token.workspaceId.startsWith('workspace:scale-')){r.held=true;arm=null;}log('started',r);return super.postMessage(data,...rest);}
  terminate(){this.record.terminated=true;log('terminated',this.record);return super.terminate();}
 };
 window.setTimeout=function(fn,delay,...args){
  if(timerOwner&&delay===5000){timerOwner.timeout=()=>fn(...args);timerOwner=null;}
  return nativeTimeout.call(window,fn,delay,...args);
 };
 window.scaleWorkers={
  arm:kind=>{arm=kind;},
  held:kind=>records.filter(r=>r.held&&r.reply&&r.token.kind===kind).map(r=>r.token),
  release:kind=>{const r=records.find(r=>r.held&&r.reply&&r.token.kind===kind);if(!r)throw new Error('No held worker result');
   log('released-stale-result',r);r.message.call(r.worker,new MessageEvent('message',{data:r.reply}));
   log('released-stale-error-reply',r);r.message.call(r.worker,new MessageEvent('message',{data:{token:r.token,ok:false,error:'STALE boundary failure'}}));
   log('released-stale-error',r);r.error.call(r.worker,new Event('error'));
   log('released-stale-decode-error',r);r.decode.call(r.worker,new Event('messageerror'));
   if(!r.timeout)throw new Error('Worker timeout was not captured');log('released-stale-timeout',r);r.timeout();r.held=false;
  },
  snapshot:()=>({events,workers:records.map(r=>({token:r.token,terminated:r.terminated,held:r.held}))})
 };
}
