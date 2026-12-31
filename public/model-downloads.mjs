const hf=(repo,file,folder)=>({name:file.split('/').at(-1),folder,url:'https://huggingface.co/'+repo+'/resolve/main/'+file});
const anima=(variant)=>[
  hf('circlestone-labs/Anima','split_files/diffusion_models/'+variant+'.safetensors','diffusion_models'),
  hf('circlestone-labs/Anima','split_files/text_encoders/qwen_3_06b_base.safetensors','text_encoders'),
  hf('circlestone-labs/Anima','split_files/vae/qwen_image_vae.safetensors','vae')
];
export const modelRecommendations=[
  {id:'anima',name:'Anima Base 1.0',description:'动漫插画 · 支持标签和自然语言；适合使用低显存加载配置的 RTX 显卡。',page:'https://huggingface.co/circlestone-labs/Anima',files:anima('anima-base-v1.0')},
  {id:'anima-turbo',name:'Anima Turbo 1.0',description:'快速动漫创作 · 共用 Anima 编码器和 VAE。',page:'https://huggingface.co/circlestone-labs/Anima',files:anima('anima-turbo-v1.0')},
  {id:'sdxl',name:'Stable Diffusion XL Base 1.0',description:'通用插画与写实 · 单文件检查点，生态丰富。',page:'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0',files:[hf('stabilityai/stable-diffusion-xl-base-1.0','sd_xl_base_1.0.safetensors','checkpoints')]},
  {id:'flux',name:'FLUX.1 Schnell FP8',description:'自然语言与快速创作 · 权重约 17.2 GB，建议更高显存或配置 CPU 卸载。',page:'https://docs.comfy.org/tutorials/flux/flux-1-text-to-image',files:[hf('Comfy-Org/Flux-1-Schnell','flux1-schnell-fp8.safetensors','checkpoints')]}
];
export const modelFolders=[
  ['checkpoints','完整检查点'],['diffusion_models','扩散模型 / UNet'],['text_encoders','文本编码器'],
  ['vae','VAE'],['loras','LoRA'],['controlnet','ControlNet'],['clip_vision','CLIP Vision']
];
export const modelSourceLinks=[
  ['Hugging Face','https://huggingface.co/models'],
  ['Civitai','https://civitai.com/'],
  ['ComfyUI 模型教程','https://docs.comfy.org/tutorials']
];
