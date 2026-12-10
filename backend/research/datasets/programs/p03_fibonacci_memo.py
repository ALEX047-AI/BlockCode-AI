"""Числа Фибоначчи: наивная рекурсия, мемоизация словарём и итерация."""

calls = 0


def fib_naive(n):
    global calls
    calls += 1
    if n < 2:
        return n
    return fib_naive(n - 1) + fib_naive(n - 2)


def fib_memo(n, cache):
    if n in cache:
        return cache[n]
    if n < 2:
        result = n
    else:
        result = fib_memo(n - 1, cache) + fib_memo(n - 2, cache)
    cache[n] = result
    return result


def fib_iter(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a


print("naive", fib_naive(15), "calls", calls)
memo = {}
print("memo", fib_memo(60, memo), "cache", len(memo))
print("iter", [fib_iter(i) for i in range(12)])
