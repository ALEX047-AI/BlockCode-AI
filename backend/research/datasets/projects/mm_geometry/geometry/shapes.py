"""Многоугольники."""

from . import utils
from .vector import Vector


class Polygon:
    def __init__(self, points):
        self.points = points

    def edges(self):
        result = []
        for i in range(len(self.points)):
            result.append(self.points[(i + 1) % len(self.points)].sub(self.points[i]))
        return result

    def perimeter(self):
        total = 0
        for edge in self.edges():
            total += edge.length()
        return round(total, 6)

    def area(self):
        total = 0
        origin = Vector(0, 0)
        for i in range(len(self.points)):
            a = self.points[i].sub(origin)
            b = self.points[(i + 1) % len(self.points)].sub(origin)
            total += a.cross(b)
        return abs(total) / 2


class Triangle(Polygon):
    def __init__(self, a, b, c):
        super().__init__([a, b, c])

    def is_right(self):
        for i in range(3):
            u = self.points[(i + 1) % 3].sub(self.points[i])
            v = self.points[(i + 2) % 3].sub(self.points[i])
            if utils.close(u.dot(v), 0):
                return True
        return False
