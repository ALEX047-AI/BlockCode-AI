"""Вызов через переменную: функция и связанный метод присвоены переменной."""


def helper():
    return 1


class Counter:
    def __init__(self):
        self.n = 0

    def inc(self):
        self.n += 1
        return self.n


def main():
    f = helper
    print(f())
    c = Counter()
    step = c.inc
    step()
    print(step())


main()
