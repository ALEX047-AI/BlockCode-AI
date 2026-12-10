"""Случайное блуждание с фиксированным seed (воспроизводимость)."""

import random

random.seed(2024)


def walk(steps):
    x = 0
    y = 0
    path = [(x, y)]
    for _ in range(steps):
        dx, dy = random.choice([(1, 0), (-1, 0), (0, 1), (0, -1)])
        x += dx
        y += dy
        path.append((x, y))
    return path


def distance(point):
    return abs(point[0]) + abs(point[1])


path = walk(25)
print("конец:", path[-1], "манхэттен:", distance(path[-1]))
print("макс. удаление:", max(distance(p) for p in path))
dice = [random.randint(1, 6) for _ in range(10)]
print("кубик:", dice, "сумма:", sum(dice))
deck = list(range(1, 11))
random.shuffle(deck)
print("колода:", deck)
print("uniform:", round(random.uniform(0, 1), 6))
