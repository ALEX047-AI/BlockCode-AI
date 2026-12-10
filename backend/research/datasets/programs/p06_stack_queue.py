"""Стек и очередь на списках; собственное исключение при пустой структуре; проверка скобок."""


class EmptyError(Exception):
    pass


class Stack:
    def __init__(self):
        self.items = []

    def push(self, item):
        self.items.append(item)

    def pop(self):
        if not self.items:
            raise EmptyError("стек пуст")
        return self.items.pop()

    def peek(self):
        if not self.items:
            raise EmptyError("стек пуст")
        return self.items[-1]

    def is_empty(self):
        return len(self.items) == 0


class Queue:
    def __init__(self):
        self.items = []

    def enqueue(self, item):
        self.items.append(item)

    def dequeue(self):
        if not self.items:
            raise EmptyError("очередь пуста")
        return self.items.pop(0)


def balanced(text):
    pairs = {")": "(", "]": "[", "}": "{"}
    stack = Stack()
    for ch in text:
        if ch in "([{":
            stack.push(ch)
        elif ch in ")]}":
            try:
                if stack.pop() != pairs[ch]:
                    return False
            except EmptyError:
                return False
    return stack.is_empty()


for sample in ["(a[b]{c})", "(]", "((", "", "{[()()]}", "())"]:
    print(repr(sample), balanced(sample))
queue = Queue()
for n in range(3):
    queue.enqueue(n * n)
print(queue.dequeue(), queue.dequeue(), queue.dequeue())
try:
    queue.dequeue()
except EmptyError as exc:
    print("ошибка:", exc)
