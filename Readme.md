# LogicWeaver

面向法律案件推理的生成式界面研究原型，探索如何利用 AI 将复杂案件材料组织为可视化推理工作台，支持用户梳理信息、分析关系与开展推理。

## 核心功能

- 案件材料导入与结构化信息提取。
- 基于自由画布的信息卡片与关系探索。
- AI 生成冲突对比、时间线及假设推理视图。
- 法条检索、案件问答与推理支持。

**技术栈：** React、TypeScript、Vite、Python、FastAPI、Pydantic、兼容 OpenAI 接口的 LLM API。

## 本地运行

需要 Node.js 和 Python 3.10+。

在仓库根目录创建 `.env` 文件，配置 GitHub Models：

```env
GITHUB_TOKEN=your_token
GITHUB_MODEL_ID=openai/gpt-4.1-mini
```

启动后端：

```bash
cd backend
python -m venv .venv
# 根据操作系统激活虚拟环境
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

另开终端，从仓库根目录启动前端：

```bash
cd frontend
npm install
npm run dev
```

访问 http://localhost:5173，接口文档见 http://localhost:8000/docs。

## 项目说明

人机交互研究与设计原型。AI 生成的推理结果需要人工核验，不用于正式法律咨询或生产环境。
