"""Вызовы super(): конструктор и метод базового класса."""


class Animal:
    def __init__(self, name):
        self.name = name

    def speak(self):
        return self.name


class Dog(Animal):
    def __init__(self, name):
        super().__init__(name)

    def speak(self):
        return super().speak() + ": гав"


def main():
    print(Dog("Шарик").speak())


main()
