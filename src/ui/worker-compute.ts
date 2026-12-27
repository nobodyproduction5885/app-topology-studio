import {Workspace,Position} from '../core/types.js';
import {assertWorkspace} from '../core/model.js';
import {analyzeEffective} from '../core/analysis.js';
import {layoutWorkspace} from '../core/layout.js';
import {WorkerToken,WorkerReply} from './worker-task.js';

/** Workers use the same core as the CLI. The incoming document is the effective
 * projection for analysis, and Current for layout; never replay a scenario twice. */
export async function computeWorkerReply(kind:'analysis'|'layout',request:{token:WorkerToken;workspace:Workspace}):Promise<WorkerReply<ReturnType<typeof analyzeEffective>|Position[]>> {
  const token=request.token;
  try {
    if(!token || token.kind!==kind || typeof token.requestId!=='string' || !token.requestId ||
      token.workspaceId!==request.workspace?.workspace?.id || token.workspaceRevision!==request.workspace.workspace.revision ||
      typeof token.scenarioId!=='string' || !token.scenarioId ||
      (kind==='layout' && (token.scenarioId!=='current' || !['process','connections'].includes(token.mode??''))))throw new Error('Worker request baseline does not match its token.');
    const workspace=await assertWorkspace(request.workspace);
    const result=kind==='analysis'?analyzeEffective(workspace,token.scenarioId):
      layoutWorkspace(workspace,token.mode!,false).views.find(view=>view.mode===token.mode)!.positions;
    return {token,ok:true,result};
  } catch(error) {return {token,ok:false,error:error instanceof Error?error.message:String(error)};}
}
