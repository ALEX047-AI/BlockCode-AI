"""Геометрия: векторы и многоугольники (относительные импорты внутри пакета)."""

import geometry
from geometry.shapes import Polygon, Triangle

square = Polygon([geometry.Vector(0, 0), geometry.Vector(2, 0), geometry.Vector(2, 2), geometry.Vector(0, 2)])
tri = Triangle(geometry.Vector(0, 0), geometry.Vector(4, 0), geometry.Vector(0, 3))
print("квадрат: P =", square.perimeter(), "S =", square.area())
print("треугольник: P =", tri.perimeter(), "S =", tri.area(), "прямоугольный:", tri.is_right())
print("центр:", geometry.centroid(tri.points))
