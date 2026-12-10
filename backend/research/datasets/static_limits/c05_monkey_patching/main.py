"""Monkey patching: подмена метода класса и функции модуля во время исполнения."""

import service


class Target:
    def method(self):
        return "original"


def replacement(self):
    return "patched"


def fake_fetch():
    return "fake"


def main():
    Target.method = replacement
    print(Target().method())
    service.fetch = fake_fetch
    print(service.fetch())


main()
