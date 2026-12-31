![Prompt Studio · 写下灵感，让故事一幕幕成画](docs/cover.svg)

# Prompt Studio

**简体中文**　·　[English](README.en.md)　·　[安装与工作流](docs/SETUP.md)　·　[隐私说明](PRIVACY.md)

把一句构想写成提示词，把一段故事拆成分镜，或让一场角色对话配上插图。Prompt Studio 把这些操作放在同一个 Windows 桌面工作台里。文字和识图服务可以分别选择，画面交给你连接的 ComfyUI 生成。

![单图创作工作台](docs/workspace.png)

## 从一个想法开始

| 想做什么 | 从哪里开始 | 可以继续做什么 |
| --- | --- | --- |
| 画一张图 | 单图创作 | 粘贴参考图，选择模型和 LoRA，比较提示词版本，局部重绘 |
| 给小说配图 | 故事续写 | 选择文风，逐段续写，选中一段拆分镜，把插图放回原文 |
| 与角色互动 | 角色对话 | 导入角色卡、世界书和正则，设置四个行动选项，逐幕阅读 |

**试试这句话**　雨停后，邮差推开山顶天文台的门，发现所有星图都多了一颗星。

在单图创作里，先用 V1 看清动作和空间，再切换到 V2 比较光色与构图。V3 侧重摄影质感，V4 侧重镜头和叙事。也可以把这句话作为小说开头，写到满意的一幕再决定是否配图。

## 快速开始

1. 在 Windows x64 上打开已解压的 **Prompt Studio Public.exe**。从源码运行请看下方命令。
2. 在新手引导里选择语言、服务商和模型。已有 ComfyUI 的用户可以直接填入服务地址。
3. 在模型档案里选择本机文件并刷新选项。示例工作流没有附带模型权重。只写故事可以先跳过生图配置。
4. 在单图创作里写下构想，先查看提示词，确认采样参数后再生成。

<details>
<summary>查看新手引导、故事创作室和英文界面</summary>

![首次设置](docs/guide.png)

![故事创作室](docs/story.png)

![Character chat](docs/character.png)

</details>

## 从源码运行

开发环境使用 Node.js 24、npm 和 Windows x64。打包时需要 Windows .NET Framework 的 C# 编译器。

```powershell
npm ci
npm start
```

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行模拟服务测试 |
| `npm run test:ui` | 在临时数据目录中检查桌面交互 |
| `npm run setup:pose` | 可选，下载并核对本地姿势识别模型 |
| `npm run build:windows` | 生成 Windows 解压运行版 |

## 本地数据与外部服务

公开版使用独立目录。连接外部 AI 后，所选内容会发送给对应服务商。联网搜索、识图和自动重试可能产生额外调用，请先阅读[隐私说明](PRIVACY.md)。

当前为公开预览候选版。工作流需要匹配的模型和节点。界面截图来自未连接生成服务的空白环境。

[第三方资源](THIRD_PARTY.md)　·　[版本说明](CHANGELOG.md)　·　[反馈指南](CONTRIBUTING.md)
