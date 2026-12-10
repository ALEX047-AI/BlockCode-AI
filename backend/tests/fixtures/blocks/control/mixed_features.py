#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# mypy: ignore-errors
"""Модуль
с многострочным docstring."""

import math, random as rnd
from .pkg import a as b, c
from os.path import *  # star


# константы
LIMIT = 10  # предел
PI2 = math.pi * 2
BIG = 1_000_000
HEX = 0xFF
F = 0.0
NEG = -1
NEG2 = - 1
E = 1e-07
X, Y = 1, 2
a = b = 3
items = [x * 2 for x in range(5)]
s = {1, 2}
d = {"k": 1, **{}}
t = (1,)
empty = ()
lam = lambda q: q + 1


def add(a, b):
    return a + b


def greet(name="мир", *args, **kw) -> str:
    """Приветствие."""
    msg = f"Привет, {name!r:>10}! {{скобки}} {len(args)}"
    print(msg)
    return msg


@staticmethod
def deco():
    pass


class Shape(object):
    """Фигура."""
    sides: int = 0
    name = "shape"

    def __init__(self, w, h=1):
        self.w = w
        self.h = h  # высота

    def area(self):
        return self.w * self.h

    @property
    def kind(self):
        return "rect" if self.w != self.h else "square"


class Meta(Shape, metaclass=type):
    pass


def control(n):
    total = 0
    i = 0
    while i < n:
        i += 1
        if i % 2 == 0:
            continue
        elif i > 7:
            break
        else:
            total -= i
    for k in range(0, n, 2):
        total += k
    for k in range(1, n):
        total //= 1
    for p, q in [(1, 2)]:
        total = total + p ** q ** 2 - (p - q) - -p
    for z in "abc":
        pass
    else:
        pass
    while False:
        pass
    try:
        x = 1 / 0
    except (ZeroDivisionError, ValueError) as err:
        raise RuntimeError("bad") from err
    except Exception:
        raise
    else:
        pass
    finally:
        total = not total and total or None
    assert total is None, "msg"
    assert 0 < total <= 10 or total not in [1, 2]
    with open("f") as fh:
        data = fh.read()
    s2 = """многострочная
строка
  с отступом"""
    global LIMIT
    del data
    r = add(1, 2) + add(3, b=4)
    obj = Shape(1).area()
    v = obj[1:2] + obj[::2] + obj[:] + obj[1]
    w = input("> ")
    u = input()
    ok = (1 < 2) == (3 > 2)
    m = -(1 + 2) ** 2 + (-2) ** 2 + 2 ** -1
    print(m, sep="")
    add(1, 2)
    return [
        1,  # первый
        2,
    ]


if __name__ == "__main__":
    control(10)  # запуск
    # конец
# хвост
