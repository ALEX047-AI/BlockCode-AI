"""Task Board: веб-приложение FastAPI (исходник для анализа, не исполняется интерпретатором)."""

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

from app.models import Task, TaskCreate
from app.store import TaskStore

app = FastAPI(title="Task Board")
store = TaskStore()


@app.get("/api/tasks")
def list_tasks() -> list[Task]:
    return store.list()


@app.post("/api/tasks")
def create_task(data: TaskCreate) -> Task:
    return store.create(data)


@app.patch("/api/tasks/{task_id}/done")
def complete_task(task_id: int) -> Task:
    task = store.complete(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return task


app.mount("/", StaticFiles(directory="static", html=True), name="static")
