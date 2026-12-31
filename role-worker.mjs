import {parentPort, workerData} from 'node:worker_threads';
import {buildStoryMessages,applyRoleRules, buildRoleMessages, displayedRoleMessages, filteredHistory, receivedRoleMessage} from './role-text.mjs';

const {operation,session,input}=workerData;
try {
  const handlers={
    story:()=>buildStoryMessages(session,input),
    build:()=>buildRoleMessages(session,input),
    receive:()=>receivedRoleMessage(session,input),
    edit:()=>receivedRoleMessage(session,input,'edit'),
    display:()=>displayedRoleMessages(session),
    filter:()=>filteredHistory(session),
    preview:()=>applyRoleRules(input.text,[input.rule],input.stage,input.target,input.depth??0,session)
  };
  parentPort.postMessage({value:handlers[operation]()});
} catch (error) {parentPort.postMessage({error:error.message});}
