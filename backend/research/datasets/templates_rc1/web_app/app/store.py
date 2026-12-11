"""Хранилище задач в памяти."""

from app.models import Task, TaskCreate


class TaskStore:
    def __init__(self) -> None:
        self.tasks: dict[int, Task] = {}
        self.next_id = 1

    def list(self) -> list[Task]:
        return list(self.tasks.values())

    def create(self, data: TaskCreate) -> Task:
        task = Task(id=self.next_id, title=data.title, column=data.column)
        self.tasks[task.id] = task
        self.next_id += 1
        return task

    def complete(self, task_id: int) -> Task | None:
        task = self.tasks.get(task_id)
        if task is not None:
            task.done = True
            task.column = "done"
        return task
