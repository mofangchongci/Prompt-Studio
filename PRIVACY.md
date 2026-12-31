# 隐私与数据 / Privacy

Windows 桌面版把界面设置和应用数据存放在 `%APPDATA%\Prompt Studio Public`，会话、参考图、角色卡、密钥与生成图片在其 studio 子目录。密钥保存在本地文件，未使用系统密钥库加密。不要共享此目录。删除记录不一定删除 ComfyUI 的独立输出文件。

- 发送消息、AI 润色、分镜、写词和安装分析会把相关内容或硬件摘要交给配置的服务商。识图可能发送图片和遮罩。
- 开启搜索时，查询可能交给模型服务或备用搜索服务。自动重试可能增加费用。
- ComfyUI 会收到工作流、提示词和所需素材。远程 ComfyUI 会跨设备传输这些内容。
- 安装程序和模型从相应项目或模型站下载。请自行核对来源和授权。
- 提交反馈请用虚构示例。不要附上数据库、密钥、原始日志、完整请求头、工作流历史或带有私人元数据的图片。

Desktop data lives under `%APPDATA%\Prompt Studio Public`. Credentials are stored in local files without OS keychain encryption. Never share this directory. Text, image inputs, masks, search terms and setup diagnostics may be sent to selected providers when using those features. Automatic retries may incur charges. A remote ComfyUI server receives the workflow and relevant inputs. Its output files are managed separately.
