"""Модели данных Task Board."""

from pydantic import BaseModel


class TaskCreate(BaseModel):
    title: str
    column: str = "todo"


class Task(BaseModel):
    id: int
    title: str
    column: str
    done: bool = False
