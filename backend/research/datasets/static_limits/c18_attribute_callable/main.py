"""Стратегия: функция хранится в атрибуте объекта и вызывается через self."""


def fast_strategy(x):
    return x * 2


def slow_strategy(x):
    return x + x


class Runner:
    def __init__(self, strategy):
        self.strategy = strategy

    def run(self, x):
        return self.strategy(x)


def main():
    print(Runner(fast_strategy).run(2), Runner(slow_strategy).run(3))


main()
