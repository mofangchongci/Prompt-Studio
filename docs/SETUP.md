# 第一次使用 / First run

![Setup](guide.png)

## 文字和识图

打开「工作台设置 → 连接」，选择服务商，点获取指南。填写自己的密钥，读取模型列表，保存后测试。识图可共用连接，也可指定独立的视觉模型。测试可能计费。

Select a provider under Settings → Connection, enter your own credentials, fetch the model list and save. Choose a vision-capable model for reference images.

## ComfyUI

已有服务可直接使用，例如 `http://127.0.0.1:8188`。公开版只会尝试启动你明确绑定的便携版。没有安装时可以在引导中选择目录安装。大型安装包与模型需要单独下载。

Use a running server or bind a portable installation. The setup guide can install ComfyUI in a folder you choose.

| 模板 / Template | 开始之前 / Requirements |
| --- | --- |
| [Anima API](../anima-api.json) | Anima Base、Qwen 3 0.6B 编码器、Qwen Image VAE、rgthree Power Lora Loader |
| [Qwen Image 2.1](../qwen21.json) | Select your diffusion model, matching text encoder and VAE. Install matching Qwen encoding, cache and rgthree nodes. |
| [Qwen Inpaint](../qwen21-inpaint.json) | 绑定到独立重绘工作流，选定原图与遮罩。Use as the separate inpainting workflow. |

文件名仅作示例，请在软件里选择实际模型。按需安装 VNCCS、Impact Pack、检测器、放大模型和对应加速权重。导入画布时，如果 ComfyUI 报缺失节点，请先按节点名补齐。姿势编辑和本机识别是不同功能。原生 SAM 3D Body 识别依赖配置好的 VNCCS 服务。本地 MediaPipe 识别模型可在源码目录运行 `npm run setup:pose` 获取，之后重启或重新打包。

Model names are placeholders. Match them to your files, install missing nodes and refresh the catalog. Native pose estimation needs VNCCS and SAM 3D Body. MediaPipe is an optional separate download.

## 排查

- 看不到模型时，先确认 ComfyUI 的模型目录和服务地址，再刷新。
- 接口返回错误时，可取消自动重试，检查服务商额度、模型权限和协议。
- 低显存设备先降低分辨率、批量和放大倍率，逐项开启精修。
- 公开版不会迁移其他版本的会话和密钥。
