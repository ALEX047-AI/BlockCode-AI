"""НОД и НОК: алгоритм Евклида (итеративный и рекурсивный)."""


def gcd(a, b):
    while b != 0:
        a, b = b, a % b
    return a


def gcd_recursive(a, b):
    if b == 0:
        return a
    return gcd_recursive(b, a % b)


def lcm(a, b):
    return a // gcd(a, b) * b


pairs = [(12, 18), (17, 5), (100, 75), (0, 9), (270, 192)]
for a, b in pairs:
    print(a, b, gcd(a, b), gcd_recursive(a, b), lcm(a, b) if a and b else 0)
