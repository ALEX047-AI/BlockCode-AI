"""Notes API: REST-сервис на FastAPI (исходник для анализа, не исполняется интерпретатором)."""

from fastapi import FastAPI, HTTPException

from service.repository import NoteRepository
from service.schemas import Note, NoteIn

app = FastAPI(title="Notes API", version="1.0.0")
repo = NoteRepository()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/notes")
def list_notes(tag: str | None = None) -> list[Note]:
    return repo.list(tag)


@app.get("/notes/{note_id}")
def get_note(note_id: int) -> Note:
    note = repo.get(note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Заметка не найдена")
    return note


@app.post("/notes", status_code=201)
def create_note(data: NoteIn) -> Note:
    return repo.create(data)


@app.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: int) -> None:
    if not repo.delete(note_id):
        raise HTTPException(status_code=404, detail="Заметка не найдена")
