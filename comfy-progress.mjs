import {setTimeout as delay} from 'node:timers/promises';

export function comfyProgressEvent(event, promptId, samplerId) {
  const {type,data}=event ?? {};
  if (!data || data.prompt_id!==promptId) return;
  if (type==='execution_success' || type==='executing' && data.node===null) return {phase:'saving'};
  if (type==='execution_start') return {phase:'running'};
  if (type==='executing' && data.node!=null) return {phase:'running',node:String(data.node)};
  if (type==='progress_state') {
    const running=Object.values(data.nodes ?? {}).filter(node=>node.state==='running');
    const active=running.find(node=>String(node.display_node_id ?? node.node_id)===samplerId) ?? running.at(-1);
    if (active) return comfyProgressEvent({type:'progress',data:{...active,
      prompt_id:promptId,node:active.display_node_id ?? active.node_id}},promptId,samplerId);
  }
  if (type==='progress' && data.node!=null && Number.isFinite(data.value) && Number.isFinite(data.max) && data.max>0) {
    const node=String(data.node);
    return {phase:node===samplerId ? 'sampling':'running',node,value:Math.min(data.max,Math.max(0,data.value)),max:data.max};
  }
}

export function trackComfyProgress(origin, clientId, onEvent) {
  const url=new URL(origin+'/ws');
  url.protocol=url.protocol==='https:' ? 'wss:' : 'ws:';
  url.searchParams.set('clientId',clientId);
  let socket, retry, closed=false;
  let markReady;
  const connected=new Promise(resolve=>{markReady=resolve;});
  function connect() {
    try {socket=new WebSocket(url);}
    catch {markReady();return;}
    socket.addEventListener('open',markReady,{once:true});
    socket.addEventListener('message',event=>{
      if (closed || typeof event.data!=='string') return;
      try {onEvent(JSON.parse(event.data));} catch {}
    });
    socket.addEventListener('error',markReady,{once:true});
    socket.addEventListener('close',()=>{
      markReady();
      if (!closed) {
        retry=setTimeout(connect,1500);
        retry.unref?.();
      }
    },{once:true});
  }
  connect();
  return {
    ready:Promise.race([connected,delay(650,undefined,{ref:false})]),
    close() {
      closed=true;
      clearTimeout(retry);
      if (socket && socket.readyState<WebSocket.CLOSING) socket.close();
    }
  };
}

export function queuePosition(queue, promptId) {
  if (!queue) return;
  if (queue.queue_running?.some(entry=>entry[1]===promptId)) return {phase:'running'};
  const sorted=[...(queue.queue_pending ?? [])].sort((left,right)=>left[0]-right[0]);
  const position=sorted.findIndex(entry=>entry[1]===promptId);
  if (position>=0) return {phase:'queued',position:position+1};
}
