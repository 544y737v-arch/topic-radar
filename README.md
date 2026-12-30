# 每日全网选题雷达（云端不断档配置指南）

本项目已内置 GitHub Actions 定时任务（`.github/workflows/daily-radar.yml`）：  
每天 **北京时间 08:30** 自动在 GitHub 云端抓取 12 个 AI / 生物 / 医学 / 硬核科技前沿源，并调用 **DeepSeek-V4.1-Flash** 过滤水文、改写大白话中文标题与两句话简介，自动归档回仓库。即使电脑关机半个月也不会漏掉任何一天。

## 首次上云 3 步走（全程免费，约 2 分钟）

1. **在 GitHub 新建一个私有（Private）仓库**  
   打开 https://github.com/new ，仓库名填 `topic-radar`，可见性选 **Private（私有）**，不要勾选 README / .gitignore，点击 Create repository。

2. **配置 DeepSeek API Key 加密密钥**  
   进入刚建好的仓库 → `Settings` → `Secrets and variables` → `Actions` → `New repository secret`：
   - Name：`DEEPSEEK_API_KEY`
   - Secret：填入 `.env` 文件里的 `DEEPSEEK_API_KEY`

3. **推送本地代码上去**  
   在终端进入本目录执行（把 `<你的GitHub用户名>` 换成实际用户名）：
   ```bash
   cd "/Users/yangming/AIProjects/演示demo还原/topic-radar"
   git init -b main
   git add .
   git commit -m "init: 每日全网选题雷达"
   git remote add origin https://github.com/<你的GitHub用户名>/topic-radar.git
   git push -u origin main
   ```
   > 注意：`.env` 已在 `.gitignore` 中被排除，你的本地明文 Key **不会被上传**。

## 日常怎么用？
- **云端自动跑**：每天早上 08:30 自动执行；也可以在 GitHub 仓库的 `Actions` 页面点击 `Run workflow` 随时手动触发一次。
- **回家/平时看选题**：打开本目录双击 `启动选题雷达.command`（如果是出门几天回来，先执行一次 `git pull` 把云端攒的数据拉回本地，再刷新网页就能按日期翻看每一天的精选选题）。
