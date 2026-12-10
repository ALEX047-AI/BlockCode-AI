"""Полиморфизм через self: базовый метод вызывает переопределённый метод наследника."""


class Base:
    def run(self):
        return self.step() + 1

    def step(self):
        return 0


class Fast(Base):
    def step(self):
        return 10


class Slow(Base):
    def step(self):
        return 100


def main():
    for obj in [Base(), Fast(), Slow()]:
        print(obj.run())


main()
