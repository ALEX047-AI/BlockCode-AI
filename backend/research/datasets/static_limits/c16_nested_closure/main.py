"""Вложенная функция (замыкание) вызывает функцию модуля."""


def helper(x):
    return x + 1


def outer(n):
    def inner(k):
        return helper(k)

    return inner(n) * 2


def main():
    print(outer(3))


main()
