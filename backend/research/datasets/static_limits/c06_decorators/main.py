"""Декораторы: обёртка функции, staticmethod/classmethod, lru_cache."""

import functools


def logged(func):
    def wrapper(*args):
        print("call", func.__name__)
        return func(*args)

    return wrapper


@logged
def compute(x):
    return x * 2


class Tools:
    @staticmethod
    def double(x):
        return x * 2

    @classmethod
    def build(cls):
        return cls.helper()

    @classmethod
    def helper(cls):
        return "built"


@functools.cache
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)


def main():
    print(compute(3))
    print(Tools.double(4), Tools.build())
    print(fib(10))


main()
