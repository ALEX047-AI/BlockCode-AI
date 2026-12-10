"""Затенение имён: локальная переменная и параметр с именем функции модуля (вызова функции модуля нет)."""


def helper():
    return "module helper"


def with_local():
    helper = lambda: "local"  # noqa: E731
    return helper()


def with_param(helper):
    return helper()


def main():
    print(with_local())
    print(with_param(lambda: "param"))


main()
