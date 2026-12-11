"""Репозиторий заметок (в памяти; замените на БД при развёртывании)."""

from service.schemas import Note, NoteIn


class NoteRepository:
    def __init__(self) -> None:
        self._notes: dict[int, Note] = {}
        self._next = 1

    def list(self, tag: str | None = None) -> list[Note]:
        notes = list(self._notes.values())
        return [n for n in notes if tag in n.tags] if tag else notes

    def get(self, note_id: int) -> Note | None:
        return self._notes.get(note_id)

    def create(self, data: NoteIn) -> Note:
        note = Note(id=self._next, **data.model_dump())
        self._notes[note.id] = note
        self._next += 1
        return note

    def delete(self, note_id: int) -> bool:
        return self._notes.pop(note_id, None) is not None
