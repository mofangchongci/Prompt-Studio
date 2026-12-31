import {defaultInstructions} from './public/instructions.mjs';
import {artisticInstructions} from './public/instructions-v2.mjs';

import {photographicInstructions,cinematicInstructions} from './public/instructions-camera.mjs';

const editions=[
 ['v2','V2 · 极致艺术型','商业插画、创意构图与细腻光色',artisticInstructions],
 ['v3','V3 · 摄影写实型','自然光影、真实质感与镜头透视',photographicInstructions],
 ['v4','V4 · 电影叙事型','情绪张力、场面调度与连续镜头',cinematicInstructions],
];

// Capture the entire effective first edition, including any saved personal edits.
export function initializeInstructionVersions(state) {
  if (!Array.isArray(state.instructionVersions)||!state.instructionVersions.length) {
    const current=Object.fromEntries(Object.entries(defaultInstructions).map(([key,text])=>[key,state.instructions?.[key]??text]));
    state.instructionVersions=[
      {id:'v1',name:'V1',builtIn:true,description:'通用创作与画面表达',defaults:current,overrides:{}},

    ];
    state.activeInstructionVersion='v1';
    delete state.instructions;
  }
  for(const [id,name,description,defaults] of editions){
    let version=state.instructionVersions.find(v=>v.id===id&&v.builtIn);
    if(!version){
      version={id,builtIn:true,overrides:{}};
      const custom=state.instructionVersions.findIndex(v=>!v.builtIn);
      state.instructionVersions.splice(custom<0?state.instructionVersions.length:custom,0,version);
    }
    Object.assign(version,{name,description,defaults:{...defaults},remark:description});
    version.overrides??={};
  }
  if (!state.instructionVersions.some(version=>version.id===state.activeInstructionVersion)) {
    state.activeInstructionVersion=state.instructionVersions[0].id;
  }
}

export function effectiveInstructions(version) {
  return {...version.defaults,...version.overrides};
}
