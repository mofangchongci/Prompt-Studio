// Public V1 uses the common writing rules, without the V2 art brief.
import {foundation} from './instructions-v2.mjs';
export const instructionGroups = [
  {
    "label": "单图创作",
    "items": [
      [
        "singleWrite",
        "首次撰写"
      ],
      [
        "singleRewrite",
        "重写提示词"
      ]
    ]
  },
  {
    "label": "故事分镜",
    "items": [
      [
        "storyContinue",
        "故事创作与续写"
      ],
      [
        "storyOutline",
        "将故事拆成分镜"
      ],
      [
        "storyWrite",
        "为分镜撰写提示词"
      ],
      [
        "storyRewrite",
        "重写分镜提示词"
      ]
    ]
  },
  {
    "label": "角色对话",
    "items": [
      [
        "roleReply",
        "角色回复"
      ],
      [
        "roleScene",
        "判断是否配图并提取镜头"
      ],
      [
        "roleWrite",
        "为对话画面撰写提示词"
      ],
      [
        "roleRewrite",
        "重写对话画面的提示词"
      ]
    ]
  },
  {
    "label": "共用的 ControlNet 写词规则",
    "items": [
      [
        "controlOff",
        "关闭 ControlNet"
      ],
      [
        "controlPose",
        "姿态参考"
      ],
      [
        "controlEdge",
        "轮廓参考"
      ],
      [
        "controlDepth",
        "深度参考"
      ],
      [
        "controlOther",
        "其他参考类型"
      ]
    ]
  },
  {
    "label": "模型默认写法",
    "items": [
      [
        "modelAnima",
        "Anima 系列"
      ],
      [
        "modelQwen",
        "Qwen Image 系列"
      ],
      [
        "modelFlux",
        "FLUX 系列"
      ],
      [
        "modelAnimeTags",
        "Illustrious / NoobAI / Pony"
      ],
      [
        "modelStableDiffusion",
        "Stable Diffusion / SDXL"
      ],
      [
        "modelGeneral",
        "其他模型"
      ]
    ]
  },
  {
    "label": "识图",
    "items": [
      [
        "visionAnalyze",
        "分析参考图"
      ]
    ]
  }
].map(group=>({
 ...group,items:group.items.map(([key,label])=>[key,label,foundation[key]])
}));

export const defaultInstructions = Object.fromEntries(instructionGroups.flatMap(
  ({items}) => items.map(([key,,text]) => [key,text])
));

export function instructionText(overrides, key, defaults=defaultInstructions) {
  return overrides?.[key] ?? defaults?.[key] ?? defaultInstructions[key];
}

export function modelInstruction(profileName, modelFiles=[]) {
  const match=value=>{
    if (/(?:^|[\W_])anima(?=$|[\W_]|base|aesthetic|turbo|v\d)/iu.test(value)) return 'modelAnima';
    if (/qwen[\s_.-]*image/iu.test(value)) return 'modelQwen';
    if (/flux/iu.test(value)) return 'modelFlux';
    if (/illustrious|noob[\s_.-]*ai|pony/iu.test(value)) return 'modelAnimeTags';
    if (/sdxl|stable[\s_.-]*diffusion|\bsd[\s_.-]*[123]/iu.test(value)) return 'modelStableDiffusion';
  };
  return modelFiles.map(file=>match(file.split(/[\\/]/u).at(-1))).find(Boolean) ?? match(profileName) ?? 'modelGeneral';
}

export const qualityModes = [
  ['auto','标准质量'],
  ['detail','高细节'],
  ['illustration','精致插画'],
  ['custom','自定义'],
  ['off','关闭补齐']
];

const qualityEnhancements = {
  detail: {
    anima:['highres','fine details','detailed textures'],
    other:['fine details','detailed textures'],
    guidance:'提高指定主体、材质及环境中已有细节的辨识度；细节密度遵循用户选择的美术风格。'
  },
  illustration: {
    anima:['highres','refined rendering','harmonious colors'],
    other:['refined rendering','harmonious colors'],
    guidance:'提高完成度，重点优化既定风格的色彩关系、明暗层次、线条或笔触；保留用户选择的介质、配色及构图。'
  }
};

export function modelQuality(profile,modelFiles=[]) {
  const mode=profile.quality?.mode??'auto';
  if (mode==='off') return {positive:[],negative:[],enabled:false};
  const split=value=>String(value??'').split(/[,，\n]+/u).map(item=>item.trim()).filter(Boolean);
  if (mode==='custom') return {positive:split(profile.quality.positive),negative:split(profile.quality.negative),enabled:true};
  const enhancement=Object.hasOwn(qualityEnhancements,mode)?qualityEnhancements[mode]:undefined;
  if (modelInstruction(profile.name,modelFiles)!=='modelAnima') {
    return enhancement?{positive:[...enhancement.other],negative:[],enabled:true,guidance:enhancement.guidance}:{positive:[],negative:[],enabled:false};
  }
  const files=modelFiles.map(file=>file.split(/[\\/]/u).at(-1));
  const actual=files.find(file=>/anima/iu.test(file));
  const checkpoint=actual??(files.length?'':profile.name);
  const usesScores=/(?:^|[\W_])anima[\s_.-]*(?:base|turbo)(?=$|[\W_]|v\d)/iu.test(checkpoint);
  return {
    positive:['masterpiece','best quality',...(usesScores?['score_7']:[]),...(enhancement?.anima??[])],
    negative:['worst quality','low quality',...(usesScores?['score_1','score_2','score_3']:[])],
    enabled:true,
    guidance:enhancement?.guidance??'采用模型的标准质量基线，画面细节随既定美术风格及构想而变化。'
  };
}

export const controlInstruction = {
  off:'controlOff', pose:'controlPose', edge:'controlEdge', depth:'controlDepth', other:'controlOther'
};
