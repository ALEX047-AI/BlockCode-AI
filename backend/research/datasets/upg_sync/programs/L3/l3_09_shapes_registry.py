import math


class Shape:
    registry = []

    def __init__(self, name):
        self.name = name
        Shape.registry.append(self)

    def area(self):
        raise NotImplementedError


class Circle(Shape):
    def __init__(self, r):
        super().__init__("круг")
        self.r = r

    def area(self):
        return math.pi * self.r ** 2


class Rect(Shape):
    def __init__(self, w, h):
        super().__init__("прямоугольник")
        self.w = w
        self.h = h

    def area(self):
        return self.w * self.h


class Square(Rect):
    def __init__(self, side):
        super().__init__(side, side)
        self.name = "квадрат"


Circle(1)
Rect(2, 3)
Square(4)
for s in Shape.registry:
    print(f"{s.name:15s}{s.area():8.3f}")
print("Всего:", len(Shape.registry))
