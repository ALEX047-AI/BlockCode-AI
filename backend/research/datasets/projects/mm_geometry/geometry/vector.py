"""Двумерный вектор."""

import math


class Vector:
    def __init__(self, x, y):
        self.x = x
        self.y = y

    def sub(self, other):
        return Vector(self.x - other.x, self.y - other.y)

    def dot(self, other):
        return self.x * other.x + self.y * other.y

    def cross(self, other):
        return self.x * other.y - self.y * other.x

    def length(self):
        return math.sqrt(self.dot(self))

    def __repr__(self):
        return "Vector(" + str(self.x) + ", " + str(self.y) + ")"
