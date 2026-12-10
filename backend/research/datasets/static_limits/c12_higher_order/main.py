"""Функции высшего порядка: map, sorted(key=...), передача функции параметром."""


def square(x):
    return x * x


def by_length(word):
    return len(word)


def apply(fn, value):
    return fn(value)


def main():
    print(list(map(square, [1, 2, 3])))
    print(sorted(["ccc", "a", "bb"], key=by_length))
    print(apply(square, 7))


main()
