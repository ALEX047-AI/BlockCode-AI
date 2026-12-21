def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)


def factorial_iter(n):
    result = 1
    for i in range(2, n + 1):
        result *= i
    return result


for k in range(0, 8):
    print(k, factorial(k), factorial_iter(k) == factorial(k))
