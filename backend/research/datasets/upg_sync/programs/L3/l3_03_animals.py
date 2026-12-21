class Animal:
    sound = "..."

    def __init__(self, name):
        self.name = name

    def speak(self):
        return f"{self.name}: {self.sound}"


class Dog(Animal):
    sound = "гав"


class Cat(Animal):
    sound = "мяу"

    def speak(self):
        base = super().speak()
        return base + "!"


zoo = [Dog("Шарик"), Cat("Мурка"), Animal("Некто")]
for animal in zoo:
    print(animal.speak())
print(isinstance(zoo[1], Animal), type(zoo[0]).__name__)
