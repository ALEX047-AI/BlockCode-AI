"""Полиморфизм фигур: переопределение методов, isinstance, f-строки с форматом."""

import math


class Shape:
    def __init__(self, name):
        self.name = name

    def area(self):
        return 0.0

    def perimeter(self):
        return 0.0

    def report(self):
        return f"{self.name:<10} S={self.area():8.3f} P={self.perimeter():8.3f}"


class Circle(Shape):
    def __init__(self, r):
        super().__init__("круг")
        self.r = r

    def area(self):
        return math.pi * self.r ** 2

    def perimeter(self):
        return 2 * math.pi * self.r


class Rectangle(Shape):
    def __init__(self, w, h):
        super().__init__("прямоуг.")
        self.w = w
        self.h = h

    def area(self):
        return self.w * self.h

    def perimeter(self):
        return 2 * (self.w + self.h)


class Square(Rectangle):
    def __init__(self, side):
        super().__init__(side, side)
        self.name = "квадрат"


shapes = [Circle(1.5), Rectangle(2, 3.5), Square(4), Shape("точка")]
for shape in shapes:
    print(shape.report())
total = 0
for shape in shapes:
    if isinstance(shape, Rectangle):
        total += shape.area()
print(f"сумма площадей прямоугольников: {total:.2f}")
print(isinstance(shapes[2], Shape), isinstance(shapes[0], Rectangle))
