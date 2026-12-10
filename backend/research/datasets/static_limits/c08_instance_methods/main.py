"""Вызовы методов экземпляров: локальная переменная, атрибут self, цепочка, аннотированный параметр."""


class Engine:
    def start(self):
        return "started"


class Car:
    def __init__(self):
        self.engine = Engine()

    def drive(self):
        return self.engine.start()


def use(car: Car):
    return car.drive()


def main():
    car = Car()
    print(car.drive())
    print(Car().drive())
    print(use(car))


main()
