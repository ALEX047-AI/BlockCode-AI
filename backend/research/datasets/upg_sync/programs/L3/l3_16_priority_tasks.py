class Task:
    counter = 0

    def __init__(self, title, priority):
        Task.counter += 1
        self.ident = Task.counter
        self.title = title
        self.priority = priority
        self.done = False

    def __lt__(self, other):
        return (self.priority, self.ident) < (other.priority, other.ident)


class Board:
    def __init__(self):
        self.tasks = []

    def add(self, title, priority=3):
        t = Task(title, priority)
        self.tasks.append(t)
        return t

    def complete(self, ident):
        for t in self.tasks:
            if t.ident == ident:
                t.done = True
                return True
        return False

    def pending(self):
        return [t.title for t in sorted(self.tasks) if not t.done]


board = Board()
board.add("тесты", 1)
board.add("документация")
board.add("релиз", 2)
board.add("рефакторинг", 1)
board.complete(1)
print(board.pending())
print(board.complete(99), Task.counter)
