"""Вспомогательные функции."""

from .vector import Vector


def centroid(points):
    sx = 0
    sy = 0
    for p in points:
        sx += p.x
        sy += p.y
    return Vector(sx / len(points), sy / len(points))


def close(a, b):
    return abs(a - b) < 1e-9
