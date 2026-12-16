# 🎂 焙单助手 BakeDesk Atelier

> **首届“AI 创未来”Vibe Coding 大赛 · 赛道二（身边实体 AI 助手）参赛作品**  
> 专为校园周边私房定制蛋糕工作室打造的「**法式 DIY 仪式感点单链接 + 商家排单与 BOM 原料补货预警 + 本地 MCP 私信管家**」轻量化双入口工具。

---

## 一、解决什么真痛点？（反套壳 · 双入口共享数据架构）

普通连锁蛋糕小程序只管“成品还剩几个”，解决不了小红书/抖音私房定制蛋糕的 4 个真实痛点：
1. **私信口语极杂乱**：顾客在抖音/小红书/微信直接发一段口语（*“周五下午要6寸草莓麻薯，樱花粉，加蝴蝶结，坚果过敏，写字xxx”*），手抄备忘录极易**接爆单**或**漏看过敏原**；
2. **原料级缺口算不清**：不同定制蛋糕共用蓝风车淡奶油、红颜草莓、白玉麻薯、戚风胚，店主每晚拿计算器手动统计“明天一共缺多少克淡奶油、几个6寸胚”既耗神又容易漏买；
3. **满手奶油被反复催单**：做蛋糕时没空一直回消息回答“做好了吗”；
4. **点单缺乏仪式感**：传统下拉表单枯燥，难以让年轻顾客主动分享传播。

### 核心架构分工（代码保准 + AI 调度）
* **确定性代码层（Python + SQLite WAL）**：每日产能点数防爆单拦截（4寸=0.5 / 6寸=1.0 / 8寸=1.5，默认上限 5.0 点）、高危过敏原冲突硬拦截（如坚果过敏点开心果树莓）、标准价目表精准算价、BOM 配方耗材自动折算与缺口采购清单、首次备料自动扣库存（防重复扣料）——**零算术幻觉**。
* **网页端入口（Mobile-First 类小程序 H5）**：
  * **顾客端**：从纯毛坯戚风胚开始的 **DIY 掀盖塞夹心 + ins 奶油调色 + 星光配饰飘落 + 一键重播制作大片**；下单后获得 **淘宝快递式 5 步制作进度条** + 商家实拍 **法式拍立得《出炉实拍》打卡照**。
  * **商家端**：高危忌口红标排单队列、一键推进进度、上传成品拍照打卡、**冰箱原料存货与 BOM 自动补货采购清单**。
* **本地 `stdio` MCP 入口（4 个单职责工具，与网页端共用同一份 `data/bakedesk.db`）**：
  1. `check_capacity_and_stock`：查当日产能是否爆单 + 核对冰箱原料存货是否够做；
  2. `calculate_cake_quote`：按价目表精确算总价、30%定金与高危过敏冲突；
  3. `manage_cake_order`：从私信口语直接落单（标记为 `🤖 MCP私信录单`），或一句话推进订单进度同步顾客快递条；
  4. `get_restock_and_ops_brief`：一键盘点未来 2 天待做单的 BOM 原料缺口采购单、高危忌口红名单与分时段制作排程。

---

## 二、30 秒快速启动

### 1. 环境准备（首次运行）
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 2. 启动本地 Web 看板（双视角类小程序网页）
```powershell
.\.venv\Scripts\python.exe run_web.py
```
* 电脑浏览器访问：`http://127.0.0.1:8765`
* 同 Wi-Fi 下手机访问终端打印的局域网地址（如 `http://192.168.x.x:8765`），可直接给同学真机试玩。
* 首次启动自动灌入 **30 天脱敏模拟数据**（均为虚构昵称与虚拟尾号，零隐私泄露）；商家端右上角提供 `↺ 重置演示数据` 按钮，方便答辩前一键还原干净初始态。

### 3. 运行自动化测试（验证算价、防爆单、过敏拦截、拍照打卡与 MCP 协议）
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```

---

## 三、接入豆包工作 / WorkBuddy 桌面端 MCP（B1 加分项配置指南）

本项目内置零服务器成本的 Windows 本地 `stdio` MCP 服务（`mcp_server/server.py`），配置文件模板已放在 [`mcp_server/mcp_config_example.json`](mcp_server/mcp_config_example.json)：

```json
{
  "mcpServers": {
    "bakedesk": {
      "command": "C:\\Users\\c1\\.gemini\\antigravity\\scratch\\bakedesk\\.venv\\Scripts\\python.exe",
      "args": [
        "C:\\Users\\c1\\.gemini\\antigravity\\scratch\\bakedesk\\mcp_server\\server.py"
      ],
      "env": {
        "PYTHONUTF8": "1"
      }
    }
  }
}
```

### 接入步骤
1. 打开 **豆包工作** 或 **WorkBuddy** 桌面端 → 进入「工具 / 自定义连接器（MCP）」设置；
2. 新建 `stdio` 类型自定义连接器，填入上述 JSON（如仓库放在其他目录，请将路径替换为你的实际绝对路径）；
3. 保存后务必手动点击 **「信任 / 启用（Trust）」** 激活连接器，确认识别出 4 个工具：`check_capacity_and_stock`、`calculate_cake_quote`、`manage_cake_order`、`get_restock_and_ops_brief`；
4. 在对话框里粘贴一段杂乱的私信口语（见 `docs/演示录屏与答辩脚本.md`），观察智能体依次连调多个工具，然后回到网页端点击右上角 **`↻ 同步`**，即可看到新订单、原料缺口变化和顾客进度条实时联动！

---

## 四、目录结构与参赛文档
* `backend/`：SQLite WAL 数据库、主流私房 BOM 配方与价目规则、核心确定性业务引擎与 FastAPI 接口
* `frontend/`：法式手作沙龙风格类小程序双视角 H5 页面与 DIY 蛋糕动画引擎
* `mcp_server/`：本地 `stdio` 四工具 MCP 服务与 WorkBuddy / 豆包工作配置模板
* `tests/`：核心引擎、FastAPI 端到端与 MCP 多步调用链自动化测试（9/9 通过）
* `docs/产品文档_一页纸.md`：按赛事通知要求整理的一页纸产品文档
* `docs/演示录屏与答辩脚本.md`：3—5 分钟高清录屏分镜脚本 + 答辩 Q&A
* `docs/用户试用反馈记录模板_B2加分.md`：收集 3 位同学真机试玩反馈模板（B2 加分项）
