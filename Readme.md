# LogicWeaver

A research prototype of a generative interface for legal reasoning. It explores how AI can organize complex case materials into a visual workspace rather than relying solely on a conversational interface.

## Features

- Case document ingestion and structured information extraction.
- A canvas for exploring information cards and their relationships.
- AI-generated reasoning views for conflicts, timelines, and hypotheses.
- Legal reference retrieval, case question answering, and reasoning support.

**Tech stack:** React, TypeScript, Vite, Python, FastAPI, Pydantic, and an OpenAI-compatible LLM API.

## Run locally

Requires Node.js and Python 3.10+.

Create a `.env` file in the repository root for GitHub Models:

```env
GITHUB_TOKEN=your_token
GITHUB_MODEL_ID=openai/gpt-4.1-mini
```

Start the backend:

```bash
cd backend
python -m venv .venv
# Activate .venv for your operating system
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Start the frontend in a separate terminal from the repository root:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. API documentation is available at http://localhost:8000/docs.

## Status

Research and interaction design prototype. AI-generated reasoning requires human verification. Not intended for production use or legal advice.
