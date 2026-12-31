import {Worker} from 'node:worker_threads';

export function runRoleWork(operation,session,input={},signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./role-worker.mjs',import.meta.url),{workerData:{operation,session,input}});
    let finished=false;
    const finish=(error,value)=>{
      if (finished) return;
      finished=true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort',abort);
      void worker.terminate();
      if (error) reject(error);else resolve(value);
    };
    const abort=()=>finish(signal.reason??new Error('任务已取消'));
    const timeout=setTimeout(()=>finish(new Error('角色对话规则执行超时，请检查正则或世界书匹配条件')),3500);
    signal?.addEventListener('abort',abort,{once:true});
    worker.on('message',data=>finish(data.error?new Error(data.error):null,data.value));
    worker.on('error',error=>finish(error));
    worker.on('exit',()=>finish(new Error('角色规则执行提前结束')));
  });
}
