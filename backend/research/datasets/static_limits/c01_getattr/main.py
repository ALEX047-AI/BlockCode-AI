"""Вызов по имени через getattr: метод объекта и функция модуля."""

import helpers


class Greeter:
    def method_hello(self):
        return "hello"

    def method_bye(self):
        return "bye"


def main():
    g = Greeter()
    for name in ["hello", "bye"]:
        print(getattr(g, "method_" + name)())
    print(helpers.shout("x"))


main()
